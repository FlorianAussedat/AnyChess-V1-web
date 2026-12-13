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
import { readControl } from './workspaceControl.ts';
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

  async diagnoseStorage() {
    if (!this.fallback.diagnoseStorage) {
      throw new Error('diagnoseStorage_unavailable');
    }
    return this.fallback.diagnoseStorage();
  }

  private async assertLegacyLibrary(write = false) {
    const db = await this.dbProvider();
    if (await db.getFirst('SELECT value FROM meta WHERE key = ?', ['fixture.02c'])) {
      await db.withTransaction(async (tx) => {
        const control = await readControl(tx);
        if (!control || control.pending) throw Error('consumer_suspended');
        // Suspend writes once reserved; suspend reads once published or while
        // a lock is held so no legacy path races the coordinator.
        const blocked = await tx.getFirst(
          "SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key IN ('migration_lock', 'publication_proof', ?) LIMIT 1",
          [control.owner, write ? 'migration_lock' : 'active_backend'],
        );
        if (blocked) throw Error('consumer_suspended');
      });
    }
  }

  async compactItem(key: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) await this.assertLegacyLibrary(true);
    if (isOpeningsCorpusStorageKey(key)) return;
    await this.fallback.compactItem?.(key);
  }

  async getItem(key: string): Promise<string | null> {
    if (key === StorageKeys.gameLibrary.key) await this.assertLegacyLibrary(false);
    if (!isOpeningsCorpusStorageKey(key)) return this.fallback.getItem(key);
    const db = await this.dbProvider();
    return readKvDoc(db, key);
  }

  async setItem(key: string, value: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) await this.assertLegacyLibrary(true);
    if (!isOpeningsCorpusStorageKey(key)) {
      await this.fallback.setItem(key, value);
      return;
    }
    const db = await this.dbProvider();
    await applyCorpusKvWrite(db, key, value);
    emitKeyValueWrite(key);
  }

  async removeItem(key: string): Promise<void> {
    if (key === StorageKeys.gameLibrary.key) await this.assertLegacyLibrary(true);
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
    if (key === StorageKeys.gameLibrary.key) await this.assertLegacyLibrary(true);
    if (!isOpeningsCorpusStorageKey(key)) {
      if (this.fallback.updateItem) {
        await this.fallback.updateItem(key, updater, source);
        return;
      }
      const current = await this.fallback.getItem(key);
      const next = updater(current);
      if (next == null) await this.fallback.removeItem(key);
      else await this.fallback.setItem(key, next);
      return;
    }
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
    for (const key of keys) await this.removeItem(key);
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
