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
  /** Always the current usable handle (updates after `reopen`). */
  readonly db: OpeningsSqlDatabase;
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
  let handle = await ExpoOpeningsSqlDatabase.open(dbName);

  if (opts.reset) {
    await handle.close().catch(() => {});
    const sqlite = await import('expo-sqlite');
    await sqlite.deleteDatabaseAsync?.(dbName).catch(() => {});
    handle = await ExpoOpeningsSqlDatabase.open(dbName);
  }

  await createSqliteGameLibraryRepository(handle);
  await recordWorkspace(handle, null, owner, null);
  const seal = await handle.getFirst<{ value: string }>(
    'SELECT value FROM meta WHERE key=?',
    [STORAGE_LAB_FIXTURE_KEY],
  );
  if (!seal) {
    await handle.run('INSERT INTO meta VALUES(?,?)', [
      STORAGE_LAB_FIXTURE_KEY,
      STORAGE_LAB_FIXTURE_VALUE,
    ]);
  } else if (seal.value !== STORAGE_LAB_FIXTURE_VALUE) {
    await handle.close().catch(() => {});
    throw new Error('storage_lab_fixture_invalid');
  }

  const session: NativeLabSession = {
    get db() {
      return handle;
    },
    dbName,
    reopen: async () => {
      if (handle.usable) await handle.close().catch(() => {});
      handle = await ExpoOpeningsSqlDatabase.open(dbName);
      return handle;
    },
    close: async () => {
      if (handle.usable) await handle.close().catch(() => {});
    },
  };
  return session;
}
