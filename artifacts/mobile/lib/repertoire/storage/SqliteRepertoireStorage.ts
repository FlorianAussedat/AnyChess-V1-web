/**
 * SQLite-backed RepertoireStorage — durable source of truth for openings corpus.
 * No AsyncStorage soft-shards; writes are transactional on the openings DB.
 */
import type { RepertoireStorage } from './RepertoireStorage.ts';
import type { RepertoireStoreSnapshot } from './types.ts';
import { emptyRepertoireStore } from './types.ts';
import { migrateOpeningHierarchy } from '../folderTree.ts';
import { getOpeningsSqliteDb } from '../../openingsSqlite/openingsDbSingleton.ts';
import {
  clearOpeningsCorpus,
  loadRepertoireSnapshot,
  replaceRepertoireSnapshot,
} from '../../openingsSqlite/openingsCorpus.ts';
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';

export class SqliteRepertoireStorage implements RepertoireStorage {
  private readonly dbProvider: () => Promise<OpeningsSqlDatabase>;

  constructor(dbProvider: () => Promise<OpeningsSqlDatabase> = getOpeningsSqliteDb) {
    this.dbProvider = dbProvider;
  }

  async load(): Promise<RepertoireStoreSnapshot> {
    const db = await this.dbProvider();
    const snapshot = await loadRepertoireSnapshot(db);
    const migrated = migrateOpeningHierarchy(snapshot);
    if (migrated.changed) {
      await replaceRepertoireSnapshot(db, migrated.snapshot);
      return migrated.snapshot;
    }
    return migrated.snapshot;
  }

  async save(snapshot: RepertoireStoreSnapshot): Promise<void> {
    const db = await this.dbProvider();
    await replaceRepertoireSnapshot(db, snapshot);
  }

  async clear(): Promise<void> {
    const db = await this.dbProvider();
    await clearOpeningsCorpus(db);
    // Restore empty unfiled-ready store projection.
    await replaceRepertoireSnapshot(db, emptyRepertoireStore());
  }
}

export const defaultSqliteRepertoireStorage: RepertoireStorage =
  new SqliteRepertoireStorage();
