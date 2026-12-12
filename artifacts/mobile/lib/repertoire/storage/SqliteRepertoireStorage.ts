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
import { defaultKeyValueStorage, emitKeyValueWrite } from '../../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { CLOUD_ACTIVE_USER_KEY, GUEST_OWNER_ID } from '../../cloud/syncableKeys.ts';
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

  private async owned<T>(owner: string | null, operation: (tx: OpeningsSqlDatabase) => Promise<T>) {
    const db = await this.dbProvider();
    return db.withTransaction(async (tx) => {
      const check = async () => {
        const control = await readControl(tx);
        if (
          (control && (control.pending || control.owner !== (owner ?? GUEST_OWNER_ID))) ||
          (await this.identityStorage.getItem(CLOUD_ACTIVE_USER_KEY)) !== owner
        )
          throw new Error('repertoire_owner_changed');
      };
      await check();
      const result = await operation(tx);
      await check();
      return result;
    });
  }

  async load(): Promise<RepertoireStoreSnapshot> {
    const owner = await this.identityStorage.getItem(CLOUD_ACTIVE_USER_KEY);
    const result = await this.owned(owner, async (db) => {
      const migrated = migrateOpeningHierarchy(await loadRepertoireSnapshot(db));
      if (migrated.changed) await replaceRepertoireSnapshot(db, migrated.snapshot);
      return migrated;
    });
    this.owner = owner;
    if (result.changed) emitKeyValueWrite(StorageKeys.repertoires.key);
    return result.snapshot;
  }

  async save(snapshot: RepertoireStoreSnapshot): Promise<void> {
    await this.owned(this.owner, (db) => replaceRepertoireSnapshot(db, snapshot));
    // Notify cloud engine without writing AsyncStorage (projection lives in SQLite).
    emitKeyValueWrite(StorageKeys.repertoires.key);
  }

  async clear(): Promise<void> {
    await this.owned(this.owner, async (db) => {
      await clearOpeningsCorpus(db);
      await replaceRepertoireSnapshot(db, emptyRepertoireStore());
    });
    emitKeyValueWrite(StorageKeys.repertoires.key);
  }
}

export const defaultSqliteRepertoireStorage: RepertoireStorage = new SqliteRepertoireStorage();
