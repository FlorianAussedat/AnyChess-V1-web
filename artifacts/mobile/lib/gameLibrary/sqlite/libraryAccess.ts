import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { inspectLibraryRoute, libraryRoute } from './migrationCoordinator.ts';
import { SqliteGameLibraryRepository } from './SqliteGameLibraryRepository.ts';
import { requireProof as check } from './historicalLibrary.ts';

type Consumer =
  | 'library'
  | 'reader'
  | 'analyzer'
  | 'folders'
  | 'search'
  | 'mutate'
  | 'imports'
  | 'backup'
  | 'restore'
  | 'sync'
  | 'account';
type Local = Pick<
  SqliteGameLibraryRepository,
  | 'localSnapshot'
  | 'renameGame'
  | 'getGame'
  | 'listGamesPage'
  | 'search'
  | 'getFolder'
  | 'listFolders'
  | 'folderSlice'
  | 'listDeletedPage'
  | 'count'
  | 'updateGame'
  | 'createFolder'
  | 'updateFolder'
  | 'deleteFolder'
  | 'moveGame'
  | 'deleteGame'
  | 'createGame'
>;

// Capture before scheduling work, never after the callback resumes. Only pass
// synchronous UI commits to present(), not an async function that can outlive tx.
export async function bindLibrary(
  db: Db,
  owner: string,
  guard?: (tx: Db) => Promise<void>,
  restoreInspection = false,
) {
  const routeOf = restoreInspection ? inspectLibraryRoute : libraryRoute;
  const token = await db.withTransaction(async (tx) => {
    await guard?.(tx);
    return routeOf(tx, owner);
  });
  async function current(tx: Db) {
    await guard?.(tx);
    const live = await routeOf(tx, owner);
    check(
      live.epoch === token.epoch &&
        live.backend === token.backend &&
        live.generation === token.generation &&
        live.lock === token.lock,
      'stale_library',
    );
  }
  return {
    backend: token.backend,
    run<T>(consumer: Consumer, operation: (repo: Local) => Promise<T>) {
      // Stay on this handle. A nested call on an outer Expo connection queues
      // behind the exclusive transaction and deadlocks.
      return db.withTransaction(async (tx) => {
        await current(tx);
        check(
          token.backend === 'sqlite_v1' &&
            ['library', 'reader', 'analyzer', 'folders', 'search', 'mutate'].includes(consumer),
          'consumer_suspended',
        );
        const result = await operation(new SqliteGameLibraryRepository(tx));
        await current(tx);
        return result;
      });
    },
    present(commit: () => void) {
      return db.withTransaction(async (tx) => {
        await current(tx);
        commit();
      });
    },
  };
}
