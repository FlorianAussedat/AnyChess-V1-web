import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { readControl } from '../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../gameLibrary/sqlite/createSqliteGameLibrary.ts';
import { STORAGE_LAB_DB_NAME } from './constants.ts';
import { assertStorageLabBuildIdentity, isStorageLabRuntime } from './environment.ts';
import {
  createLabWorkspace,
  reopenLabWorkspace,
  type LabWorkspaceState,
} from './labWorkspace.ts';

export type NativeLabSession = {
  /** Always the current usable handle (updates after `reopen`). */
  readonly db: OpeningsSqlDatabase;
  dbName: string;
  readonly workspace: LabWorkspaceState;
  reopen: () => Promise<OpeningsSqlDatabase>;
  close: () => Promise<void>;
};

export type OpenNativeStorageLabOptions = {
  /** Wipe the lab DB file then create a fresh workspace. */
  reset?: boolean;
  dbName?: string;
  /**
   * `create` — initialize workspace (control must be absent).
   * `reopen` — verify existing workspace only (default when `reset` is false).
   * When `reset` is true, intent is always `create` after a verified wipe.
   */
  intent?: 'create' | 'reopen';
};

async function deleteLabDatabaseOrThrow(dbName: string): Promise<void> {
  const sqlite = await import('expo-sqlite');
  if (typeof sqlite.deleteDatabaseAsync !== 'function') {
    throw new Error('storage_lab_reset_unavailable');
  }
  try {
    await sqlite.deleteDatabaseAsync(dbName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Expo may throw if the file is already absent — treat only that as OK.
    if (!/no such file|does not exist|ENOENT|not found/i.test(message)) {
      throw new Error(`storage_lab_reset_failed:${message.slice(0, 200)}`);
    }
  }
}

/**
 * Opens a dedicated Expo SQLite database for the Storage Lab.
 * Requires the storagelab client; refuses to run inside distributed apps.
 *
 * - `reset: true` → delete DB (hard fail if wipe incomplete) → create workspace
 * - `intent: 'reopen'` / default without reset → verify owner/seal/epoch, no epoch bump
 * - `intent: 'create'` without reset → create only when control is absent
 */
export async function openNativeStorageLab(
  owner = 'guest',
  opts: OpenNativeStorageLabOptions = {},
): Promise<NativeLabSession> {
  assertStorageLabBuildIdentity();
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const dbName = opts.dbName ?? STORAGE_LAB_DB_NAME;
  const intent: 'create' | 'reopen' = opts.reset
    ? 'create'
    : (opts.intent ?? 'reopen');

  let handle = await ExpoOpeningsSqlDatabase.open(dbName);

  if (opts.reset) {
    await handle.close().catch(() => {});
    await deleteLabDatabaseOrThrow(dbName);
    handle = await ExpoOpeningsSqlDatabase.open(dbName);
  }

  await createSqliteGameLibraryRepository(handle);

  if (opts.reset) {
    const leftover = await readControl(handle);
    if (leftover !== null) {
      await handle.close().catch(() => {});
      throw new Error('storage_lab_reset_incomplete');
    }
  }

  let workspaceState: LabWorkspaceState;
  try {
    workspaceState =
      intent === 'create'
        ? await createLabWorkspace(handle, owner)
        : await reopenLabWorkspace(handle, owner);
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }

  const session: NativeLabSession = {
    get db() {
      return handle;
    },
    dbName,
    get workspace() {
      return workspaceState;
    },
    reopen: async () => {
      // Physical close/reopen of the same lab file — do not re-init workspace.
      if (handle.usable) await handle.close().catch(() => {});
      handle = await ExpoOpeningsSqlDatabase.open(dbName);
      workspaceState = await reopenLabWorkspace(handle, owner);
      return handle;
    },
    close: async () => {
      if (handle.usable) await handle.close().catch(() => {});
    },
  };
  return session;
}
