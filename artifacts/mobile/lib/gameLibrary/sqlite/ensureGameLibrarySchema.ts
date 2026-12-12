import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  GAME_LIBRARY_BACKEND_ASYNC,
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_SQL,
  GAME_LIBRARY_SCHEMA_VERSION,
  GAME_LIBRARY_TABLES,
} from './schema.ts';

async function readMeta(
  db: OpeningsSqlDatabase,
  key: string,
): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [key],
  );
  return row?.value ?? null;
}

async function upsertMeta(
  db: OpeningsSqlDatabase,
  key: string,
  value: string,
): Promise<void> {
  const existing = await readMeta(db, key);
  if (existing == null) {
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', [key, value]);
  } else if (existing !== value) {
    await db.run('UPDATE meta SET value = ? WHERE key = ?', [value, key]);
  }
}

/**
 * Extends the openings corpus DB with game-library tables.
 * Compatible with lot 02A: keeps PRAGMA user_version = 0 / engine sqlite_v1.
 * Refuses future library.schema versions without accepting them blindly.
 */
export async function ensureGameLibrarySchema(
  db: OpeningsSqlDatabase,
): Promise<void> {
  await db.withTransaction(async (tx) => {
    const version = await tx.getFirst<{ user_version: number }>(
      'PRAGMA user_version',
    );
    if (version?.user_version !== 0) {
      throw new Error('sqlite_unknown_version');
    }

    const tables = await tx.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const names = new Set(tables.map((row) => row.name));
    for (const required of ['meta', 'files', 'folders', 'sync_deleted', 'kv_docs']) {
      if (!names.has(required)) throw new Error('sqlite_schema_incomplete');
    }

    const libraryPresent = GAME_LIBRARY_TABLES.some((name) => names.has(name));
    const schemaRaw = await readMeta(tx, GAME_LIBRARY_SCHEMA_META_KEY);

    if (schemaRaw != null) {
      if (!/^(0|[1-9][0-9]*)$/.test(schemaRaw)) {
        throw new Error('library_schema_invalid');
      }
      const schemaVersion = Number(schemaRaw);
      if (!Number.isSafeInteger(schemaVersion)) {
        throw new Error('library_schema_invalid');
      }
      if (schemaVersion > GAME_LIBRARY_SCHEMA_VERSION) {
        throw new Error('library_schema_future');
      }
      if (schemaVersion < 1) {
        throw new Error('library_schema_invalid');
      }
      for (const name of GAME_LIBRARY_TABLES) {
        if (!names.has(name)) throw new Error('library_schema_incomplete');
      }
      const fk = await tx.getAll<{ table: string; from: string; to: string }>(
        'PRAGMA foreign_key_list(games)',
      );
      if (
        !fk.some(
          (ref) =>
            ref.table === 'game_folders' &&
            ref.from === 'folder_id' &&
            ref.to === 'id',
        )
      ) {
        throw new Error('library_foreign_keys');
      }
      if (await tx.getFirst('PRAGMA foreign_key_check')) {
        throw new Error('library_foreign_keys');
      }
      // Never auto-activate SQLite as live backend.
      const backend = await readMeta(tx, GAME_LIBRARY_BACKEND_META_KEY);
      if (backend == null) {
        await upsertMeta(tx, GAME_LIBRARY_BACKEND_META_KEY, GAME_LIBRARY_BACKEND_ASYNC);
      } else if (backend !== GAME_LIBRARY_BACKEND_ASYNC && backend !== 'sqlite_v1') {
        throw new Error('library_backend_unknown');
      }
      return;
    }

    if (libraryPresent) {
      throw new Error('library_schema_incomplete');
    }

    await tx.exec(GAME_LIBRARY_SCHEMA_SQL);
    await upsertMeta(
      tx,
      GAME_LIBRARY_SCHEMA_META_KEY,
      String(GAME_LIBRARY_SCHEMA_VERSION),
    );
    await upsertMeta(tx, GAME_LIBRARY_BACKEND_META_KEY, GAME_LIBRARY_BACKEND_ASYNC);

    const check = await readMeta(tx, GAME_LIBRARY_SCHEMA_META_KEY);
    if (check !== String(GAME_LIBRARY_SCHEMA_VERSION)) {
      throw new Error('library_schema_invalid');
    }
  });
}

export async function readActiveLibraryBackend(
  db: OpeningsSqlDatabase,
): Promise<'async_v1' | 'sqlite_v1'> {
  const value = await readMeta(db, GAME_LIBRARY_BACKEND_META_KEY);
  if (value === 'sqlite_v1') return 'sqlite_v1';
  return 'async_v1';
}
