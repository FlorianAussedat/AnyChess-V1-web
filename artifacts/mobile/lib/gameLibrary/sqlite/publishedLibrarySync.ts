/**
 * Lot 06 — published game-library sync readiness.
 *
 * Until a paginated SQLite sync protocol ships, cloud sync must not treat the
 * historical KV blob as authoritative for a published (`sqlite_v1`) library.
 * Other syncable documents may continue; gameLibrary is suspended.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { hasLibrarySchema } from './legacyAccess.ts';

export const LIBRARY_SYNC_NOT_READY = 'library_sync_not_ready';
export const GAME_LIBRARY_SYNC_KEY = StorageKeys.gameLibrary.key;

export type LibrarySyncReadiness =
  | { ready: true; backend: 'async_v1' }
  | {
      ready: false;
      reason: typeof LIBRARY_SYNC_NOT_READY | 'consumer_suspended' | 'schema_missing';
      backend: string | null;
    };

async function meta(tx: Db, owner: string, key: string) {
  return (
    (
      await tx.getFirst<{ value: string }>(
        'SELECT value FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key=?',
        [owner, key],
      )
    )?.value ?? null
  );
}

/** Probe whether the KV game-library document may participate in cloud sync. */
export async function probeLibrarySyncReadiness(
  db: Db,
  owner = 'guest',
): Promise<LibrarySyncReadiness> {
  try {
    return await db.withTransaction(async (tx) => {
      if (!(await hasLibrarySchema(tx))) {
        return { ready: false, reason: 'schema_missing', backend: null };
      }
      const control = await readControl(tx);
      if (!control || control.pending || control.owner !== owner) {
        return { ready: false, reason: 'consumer_suspended', backend: null };
      }
      const backend = (await meta(tx, owner, 'active_backend')) ?? 'async_v1';
      const locked = await meta(tx, owner, 'migration_lock');
      const proof = await meta(tx, owner, 'publication_proof');
      if (locked || proof || backend !== 'async_v1') {
        return { ready: false, reason: LIBRARY_SYNC_NOT_READY, backend };
      }
      return { ready: true, backend: 'async_v1' };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'library_schema_invalid') {
      return { ready: false, reason: 'schema_missing', backend: null };
    }
    throw error;
  }
}

export function assertLibrarySyncReady(status: LibrarySyncReadiness): void {
  if (status.ready) return;
  throw Error(status.reason === LIBRARY_SYNC_NOT_READY ? LIBRARY_SYNC_NOT_READY : 'consumer_suspended');
}

/** True when a storage error means the game-library blob sync must be skipped. */
export function isGameLibrarySyncSuspendedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /^(consumer_suspended|library_sync_not_ready)$/.test(message);
}

/** Production RPCs not applied yet, or an older client talking to a missing schema. */
export function isLibrarySyncSchemaMissing(error: unknown): boolean {
  if (error instanceof Error && error.message === 'schema_missing') return true;
  if (
    error &&
    typeof error === 'object' &&
    'kind' in error &&
    (error as { kind?: string }).kind === 'schema_missing'
  ) {
    return true;
  }
  return false;
}

/**
 * Paginated SQLite library sync may run when the library is published and the
 * reviewed Preview sync flag (or test override) is on. The KV blob remains
 * suspended either way.
 */
export async function probePaginatedLibrarySyncReadiness(
  db: Db,
  owner = 'guest',
): Promise<
  | { ready: true; backend: 'sqlite_v1'; generation: string }
  | { ready: false; reason: string; backend: string | null }
> {
  const { isPreviewLibrarySqliteSyncEnabled } = await import('./previewLibrarySqliteActivation.ts');
  if (!isPreviewLibrarySqliteSyncEnabled()) {
    return { ready: false, reason: 'library_sync_flag_off', backend: null };
  }
  try {
    return await db.withTransaction(async (tx) => {
      if (!(await hasLibrarySchema(tx))) {
        return { ready: false, reason: 'schema_missing', backend: null };
      }
      const control = await readControl(tx);
      if (!control || control.pending || control.owner !== owner) {
        return { ready: false, reason: 'consumer_suspended', backend: null };
      }
      const backend = (await meta(tx, owner, 'active_backend')) ?? 'async_v1';
      const generation = await meta(tx, owner, 'active_generation');
      if (backend !== 'sqlite_v1' || !generation) {
        return { ready: false, reason: LIBRARY_SYNC_NOT_READY, backend };
      }
      return { ready: true, backend: 'sqlite_v1', generation };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message === 'library_schema_invalid') {
      return { ready: false, reason: 'schema_missing', backend: null };
    }
    throw error;
  }
}
