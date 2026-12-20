/**
 * KeyValueStorage facade: openings corpus keys live in SQLite; everything else
 * stays on the wrapped AsyncStorage backend (preferences, cloud session, …).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { emitKeyValueWrite } from '../storage/AsyncKeyValueStorage.ts';
import { getOpeningsSqliteDb } from './openingsDbSingleton.ts';
import {
  applyCorpusKvWrite,
  isOpeningsCorpusStorageKey,
  listKvKeysByPrefix,
  readKvDoc,
} from './openingsCorpus.ts';
import { legacyItem, legacyDocuments } from '../gameLibrary/sqlite/legacyAccess.ts';
import { isSqlitePreviewRuntime } from '../sqlitePreview/runtime.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { OPENING_STATS_META_KEY } from '../openingStats/types.ts';

export class OpeningsCorpusKeyValueStorage implements KeyValueStorage {
  private readonly fallback: KeyValueStorage;
  private readonly dbProvider: typeof getOpeningsSqliteDb;

  constructor(
    fallback: KeyValueStorage,
    dbProvider: typeof getOpeningsSqliteDb = getOpeningsSqliteDb,
  ) {
    this.fallback = fallback;
    this.dbProvider = dbProvider;
  }

  /**
   * Raw AsyncStorage (or Memory) backend — never the SQLite-routed facade.
   * Migration coordinators must use this inside SQLite transactions.
   */
  getFallback(): KeyValueStorage {
    return this.fallback;
  }

  async withLibraryDocuments<T>(action: () => Promise<T>, switching = false) {
    return legacyDocuments(await this.dbProvider(), action, switching);
  }

  async diagnoseStorage() {
    if (!this.fallback.diagnoseStorage) {
      throw new Error('diagnoseStorage_unavailable');
    }
    return this.fallback.diagnoseStorage();
  }

  async compactItem(key: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) {
      if (isSqlitePreviewRuntime()) return;
      return legacyItem(await this.dbProvider(), async () => { await this.fallback.compactItem?.(key); });
    }
    if (isOpeningsCorpusStorageKey(key)) return;
    await this.fallback.compactItem?.(key);
  }

  async getItem(key: string): Promise<string | null> {
    if (key === StorageKeys.gameLibrary.key) {
      // Guest library rows live in games / game_folders. The historical KV blob
      // is absent, and the guest file is marked sqlite_v1, so legacy routing
      // would throw library_schema_invalid.
      if (isSqlitePreviewRuntime()) return null;
      return legacyItem(await this.dbProvider(), () => this.fallback.getItem(key));
    }
    if (!isOpeningsCorpusStorageKey(key)) return this.fallback.getItem(key);
    const db = await this.dbProvider();
    return readKvDoc(db, key);
  }

  async setItem(key: string, value: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) {
      if (isSqlitePreviewRuntime()) throw new Error('sqlitepreview_library_is_relational');
      return legacyItem(await this.dbProvider(), () => this.fallback.setItem(key, value));
    }
    if (!isOpeningsCorpusStorageKey(key)) {
      await this.fallback.setItem(key, value);
      return;
    }
    const db = await this.dbProvider();
    await applyCorpusKvWrite(db, key, value);
    emitKeyValueWrite(key);
  }

  async removeItem(key: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) {
      if (isSqlitePreviewRuntime()) return;
      return legacyItem(await this.dbProvider(), () => this.fallback.removeItem(key));
    }
    if (!isOpeningsCorpusStorageKey(key)) {
      await this.fallback.removeItem(key);
      return;
    }
    const db = await this.dbProvider();
    await applyCorpusKvWrite(db, key, null);
    emitKeyValueWrite(key);
  }

  async updateItem(
    key: string,
    updater: (current: string | null) => string | null,
    source?: 'cloud',
  ): Promise<void> {
    const updateFallback = async () => {
      if (this.fallback.updateItem) {
        await this.fallback.updateItem(key, updater, source);
        return;
      }
      const current = await this.fallback.getItem(key);
      const next = updater(current);
      if (next == null) await this.fallback.removeItem(key);
      else await this.fallback.setItem(key, next);
    };
    if (key === StorageKeys.gameLibrary.key) {
      if (isSqlitePreviewRuntime()) throw new Error('sqlitepreview_library_is_relational');
      return legacyItem(await this.dbProvider(), updateFallback);
    }
    if (!isOpeningsCorpusStorageKey(key)) return updateFallback();
    const db = await this.dbProvider();
    const changed = await db.withTransaction(async (tx) => {
      const current = await readKvDoc(tx, key);
      const next = updater(current);
      if (next === current) return false;
      await applyCorpusKvWrite(tx, key, next);
      return true;
    });
    if (changed) emitKeyValueWrite(key, source);
  }

  async multiRemove(keys: string[]): Promise<void> {
    // Refuse before touching any sibling document in an incompatible batch.
    const remove = async () => {
      for (const key of keys) await this.removeItem(key);
    };
    if (keys.includes(StorageKeys.gameLibrary.key) && isSqlitePreviewRuntime()) {
      for (const key of keys) {
        if (key !== StorageKeys.gameLibrary.key) await this.removeItem(key);
      }
      return;
    }
    return keys.includes(StorageKeys.gameLibrary.key) ? this.withLibraryDocuments(remove) : remove();
  }

  async getAllKeys(): Promise<readonly string[]> {
    const base = [...((await this.fallback.getAllKeys?.()) ?? [])].filter(
      (k) => !isOpeningsCorpusStorageKey(k),
    );
    const db = await this.dbProvider();
    const corpus = new Set<string>();
    for (const key of [
      StorageKeys.repertoires.key,
      StorageKeys.openingLineMastery.key,
      StorageKeys.openingEnrichments.key,
      StorageKeys.openingFolderSheets.key,
      StorageKeys.openingReviewLineActivation.key,
      OPENING_STATS_META_KEY,
      ...(await listKvKeysByPrefix(db, 'anychess.repertoire.body.')),
      ...(await listKvKeysByPrefix(db, 'anychess.openingStats.')),
    ]) {
      const value = await readKvDoc(db, key);
      if (value != null) corpus.add(key);
    }
    return [...base, ...corpus];
  }
}
