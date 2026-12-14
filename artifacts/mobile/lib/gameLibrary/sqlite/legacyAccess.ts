import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import {
  GAME_LIBRARY_BACKEND_ASYNC,
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_VERSION,
  GAME_LIBRARY_TABLES,
} from './schema.ts';

// Read only. Startup must never install a missing schema as a side effect of routing.
export async function hasLibrarySchema(tx: Db): Promise<boolean> {
  const tables = await tx.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const names = new Set(tables.map((row) => row.name));
  const meta = (key: string) =>
    tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  const schema = await meta(GAME_LIBRARY_SCHEMA_META_KEY);
  const backend = await meta(GAME_LIBRARY_BACKEND_META_KEY);
  if (!schema && !backend && !GAME_LIBRARY_TABLES.some((name) => names.has(name))) return false;
  // The global marker describes the legacy default. Publication is per workspace.
  if (
    schema?.value !== String(GAME_LIBRARY_SCHEMA_VERSION) ||
    backend?.value !== GAME_LIBRARY_BACKEND_ASYNC ||
    !GAME_LIBRARY_TABLES.every((name) => names.has(name))
  )
    throw Error('library_schema_invalid');
  return true;
}

/** Whole-document consumers cannot read or overwrite a reserved or published library. */
export async function assertLegacyLibrary(db: Db): Promise<void> {
  await db.withTransaction(async (tx) => {
    if (!(await hasLibrarySchema(tx))) return;
    const control = await readControl(tx);
    if (!control || control.pending) throw Error('consumer_suspended');
    const evidence = await tx.getFirst(
      `SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0
       AND (key IN ('migration_lock','publication_proof','preparing_generation','validated_generation')
         OR (key='active_backend' AND value<>'async_v1'))
       UNION ALL SELECT 1 FROM migration_operations WHERE owner_id=? LIMIT 1`,
      [control.owner, control.owner],
    );
    if (evidence) throw Error('consumer_suspended');
  });
}
