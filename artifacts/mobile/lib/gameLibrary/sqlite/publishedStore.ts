import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { requireProof as check } from './historicalLibrary.ts';
import { bindLibrary } from './libraryAccess.ts';
import { hasLibrarySchema } from './legacyAccess.ts';
import { identity } from './migrationSource.ts';
import type { GameSearchFilter, PageRequest } from './types.ts';

// Explicit isolated entry only. No default DB, migration, schema creation,
// legacy snapshot fallback or implicit rebind on an account change.
export async function openPublishedStore(db: Db, owner: string, kv: KeyValueStorage) {
  check(
    isStorageLabRuntime() ||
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
    if (generation === undefined) generation = live;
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
    game(id: string) {
      return access.run('reader', (repo) => repo.getGame(id));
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
  };
}
