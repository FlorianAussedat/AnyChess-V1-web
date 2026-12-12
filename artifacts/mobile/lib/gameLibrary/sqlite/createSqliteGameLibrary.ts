import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureOpeningsSchema } from '../../openingsSqlite/openingsCorpus.ts';
import { ensureGameLibrarySchema } from './ensureGameLibrarySchema.ts';
import { SqliteGameLibraryRepository } from './SqliteGameLibraryRepository.ts';

/**
 * Opens the destination repository on the shared corpus DB.
 * Does not switch GameLibraryStore / AsyncStorage consumers.
 *
 * Schema only: the owner may still be unbound. Callers bind a generation with
 * `repo.ensureGeneration()` after `recordWorkspace`.
 */
export async function createSqliteGameLibraryRepository(
  db: OpeningsSqlDatabase,
): Promise<SqliteGameLibraryRepository> {
  await ensureOpeningsSchema(db);
  await ensureGameLibrarySchema(db);
  const repo = new SqliteGameLibraryRepository(db);
  await repo.assertNotActivated();
  return repo;
}
