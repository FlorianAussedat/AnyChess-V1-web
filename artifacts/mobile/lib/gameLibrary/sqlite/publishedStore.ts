import { matchesLibraryPick } from '../display.ts';
import type { ImportedChessGame } from '../types.ts';
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { isProductRehearsalRuntime } from './isolatedRuntime.ts';
import { sha256Hex } from './fingerprints.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { bindLibrary } from './libraryAccess.ts';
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
// Stable / Preview / Dev never set product-rehearsal identity, so they stay refused.
export async function openPublishedStore(db: Db, owner: string, kv: KeyValueStorage) {
  check(
    isStorageLabRuntime() ||
      isProductRehearsalRuntime() ||
      (kv instanceof MemoryKeyValueStorage &&
        typeof process !== 'undefined' &&
        process.release?.name === 'node'),
    'synthetic_only',
  );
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
      const route = await libraryRoute(tx, owner);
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
    check(!retired, 'stale_library');
  };
  const access = await bindLibrary(db, owner, guard);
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
