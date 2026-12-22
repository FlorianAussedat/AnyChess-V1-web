import {
  usesSharedStorage,
  readSharedDocument,
  writeSharedDocument,
  compactSharedDocument,
} from './sharedDocuments.ts';
import { CLOUD_ACTIVE_USER_KEY, SYNCABLE_STORAGE_KEYS } from '../cloud/syncableKeys.ts';
import {
  bumpAccountSessionEpoch,
  noteAccountSessionMutation,
} from '../cloud/accountSession.ts';
import {
  inspectStorage,
  approximateBytes,
  type StorageFailure,
} from './storageDiagnostics.ts';
import { classifyStorageCause } from './storageCauseAnalysis.ts';
import { releaseSupersededBlocks } from './blockLifecycle.ts';
import { isSnapshotKey } from './snapshotStorage.ts';
import { classifyCloudError } from '../cloud/diagnostics.ts';
/**
 * AsyncStorage implementation of KeyValueStorage (React Native / Expo).
 * Keep AsyncStorage imports here — not in mode business logic.
 */
import {
  cloudStep,
  isPreservedLocalDomainError,
  reportCloudError,
} from '../cloud/diagnostics.ts';
import { serializedUpdate } from './serializedUpdate.ts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KeyValueStorage } from './KeyValueStorage.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { bindOwnerBackend } from './ownerStorageBinding.ts';
import { registerProductDefaultStorage } from './ownerStorageBinding.ts';

const SHARED_ROOT = '@anychess/shared-documents/1:';
const SHARED_BLOCK = 'anychess.storage.pool.v1.chunks.';

/** SQLite Essai stores whole documents. Historical shared-block packing stays off this path. */
function sqlitePreviewDocuments(): boolean {
  return isSqlitePreviewRuntime();
}

function legacyChunkKeys(raw: string | null): string[] {
  if (!raw?.startsWith(SHARED_ROOT)) return [];
  try {
    const parsed = JSON.parse(raw.slice(SHARED_ROOT.length)) as {
      value?: { parts?: Array<{ key?: string }> };
      docs?: Record<string, { parts?: Array<{ key?: string }> } | string | null>;
    };
    const keys = new Set<string>();
    for (const part of parsed.value?.parts ?? []) {
      if (part.key?.startsWith(SHARED_BLOCK)) keys.add(part.key);
    }
    for (const doc of Object.values(parsed.docs ?? {})) {
      if (!doc || typeof doc === 'string') continue;
      for (const part of doc.parts ?? []) {
        if (part.key?.startsWith(SHARED_BLOCK)) keys.add(part.key);
      }
    }
    return [...keys];
  } catch {
    return [];
  }
}

/** Drop chunk rows left by a replaced legacy root only when no remaining root still names them. */
async function releaseUnusedLegacyChunks(
  backend: KeyValueStorage,
  previousRaw: string | null,
): Promise<void> {
  const candidates = legacyChunkKeys(previousRaw);
  if (!candidates.length || !backend.getAllKeys) return;
  const keys = await backend.getAllKeys();
  const referenced = new Set<string>();
  for (const key of keys) {
    if (key.startsWith(SHARED_BLOCK)) continue;
    const raw = await backend.getItem(key);
    if (!raw?.startsWith(SHARED_ROOT)) continue;
    for (const chunk of legacyChunkKeys(raw)) referenced.add(chunk);
  }
  for (const chunk of candidates) {
    if (!referenced.has(chunk)) await backend.removeItem(chunk);
  }
}

type WriteListener = (key: string, source?: 'cloud') => void;
const writeListeners = new Set<WriteListener>();
const errorListeners = new Set<WriteListener>();

export function subscribeKeyValueWrites(listener: WriteListener): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

function notifyWrite(key: string, source?: 'cloud'): void {
  for (const listener of writeListeners) {
    try {
      listener(key, source);
    } catch {
      // listeners must not break persistence
    }
  }
}

/** Used by SQLite corpus writers so cloud sync still learns of local mutations. */
export function emitKeyValueWrite(key: string, source?: 'cloud'): void {
  notifyWrite(key, source);
}

export function subscribeKeyValueErrors(listener: WriteListener): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

function notifyError(key: string): void {
  for (const listener of errorListeners) {
    try {
      listener(key);
    } catch {
      // listeners must not break persistence
    }
  }
}

const failures = new WeakMap<object, StorageFailure>();
function recordFailure(
  backend: object,
  key: string,
  value: string,
  error: ReturnType<typeof reportCloudError>,
) {
  const category = (SYNCABLE_STORAGE_KEYS as readonly string[]).indexOf(key);
  failures.set(backend, {
    stage: /^[a-z0-9_.]{1,100}$/.test(error.stage)
      ? error.stage
      : 'storage.write',
    kind: error.kind,
    category: category < 0 ? null : category,
    requestedBytes: approximateBytes(value),
  });
}
const backendEpochs = new WeakMap<object, number>();
const backendLocks = new WeakMap<object, object>();
export class AsyncKeyValueStorage implements KeyValueStorage {
  private readonly lock: object;
  private readonly backend: KeyValueStorage;
  constructor(backend: KeyValueStorage = AsyncStorage) {
    this.backend = backend;
    let lock = backendLocks.get(backend);
    if (!lock) {
      lock = {};
      backendLocks.set(backend, lock);
    }
    this.lock = lock;
  }
  lastStorageFailure(): StorageFailure | null {
    return failures.get(this.backend) ?? null;
  }
  async diagnoseStorage() {
    const epoch = backendEpochs.get(this.backend) ?? 0;
    const report = await inspectStorage(
      this.backend,
      () => (backendEpochs.get(this.backend) ?? 0) === epoch,
    );
    const lastFailure = failures.get(this.backend) ?? null;
    const withFailure = { ...report, lastFailure };
    if (!withFailure.cause) return withFailure;
    return {
      ...withFailure,
      cause: classifyStorageCause({
        measuredPhysicalValueBytes: withFailure.measuredPhysicalValueBytes,
        backupPhysicalBytes: withFailure.snapshots.backupPhysicalBytes,
        unreferencedCandidateBytes: withFailure.blocks.unreferencedCandidateBytes,
        repertoireBodyShards: withFailure.cause.repertoireBodyShards,
        statsBatchShards: withFailure.cause.statsBatchShards,
        lastFailure,
      }),
    };
  }
  private boundBackend(): KeyValueStorage {
    return bindOwnerBackend(this.backend, AsyncStorage);
  }
  async compactItem(key: string): Promise<void> {
    const backend = this.boundBackend();
    if (sqlitePreviewDocuments()) {
      await serializedUpdate(this.lock, key, async () => {
        const raw = await backend.getItem(key);
        const value = raw?.startsWith(SHARED_ROOT)
          ? await readSharedDocument(backend, key)
          : raw;
        if (value == null) return;
        if (raw !== value) await backend.setItem(key, value);
        const rereadRaw = await backend.getItem(key);
        const reread = rereadRaw?.startsWith(SHARED_ROOT)
          ? await readSharedDocument(backend, key)
          : rereadRaw;
        if (reread !== value) throw new Error('sqlitepreview_document_unreadable');
        if (raw?.startsWith(SHARED_ROOT)) {
          await releaseUnusedLegacyChunks(backend, raw).catch(() => undefined);
        }
      });
      return;
    }
    if (!usesSharedStorage(key)) return;
    await serializedUpdate(this.lock, key, async () => {
      backendEpochs.set(
        this.backend,
        (backendEpochs.get(this.backend) ?? 0) + 1,
      );
      try {
        await cloudStep('storage.compact', 'local', () =>
          compactSharedDocument(backend, key),
        );
      } catch (error) {
        if (isPreservedLocalDomainError(error)) throw error;
        const safe = reportCloudError('storage.compact', 'local', error);
        try {
          const value = await readSharedDocument(backend, key);
          if (value !== null) recordFailure(this.backend, key, value, safe);
        } catch {
          /* Retain original error and bytes. */
        }
        throw safe;
      }
    });
  }
  async getItem(key: string): Promise<string | null> {
    const backend = this.boundBackend();
    try {
      return await cloudStep('storage.read', 'local', async () => {
        if (sqlitePreviewDocuments()) {
          const raw = await backend.getItem(key);
          if (raw?.startsWith(SHARED_ROOT)) return readSharedDocument(backend, key);
          return raw;
        }
        return usesSharedStorage(key)
          ? serializedUpdate(this.lock, key, () =>
              readSharedDocument(backend, key),
            )
          : backend.getItem(key);
      });
    } catch (error) {
      notifyError(key);
      throw error;
    }
  }

  async updateItem(
    key: string,
    update: (current: string | null) => string | null,
    source?: 'cloud',
  ): Promise<void> {
    const backend = this.boundBackend();
    if (sqlitePreviewDocuments()) {
      await serializedUpdate(this.lock, key, async () => {
        const raw = await backend.getItem(key);
        const current = raw?.startsWith(SHARED_ROOT)
          ? await readSharedDocument(backend, key)
          : raw;
        const next = update(current);
        if (next !== current || raw?.startsWith(SHARED_ROOT)) {
          if (next == null) await backend.removeItem(key);
          else if (backend.updateItem && !raw?.startsWith(SHARED_ROOT)) {
            await backend.updateItem(key, () => next);
          } else await backend.setItem(key, next);
        }
        const reread = await backend.getItem(key);
        if (reread !== next) throw new Error('sqlitepreview_document_unreadable');
        if (raw?.startsWith(SHARED_ROOT)) {
          await releaseUnusedLegacyChunks(backend, raw).catch(() => undefined);
        }
      });
      notifyWrite(key, source);
      return;
    }
    await serializedUpdate(this.lock, key, async () => {
      let attempted: string | undefined;
      try {
        backendEpochs.set(
          this.backend,
          (backendEpochs.get(this.backend) ?? 0) + 1,
        );
        const previousRaw = usesSharedStorage(key)
          ? await backend.getItem(key)
          : null;
        const current = await (usesSharedStorage(key)
          ? readSharedDocument(backend, key)
          : backend.getItem(key));
        const next = update(current);
        if (typeof next === 'string') attempted = next;
        if (next === current) return;
        if (next == null) await backend.removeItem(key);
        else
          await (usesSharedStorage(key)
            ? writeSharedDocument(backend, key, next)
            : backend.setItem(key, next));
        if (key === CLOUD_ACTIVE_USER_KEY && next !== current) {
          noteAccountSessionMutation();
          await bumpAccountSessionEpoch(this);
        }
        if (usesSharedStorage(key) && typeof next === 'string') {
          await releaseSupersededBlocks(backend, previousRaw, key).catch(() => undefined);
        }
      } catch (error) {
        notifyError(key);
        if (isPreservedLocalDomainError(error)) throw error;
        const safe = reportCloudError('storage.update', 'local', error);
        if (attempted !== undefined)
          recordFailure(this.backend, key, attempted, safe);
        if (
          usesSharedStorage(key) &&
          attempted !== undefined &&
          typeof __DEV__ !== 'undefined' &&
          __DEV__
        )
          console.warn('[AnyChess storage write]', {
            stage: 'storage.snapshot.refused',
            kind: safe.kind,
            requestedKiB: Math.ceil(approximateBytes(attempted) / 1024),
          });
        throw safe;
      }
      notifyWrite(key, source);
    });
  }

  async setItem(key: string, value: string): Promise<void> {
    if (sqlitePreviewDocuments() || !usesSharedStorage(key)) return this.updateItem(key, () => value);
    const backend = this.boundBackend();
    await serializedUpdate(this.lock, key, async () => {
      backendEpochs.set(
        this.backend,
        (backendEpochs.get(this.backend) ?? 0) + 1,
      );
      try {
        // An oversized legacy snapshot row cannot be read back, but the caller
        // already holds the intact documents and may replace that row.
        let previousRaw: string | null = null;
        try {
          previousRaw = await backend.getItem(key);
        } catch (error) {
          if (!isSnapshotKey(key) || classifyCloudError(error, 'local') !== 'local_size_limit') throw error;
        }
        await cloudStep('storage.snapshot.write', 'local', () =>
          writeSharedDocument(backend, key, value),
        );
        if (previousRaw) await releaseSupersededBlocks(backend, previousRaw, key).catch(() => undefined);
      } catch (error) {
        notifyError(key);
        if (isPreservedLocalDomainError(error)) throw error;
        const safe = reportCloudError(
          'storage.snapshot.refused',
          'local',
          error,
        );
        recordFailure(this.backend, key, value, safe);
        if (typeof __DEV__ !== 'undefined' && __DEV__)
          console.warn('[AnyChess storage write]', {
            stage: 'storage.snapshot.refused',
            kind: safe.kind,
            requestedKiB: Math.ceil(approximateBytes(value) / 1024),
          });
        throw safe;
      }
      notifyWrite(key);
    });
  }

  async removeItem(key: string): Promise<void> {
    await this.updateItem(key, () => null);
  }

  async multiRemove(keys: string[]): Promise<void> {
    const backend = this.boundBackend();
    if (sqlitePreviewDocuments() && backend.multiRemove) {
      await backend.multiRemove(keys);
      return;
    }
    for (const key of keys) await this.removeItem(key);
  }

  async getAllKeys(): Promise<readonly string[]> {
    return (await this.boundBackend().getAllKeys?.()) ?? [];
  }
}

// Startup must see native read errors before cloud classification strips their cause.
export const nativeStartupStorage: KeyValueStorage = AsyncStorage;

/** Underlying AsyncStorage adapter (preferences, session, non-corpus docs). */
export const rawAsyncKeyValueStorage: KeyValueStorage =
  new AsyncKeyValueStorage();

/** Default app storage: openings corpus keys → SQLite; rest → AsyncStorage. */
export const defaultKeyValueStorage: KeyValueStorage =
  new OpeningsCorpusKeyValueStorage(rawAsyncKeyValueStorage);

registerProductDefaultStorage(defaultKeyValueStorage, rawAsyncKeyValueStorage);
