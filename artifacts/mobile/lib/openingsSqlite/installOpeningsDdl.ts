import type { OpeningsSqlDatabase } from './OpeningsSqliteDatabase.ts';
import {
  OPENINGS_ENGINE_META_KEY,
  OPENINGS_ENGINE_META_VALUE,
  OPENINGS_SQLITE_SCHEMA_SQL,
} from './schema.ts';

/**
 * Install or verify the openings DDL.
 * This module imports only the SQL contract. It does not resolve KV keys,
 * repertoire shards, or any historical database name.
 */
export async function ensureOpeningsSchema(db: OpeningsSqlDatabase): Promise<void> {
  await db.withTransaction(async (tx) => {
    const version = await tx.getFirst<{ user_version: number }>('PRAGMA user_version');
    if (version?.user_version !== 0) throw new Error('sqlite_unknown_version');
    const tables = await tx.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    if (tables.length) {
      const names = new Set(tables.map((row) => row.name));
      if (!['meta', 'files', 'folders', 'sync_deleted', 'kv_docs'].every((name) => names.has(name)))
        throw new Error('sqlite_schema_incomplete');
      const engine = await tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        OPENINGS_ENGINE_META_KEY,
      ]);
      if (engine?.value !== OPENINGS_ENGINE_META_VALUE) throw new Error('sqlite_unknown_engine');
      const fk = await tx.getAll<{ table: string; from: string; to: string }>(
        'PRAGMA foreign_key_list(files)',
      );
      if (!fk.some((ref) => ref.table === 'folders' && ref.from === 'folder_id' && ref.to === 'id'))
        throw new Error('sqlite_foreign_keys');
      if (await tx.getFirst('PRAGMA foreign_key_check')) throw new Error('sqlite_foreign_keys');
      return;
    }
    await tx.exec(OPENINGS_SQLITE_SCHEMA_SQL);
    await tx.run('INSERT INTO meta (key, value) VALUES (?, ?)', [
      OPENINGS_ENGINE_META_KEY,
      OPENINGS_ENGINE_META_VALUE,
    ]);
  });
}
