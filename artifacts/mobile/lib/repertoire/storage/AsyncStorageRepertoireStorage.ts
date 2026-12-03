/**
 * AsyncStorage-backed RepertoireStorage via KeyValueStorage.
 *
 * Suitable for web (localStorage under the hood) and React Native. Keeps the
 * repertoire index as a versioned JSON document. When the inline document
 * exceeds a soft budget, PGN bodies are stored in additive per-file keys
 * (`anychess.repertoire.body.{fileId}.v1`) without rewriting historical ids.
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
  hydrateRepertoireBodies,
  projectRepertoireForStorage,
  shouldExternalizeRepertoireBodies,
  writeRepertoireBodyShards,
} from './repertoireBodyShards.ts';

function validateRepertoire(raw: unknown): RepertoireStoreSnapshot | null {
  return coerceRepertoireStore(raw);
}

export class AsyncStorageRepertoireStorage implements RepertoireStorage {
  private readonly storage: KeyValueStorage;
  private baseline: string | null = null;
  private owner: string | null = null;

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
    if (primary.status === 'corrupt' && primary.raw && primary.reason) await quarantineCorruptValue(this.storage, StorageKeys.repertoires.key, primary.raw, primary.reason);
    this.baseline = primary.raw;
    if (primary.status === 'ok') {
      const hydrated = await hydrateRepertoireBodies(this.storage, primary.value);
      const migrated = migrateOpeningHierarchy(hydrated);
      if (migrated.changed) await this.save(migrated.snapshot);
      return migrated.snapshot;
    }
    if (primary.status === 'corrupt') {
      // Keep corrupt v2 bytes; return safe empty without overwriting.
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
      return emptyRepertoireStore();
    }
    return emptyRepertoireStore();
  }

  async save(snapshot: RepertoireStoreSnapshot): Promise<void> {
    const owner = await this.storage.getItem(CLOUD_ACTIVE_USER_KEY);
    if (owner !== this.owner) throw new Error('repertoire_owner_changed');
    const externalize = shouldExternalizeRepertoireBodies(snapshot);
    const { index, bodies } = projectRepertoireForStorage(snapshot, externalize);
    // Write body shards first so a failed index write never loses PGN text that
    // already lived only in memory for this mutation.
    if (bodies.length > 0) {
      await writeRepertoireBodyShards(this.storage, bodies);
    }
    const next = JSON.stringify(index);
    let written = next;
    const update = (live: string | null) => {
      written = live !== this.baseline ? mergeDocumentPayload(StorageKeys.repertoires.key, next, live)! : next;
      return written;
    };
    if (this.storage.updateItem) await this.storage.updateItem(StorageKeys.repertoires.key, update);
    else await this.storage.setItem(StorageKeys.repertoires.key, update(await this.storage.getItem(StorageKeys.repertoires.key)));
    this.baseline = written;
  }

  async clear(): Promise<void> {
    await this.storage.removeItem(StorageKeys.repertoires.key);
    await this.storage.removeItem(StorageKeys.repertoiresLegacyV1.key);
  }
}

/** Default singleton used by RepertoireService. */
export const defaultRepertoireStorage: RepertoireStorage =
  new AsyncStorageRepertoireStorage();
