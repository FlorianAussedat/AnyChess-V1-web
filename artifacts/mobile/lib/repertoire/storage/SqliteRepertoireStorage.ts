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
import {
  defaultKeyValueStorage,
  emitKeyValueWrite,
} from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';

export class SqliteRepertoireStorage implements RepertoireStorage {
  private readonly dbProvider: () => Promise<OpeningsSqlDatabase>;
  private readonly identityStorage: KeyValueStorage;
  private owner: string | null = null;

  constructor(
    dbProvider: () => Promise<OpeningsSqlDatabase> = getOpeningsSqliteDb,
    identityStorage: KeyValueStorage = defaultKeyValueStorage,
  ) {
    this.dbProvider = dbProvider;
    this.identityStorage = identityStorage;
  }

  async load(): Promise<RepertoireStoreSnapshot> {
    this.owner = await this.identityStorage.getItem(CLOUD_ACTIVE_USER_KEY);
    const db = await this.dbProvider();
    const snapshot = await loadRepertoireSnapshot(db);
    const migrated = migrateOpeningHierarchy(snapshot);
    if (migrated.changed) {
      await replaceRepertoireSnapshot(db, migrated.snapshot);
      emitKeyValueWrite(StorageKeys.repertoires.key);
      return migrated.snapshot;
    }
    return migrated.snapshot;
  }

  async save(snapshot: RepertoireStoreSnapshot): Promise<void> {
    const owner = await this.identityStorage.getItem(CLOUD_ACTIVE_USER_KEY);
    if (owner !== this.owner) throw new Error('repertoire_owner_changed');
    const db = await this.dbProvider();
    await replaceRepertoireSnapshot(db, snapshot);
    // Notify cloud engine without writing AsyncStorage (projection lives in SQLite).
    emitKeyValueWrite(StorageKeys.repertoires.key);
  }

  async clear(): Promise<void> {
    const db = await this.dbProvider();
    await clearOpeningsCorpus(db);
    // Restore empty unfiled-ready store projection.
    await replaceRepertoireSnapshot(db, emptyRepertoireStore());
    emitKeyValueWrite(StorageKeys.repertoires.key);
  }
}

export const defaultSqliteRepertoireStorage: RepertoireStorage =
  new SqliteRepertoireStorage();
