/**
 * AsyncStorage-backed RepertoireStorage via KeyValueStorage.
 *
 * Suitable for web (localStorage under the hood) and React Native. Keeps the
 * repertoire index as a versioned JSON document. When the inline document
 * exceeds a soft budget, PGN bodies are stored in additive per-file keys
 * (`anychess.repertoire.body.{fileId}.v1`) without rewriting historical ids.
 *
 * Crash / quota contract:
 * - Body shards are written before the stubbed index.
 * - A failed index write never deletes the previous index.
 * - Orphan body keys are purged only after a successful index write.
 * - Mastery / stats / enrichment live in separate keys and are untouched here.
 */
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { loadStoredJson, parseStoredJson, quarantineCorruptValue } from '../../storage/safeParse.ts';
import type { RepertoireStorage } from './RepertoireStorage.ts';
import { migrateOpeningHierarchy } from '../folderTree.ts';
import type { RepertoireStoreSnapshot } from './types.ts';
import { coerceRepertoireStore, emptyRepertoireStore } from './types.ts';
import {
  hydrateRepertoireBodiesDetailed,
  indexSnapshotLooksExternalized,
  projectRepertoireForStorage,
  purgeOrphanRepertoireBodyShards,
  shouldExternalizeRepertoireBodies,
  writeRepertoireBodyShards,
} from './repertoireBodyShards.ts';
import { SqliteRepertoireStorage } from './SqliteRepertoireStorage.ts';

function validateRepertoire(raw: unknown): RepertoireStoreSnapshot | null {
  return coerceRepertoireStore(raw);
}

export class AsyncStorageRepertoireStorage implements RepertoireStorage {
  private readonly storage: KeyValueStorage;
  private baseline: string | null = null;
  private owner: string | null = null;
  /** Last durable index used empty PGN stubs (bodies live in side keys). */
  private indexExternalized = false;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  async load(): Promise<RepertoireStoreSnapshot> {
    this.owner = await this.storage.getItem(CLOUD_ACTIVE_USER_KEY);
    const primary = parseStoredJson(
      await this.storage.getItem(StorageKeys.repertoires.key),
      emptyRepertoireStore(),
      validateRepertoire,
    );
    if (primary.status === 'corrupt' && primary.raw && primary.reason) {
      await quarantineCorruptValue(
        this.storage,
        StorageKeys.repertoires.key,
        primary.raw,
        primary.reason,
      );
    }
    this.baseline = primary.raw;
    if (primary.status === 'ok') {
      this.indexExternalized = indexSnapshotLooksExternalized(primary.value);
      const { snapshot: hydrated } = await hydrateRepertoireBodiesDetailed(
        this.storage,
        primary.value,
      );
      const migrated = migrateOpeningHierarchy(hydrated);
      if (migrated.changed) await this.save(migrated.snapshot);
      return migrated.snapshot;
    }
    if (primary.status === 'corrupt') {
      // Keep corrupt v2 bytes; return safe empty without overwriting.
      this.indexExternalized = false;
      return emptyRepertoireStore();
    }

    // Missing v2 — try legacy v1 migrate-once.
    const legacy = await loadStoredJson(
      this.storage,
      StorageKeys.repertoiresLegacyV1.key,
      emptyRepertoireStore(),
      validateRepertoire,
    );
    if (legacy.status === 'ok') {
      this.indexExternalized = false;
      const migrated = migrateOpeningHierarchy(legacy.value).snapshot;
      await this.save(migrated);
      try {
        await this.storage.removeItem(StorageKeys.repertoiresLegacyV1.key);
      } catch {
        /* non-critical */
      }
      return migrated;
    }
    if (legacy.status === 'corrupt') {
      this.indexExternalized = false;
      return emptyRepertoireStore();
    }
    this.indexExternalized = false;
    return emptyRepertoireStore();
  }

  async save(snapshot: RepertoireStoreSnapshot): Promise<void> {
    const owner = await this.storage.getItem(CLOUD_ACTIVE_USER_KEY);
    if (owner !== this.owner) throw new Error('repertoire_owner_changed');

    const externalize = shouldExternalizeRepertoireBodies(
      snapshot,
      this.indexExternalized,
    );
    const { index, bodies } = projectRepertoireForStorage(snapshot, externalize);

    // 1) Bodies first — never stub the index until every required body is durable.
    if (bodies.length > 0) {
      await writeRepertoireBodyShards(this.storage, bodies);
    }

    // 2) Index second.
    const next = JSON.stringify(index);
    let written = next;
    const update = (live: string | null) => {
      written =
        live !== this.baseline
          ? mergeDocumentPayload(StorageKeys.repertoires.key, next, live)!
          : next;
      return written;
    };
    try {
      if (this.storage.updateItem) {
        await this.storage.updateItem(StorageKeys.repertoires.key, update);
      } else {
        await this.storage.setItem(
          StorageKeys.repertoires.key,
          update(await this.storage.getItem(StorageKeys.repertoires.key)),
        );
      }
    } catch (error) {
      // Previous index remains; body shards written above are additive orphans
      // or slightly ahead of the index — never delete them here.
      throw error;
    }

    this.baseline = written;
    this.indexExternalized = externalize;

    // 3) Safe orphan cleanup only after the index is confirmed durable.
    try {
      const durableIndex = coerceRepertoireStore(JSON.parse(written)) ?? index;
      await purgeOrphanRepertoireBodyShards(this.storage, durableIndex);
    } catch {
      /* non-critical — orphans are harmless and retry on next save */
    }
  }

  async clear(): Promise<void> {
    await this.storage.removeItem(StorageKeys.repertoires.key);
    await this.storage.removeItem(StorageKeys.repertoiresLegacyV1.key);
    this.baseline = null;
    this.indexExternalized = false;
  }
}

/** Default singleton used by RepertoireService — SQLite corpus (0.0.8+). */
export const defaultRepertoireStorage: RepertoireStorage =
  new SqliteRepertoireStorage();

/** Legacy AsyncStorage implementation retained for targeted tests. */
export const legacyAsyncStorageRepertoireStorage: RepertoireStorage =
  new AsyncStorageRepertoireStorage();
