import { matchesLibraryPick } from '../display.ts';
import type { ImportedChessGame } from '../types.ts';
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { isProductRehearsalRuntime } from './isolatedRuntime.ts';
import {
  isPreviewLibrarySqliteMigrateEnabled,
  isPreviewLibrarySqliteSyncEnabled,
} from './previewLibrarySqliteActivation.ts';
import { sha256Hex } from './fingerprints.ts';
import { inspectLibraryRoute, libraryRoute } from './migrationCoordinator.ts';
import { bindLibrary } from './libraryAccess.ts';
import { assertImportIdle } from './importAdmission.ts';
import { hasLibrarySchema } from './legacyAccess.ts';
import { identity } from './migrationSource.ts';
import type { GameSearchFilter, PageRequest } from './types.ts';

// Explicit isolated entry only. No default DB, migration, schema creation,
// legacy snapshot fallback or implicit rebind on an account change.
//
// Allowed runtimes:
// - Storage Lab (android lab package)
// - Product Rehearsal (com.anychess.storage.rehearsal) — real AsyncStorage, not MemoryKV
// - Node + MemoryKeyValueStorage (unit / CI harness only)
// - Preview only when PREVIEW_LIBRARY_SQLITE_MIGRATE / SYNC is explicitly enabled (default OFF)
// Stable / ordinary Preview / Dev stay refused.
export type LibraryContinuity = {
  identity: string | null;
  route: { epoch: number; generation: string; backend: string; lock: string };
};

function allowsPublishedLibraryRuntime(kv: KeyValueStorage): boolean {
  if (isStorageLabRuntime() || isProductRehearsalRuntime()) return true;
  if (
    kv instanceof MemoryKeyValueStorage &&
    typeof process !== 'undefined' &&
    process.release?.name === 'node'
  ) {
    return true;
  }
  return isPreviewLibrarySqliteMigrateEnabled() || isPreviewLibrarySqliteSyncEnabled();
}

/**
 * Identity, epoch, generation and publication lock.
 * Consumer admission is a separate check and is not applied here.
 */
export async function assertLibraryContinuity(
  tx: Db,
  owner: string,
  kv: KeyValueStorage,
  expected?: LibraryContinuity,
): Promise<LibraryContinuity> {
  check(allowsPublishedLibraryRuntime(kv), 'synthetic_only');
  const seal = await tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
    'fixture.02c',
  ]);
  check(seal?.value === 'isolated', 'synthetic_only');
  check(await hasLibrarySchema(tx), 'library_schema_invalid');
  check(
    (await tx.getFirst('PRAGMA user_version'))?.user_version === 0 &&
      (await tx.getFirst('PRAGMA foreign_keys'))?.foreign_keys === 1,
    'library_schema_invalid',
  );
  const liveIdentity = await identity(kv, owner);
  const route = await libraryRoute(tx, owner);
  const lock = route.lock;
  const generation = route.generation;
  check(route.backend === 'sqlite_v1' && lock && generation, 'consumer_suspended');
  const row = await tx.getFirst<{ detail_json: string }>(
    'SELECT detail_json FROM migration_operations WHERE owner_id=? AND operation_id=?',
    [owner, lock],
  );
  check(
    row && JSON.parse(row.detail_json).remote === (await sha256Hex(liveIdentity ?? '')),
    'stale_library',
  );
  const live: LibraryContinuity = {
    identity: liveIdentity,
    route: {
      epoch: route.epoch,
      generation,
      backend: route.backend,
      lock,
    },
  };
  if (expected) {
    check(live.identity === expected.identity, 'stale_library');
    check(
      live.route.epoch === expected.route.epoch &&
        live.route.generation === expected.route.generation &&
        live.route.backend === expected.route.backend &&
        live.route.lock === expected.route.lock,
      'stale_library',
    );
  }
  return live;
}

export async function openPublishedStore(
  db: Db,
  owner: string,
  kv: KeyValueStorage,
  opts?: { restoreInspection?: boolean; importResume?: boolean },
) {
  const restoreInspection = opts?.restoreInspection === true;
  const importResume = opts?.importResume === true;
  const routeOf = restoreInspection ? inspectLibraryRoute : libraryRoute;
  check(allowsPublishedLibraryRuntime(kv), 'synthetic_only');
  let retired = false;
  let generation: string | null | undefined;
  const guard = async (tx: Db) => {
    check(!retired, 'stale_library');
    const seal = await tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
      'fixture.02c',
    ]);
    check(seal?.value === 'isolated', 'synthetic_only');
    check(await hasLibrarySchema(tx), 'library_schema_invalid');
    check(
      (await tx.getFirst('PRAGMA user_version'))?.user_version === 0 &&
        (await tx.getFirst('PRAGMA foreign_keys'))?.foreign_keys === 1,
      'library_schema_invalid',
    );
    const live = await identity(kv, owner);
    if (generation === undefined) {
      const route = await routeOf(tx, owner);
      check(route.backend === 'sqlite_v1' && route.lock, 'consumer_suspended');
      const row = await tx.getFirst<{ detail_json: string }>(
        'SELECT detail_json FROM migration_operations WHERE owner_id=? AND operation_id=?',
        [owner, route.lock],
      );
      check(
        row && JSON.parse(row.detail_json).remote === (await sha256Hex(live ?? '')),
        'stale_library',
      );
      generation = live;
    }
    check(live === generation, 'stale_library');
    if (!importResume) {
      const route = await routeOf(tx, owner);
      await assertImportIdle(tx, owner, route.generation);
    }
    check(!retired, 'stale_library');
  };
  const access = await bindLibrary(db, owner, guard, restoreInspection);
  check(access.backend === 'sqlite_v1', 'consumer_suspended');
  return {
    retire() {
      retired = true;
    },
    present: access.present,
    page(filter: GameSearchFilter, page: PageRequest) {
      return access.run('search', (repo) => repo.search(filter, page));
    },
    browse(folderId: string | null | undefined, cursor: string | null, query: string) {
      return access.run('library', async (repo) => {
        const offset = cursor?.startsWith('f:') ? Number(cursor.slice(2)) : 0;
        const folders =
          folderId !== undefined && (!cursor || cursor.startsWith('f:'))
            ? await repo.folderSlice(folderId, offset)
            : [];
        const games: ImportedChessGame[] = [];
        if (folders.length > 25)
          return { folders: folders.slice(0, 25), games, nextCursor: 'f:' + (offset + 25) };
        // Match on summaries, including event/date and literal %/_, just like the KV picker.
        // Fetch verified PGNs only for visible rows. The extra match proves another page.
        let after = cursor?.startsWith('f:') ? null : cursor;
        let last: string | null = null;
        do {
          const result = await repo.listGamesPage(
            { folderId },
            { limit: query ? 100 : 26, cursor: after },
          );
          for (const row of result.items) {
            if (query && !matchesLibraryPick(row, query)) continue;
            if (games.length === 25) return { folders, games, nextCursor: last };
            const game = await repo.getGame(row.id);
            if (!game) throw Error('projection_mismatch');
            games.push(game);
            last = row.importedAt + ':' + row.id;
          }
          after = result.nextCursor;
        } while (after);
        return { folders, games, nextCursor: null };
      });
    },
    game(id: string) {
      return access.run('reader', (repo) => repo.getGame(id));
    },
    moveTargets() {
      return access.run('folders', async (repo) => {
        const folders = [];
        for (;;) {
          const rows = await repo.folderSlice(undefined, folders.length);
          folders.push(...rows.slice(0, 25));
          if (rows.length <= 25) return folders;
        }
      });
    },
    folder(id: string) {
      return access.run('folders', (repo) => repo.getFolder(id));
    },
    snapshot() {
      return access.run('library', (repo) => repo.localSnapshot());
    },
    count() {
      return access.run('library', (repo) => repo.count());
    },
    /**
     * Full live library for personal backup / workspace export.
     * Walks folder, game and tombstone pages, then loads each game with
     * PGN digest verification. Does not use the UI snapshot budget
     * (`library_page_required`); a short page is not treated as the end
     * of the corpus until SQL counts match.
     */
    exportLiveLibrary() {
      return access.run('library', async (repo) => {
        const counts = await repo.count();
        const folders = [];
        for (;;) {
          const slice = await repo.folderSlice(undefined, folders.length);
          folders.push(...slice.slice(0, 25));
          if (slice.length <= 25) break;
        }
        const games = [];
        let cursor: string | null = null;
        for (;;) {
          const page = await repo.listGamesPage({}, { limit: 100, cursor });
          for (const row of page.items) {
            const game = await repo.getGame(row.id);
            if (!game) throw Error('projection_mismatch');
            games.push(game);
          }
          if (!page.nextCursor) break;
          cursor = page.nextCursor;
        }
        // listGamesPage is imported_at DESC; historical snapshots are ASC.
        games.sort((a, b) => {
          const left = a.source?.importedAt ?? 0;
          const right = b.source?.importedAt ?? 0;
          if (left !== right) return left - right;
          return a.id.localeCompare(b.id);
        });
        const syncDeletedIds: string[] = [];
        for (;;) {
          const page = await repo.listDeletedPage(syncDeletedIds.length, 100);
          syncDeletedIds.push(...page.slice(0, 100));
          if (page.length <= 100) break;
        }
        if (
          folders.length !== counts.folders ||
          games.length !== counts.games ||
          syncDeletedIds.length !== counts.deleted
        ) {
          throw Error('count_mismatch');
        }
        return {
          version: 2 as const,
          folders,
          games,
          syncDeletedIds,
        };
      });
    },
    rename(id: string, name: string) {
      return access.run('library', (repo) => repo.renameGame(id, name));
    },
    createFolder(
      name: string,
      parentId: string | null = null,
      options?: { systemKey?: 'unfiled'; id?: string },
    ) {
      return access.run('mutate', (repo) => repo.createFolder(name, parentId, options));
    },
    renameFolder(id: string, name: string) {
      return access.run('mutate', (repo) => repo.updateFolder(id, { name }));
    },
    deleteFolder(id: string, options?: { deleteContents?: boolean }) {
      return access.run('mutate', (repo) => repo.deleteFolder(id, options));
    },
    moveGame(id: string, folderId: string | null) {
      return access.run('mutate', (repo) => repo.moveGame(id, folderId));
    },
    deleteGame(id: string) {
      return access.run('mutate', (repo) => repo.deleteGame(id));
    },
    createGame(game: import('./types.ts').StoredGameRecord) {
      return access.run('mutate', (repo) => repo.createGame(game));
    },
    updateGame(id: string, patch: Partial<import('./types.ts').StoredGameRecord>) {
      return access.run('mutate', (repo) => repo.updateGame(id, patch));
    },
  };
}
