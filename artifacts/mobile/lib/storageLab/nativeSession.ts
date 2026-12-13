import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../gameLibrary/sqlite/createSqliteGameLibrary.ts';
import {
  STORAGE_LAB_DB_NAME,
  STORAGE_LAB_FIXTURE_KEY,
  STORAGE_LAB_FIXTURE_VALUE,
} from './constants.ts';
import { assertStorageLabBuildIdentity, isStorageLabRuntime } from './environment.ts';

export type NativeLabSession = {
  db: OpeningsSqlDatabase;
  dbName: string;
  reopen: () => Promise<OpeningsSqlDatabase>;
  close: () => Promise<void>;
};

/**
 * Opens a dedicated Expo SQLite database for the Storage Lab.
 * Requires the storagelab client; refuses to run inside distributed apps.
 */
export async function openNativeStorageLab(
  owner = 'guest',
  opts: { reset?: boolean; dbName?: string } = {},
): Promise<NativeLabSession> {
  assertStorageLabBuildIdentity();
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const dbName = opts.dbName ?? STORAGE_LAB_DB_NAME;
  let db = await ExpoOpeningsSqlDatabase.open(dbName);

  if (opts.reset) {
    await db.close().catch(() => {});
    const sqlite = await import('expo-sqlite');
    await sqlite.deleteDatabaseAsync?.(dbName).catch(() => {});
    db = await ExpoOpeningsSqlDatabase.open(dbName);
  }

  await createSqliteGameLibraryRepository(db);
  await recordWorkspace(db, null, owner, null);
  const seal = await db.getFirst<{ value: string }>(
    'SELECT value FROM meta WHERE key=?',
    [STORAGE_LAB_FIXTURE_KEY],
  );
  if (!seal) {
    await db.run('INSERT INTO meta VALUES(?,?)', [
      STORAGE_LAB_FIXTURE_KEY,
      STORAGE_LAB_FIXTURE_VALUE,
    ]);
  } else if (seal.value !== STORAGE_LAB_FIXTURE_VALUE) {
    await db.close().catch(() => {});
    throw new Error('storage_lab_fixture_invalid');
  }

  return {
    db,
    dbName,
    reopen: async () => {
      if (db.usable) await db.close().catch(() => {});
      db = await ExpoOpeningsSqlDatabase.open(dbName);
      return db;
    },
    close: async () => {
      if (db.usable) await db.close().catch(() => {});
    },
  };
}
