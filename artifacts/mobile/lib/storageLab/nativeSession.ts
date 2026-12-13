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
import {
  activeLabConnectionCount,
  closeAllLabConnectionsStrict,
  closeLabConnectionStrict,
  labSqliteLogReset,
  nextLabConnectionId,
  readLabSqliteLog,
  registerLabConnection,
  syncOrCloseLabConnection,
  withLabSqliteGate,
} from './labSqliteGate.ts';

export type NativeLabSession = {
  /** Always the current usable handle (updates after `reopen`). */
  readonly db: OpeningsSqlDatabase;
  dbName: string;
  connectionId: string;
  nativeDatabasePath: string | null;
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
  /** Free-form purpose tag for connection diagnostics. */
  purpose?: string;
};

export type LabSqliteDiagnostics = {
  dbName: string;
  activeHandles: number;
  log: ReturnType<typeof readLabSqliteLog>;
};

function formatNativeError(error: unknown): string {
  if (error instanceof Error) {
    const stack = error.stack && error.stack !== error.message ? `\n${error.stack}` : '';
    return `${error.name}: ${error.message}${stack}`;
  }
  return String(error);
}

async function deleteLabDatabaseOrThrow(dbName: string): Promise<void> {
  const sqlite = await import('expo-sqlite');
  if (typeof sqlite.deleteDatabaseAsync !== 'function') {
    throw new Error('storage_lab_reset_unavailable');
  }
  const active = activeLabConnectionCount(dbName);
  if (active > 0) {
    throw new Error(
      `storage_lab_reset_failed: refusing deleteDatabaseAsync while ${active} handle(s) still open for ${dbName}`,
    );
  }
  try {
    await sqlite.deleteDatabaseAsync(dbName);
  } catch (error) {
    const message = formatNativeError(error);
    // Expo may throw if the file is already absent — treat only that as OK.
    if (!/no such file|does not exist|ENOENT|not found/i.test(message)) {
      // Full native error — never truncate (Pixel vc9 showed path + "that is currently open").
      throw new Error(`storage_lab_reset_failed:${message}`);
    }
  }
}

async function openRegisteredHandle(
  dbName: string,
  purpose: string,
): Promise<{
  handle: ExpoOpeningsSqlDatabase;
  connectionId: string;
  nativeDatabasePath: string | null;
}> {
  const connectionId = nextLabConnectionId(purpose);
  const handle = await ExpoOpeningsSqlDatabase.open(dbName);
  const nativeDatabasePath = handle.nativeDatabasePath;
  registerLabConnection({
    id: connectionId,
    dbName,
    openedAt: new Date().toISOString(),
    closedAt: null,
    purpose,
    close: () => handle.close(),
    usable: () => handle.usable,
  });
  return { handle, connectionId, nativeDatabasePath };
}

/**
 * Opens a dedicated Expo SQLite database for the Storage Lab.
 * Requires the storagelab client; refuses to run inside distributed apps.
 *
 * - `reset: true` → close ALL registered handles → delete DB (no pre-open) → create
 * - `intent: 'reopen'` / default without reset → verify owner/seal/epoch, no epoch bump
 * - `intent: 'create'` without reset → create only when control is absent
 *
 * All open/reset/reopen/close for a given dbName are serialized via labSqliteGate.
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
  const purpose =
    opts.purpose ??
    (opts.reset ? 'reset-create' : intent === 'create' ? 'create' : 'reopen');

  return withLabSqliteGate(dbName, purpose, async () => {
    if (opts.reset) {
      labSqliteLogReset(dbName, 'reset_begin', `active=${activeLabConnectionCount(dbName)}`);
      // Never open-before-delete (vc9): close every live handle, then delete.
      await closeAllLabConnectionsStrict(dbName);
      await deleteLabDatabaseOrThrow(dbName);
      labSqliteLogReset(dbName, 'reset_deleted');
    }

    let handle: ExpoOpeningsSqlDatabase;
    let connectionId: string;
    let nativeDatabasePath: string | null;
    try {
      ({ handle, connectionId, nativeDatabasePath } = await openRegisteredHandle(
        dbName,
        purpose,
      ));
    } catch (error) {
      throw new Error(`storage_lab_open_failed:${formatNativeError(error)}`);
    }

    let workspaceState: LabWorkspaceState;
    try {
      await createSqliteGameLibraryRepository(handle);

      if (opts.reset) {
        const leftover = await readControl(handle);
        if (leftover !== null) {
          await closeLabConnectionStrict(dbName, connectionId);
          throw new Error('storage_lab_reset_incomplete');
        }
      }

      workspaceState =
        intent === 'create'
          ? await createLabWorkspace(handle, owner)
          : await reopenLabWorkspace(handle, owner);
    } catch (error) {
      try {
        await closeLabConnectionStrict(dbName, connectionId);
      } catch (closeErr) {
        throw new Error(
          `${formatNativeError(error)} | close_after_fail:${formatNativeError(closeErr)}`,
        );
      }
      throw error;
    }

    if (opts.reset) {
      labSqliteLogReset(dbName, 'reset_done', connectionId);
    }

    let currentId = connectionId;

    const session: NativeLabSession = {
      get db() {
        return handle;
      },
      dbName,
      get connectionId() {
        return currentId;
      },
      get nativeDatabasePath() {
        return nativeDatabasePath;
      },
      get workspace() {
        return workspaceState;
      },
      reopen: async () =>
        withLabSqliteGate(dbName, 'reopen', async () => {
          // migrationCoordinator closes the engine first (`await db.close()`), then
          // calls port.reopen(). Sync registry — never double-close a succeeded native close.
          await syncOrCloseLabConnection(dbName, currentId);
          const next = await openRegisteredHandle(dbName, 'reopen');
          handle = next.handle;
          currentId = next.connectionId;
          nativeDatabasePath = next.nativeDatabasePath;
          workspaceState = await reopenLabWorkspace(handle, owner);
          return handle;
        }),
      close: async () =>
        withLabSqliteGate(dbName, 'close', async () => {
          await syncOrCloseLabConnection(dbName, currentId);
        }),
    };
    return session;
  });
}

/** Snapshot of open/close activity for a lab database (diagnostics UI). */
export function readLabSqliteDiagnostics(dbName: string = STORAGE_LAB_DB_NAME): LabSqliteDiagnostics {
  return {
    dbName,
    activeHandles: activeLabConnectionCount(dbName),
    log: readLabSqliteLog(dbName),
  };
}
