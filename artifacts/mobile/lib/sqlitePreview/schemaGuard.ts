import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_BACKEND_SQLITE,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_VERSION,
} from '../gameLibrary/sqlite/schema.ts';
import {
  OPENINGS_ENGINE_META_KEY,
  OPENINGS_ENGINE_META_VALUE,
} from '../openingsSqlite/schema.ts';
import {
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
} from './constants.ts';
import { SqlitePreviewError } from './errors.ts';
import type { SqlitePreviewMarkers } from './filesystem.ts';
import { assertSyncFoundationScope, migrateSqlitePreviewSchema } from './sync/migrate.ts';
import { SQLITE_PREVIEW_SCHEMA_V1, SYNC_FOUNDATION_INDEXES, SYNC_FOUNDATION_TABLES } from './sync/schema.ts';

const REQUIRED_TABLES = [
  'meta',
  'folders',
  'files',
  'sync_deleted',
  'kv_docs',
  'game_library_meta',
  'game_folders',
  'games',
  'game_sources',
  'game_annotations',
  'game_deleted_entities',
  'migration_operations',
  ...SYNC_FOUNDATION_TABLES,
] as const;

const REQUIRED_INDEXES = [
  'idx_files_folder',
  'idx_kv_docs_prefix',
  'idx_game_folders_parent',
  'idx_games_folder_imported',
  'idx_games_content_fp',
  'idx_games_moves_fp',
  'idx_games_annotation_fp',
  'idx_games_players',
  'idx_games_external',
  'idx_game_deleted_kind',
  'idx_migration_ops_owner',
  ...SYNC_FOUNDATION_INDEXES,
] as const;

const REQUIRED_COLUMNS: Record<string, readonly string[]> = {
  games: ['workspace_id', 'generation', 'id', 'folder_id', 'moves_json', 'headers_json'],
  game_annotations: ['workspace_id', 'generation', 'game_id', 'kind', 'payload_json', 'revision'],
  game_folders: ['workspace_id', 'generation', 'id', 'name', 'parent_id'],
  game_library_meta: ['workspace_id', 'generation', 'key', 'value'],
  files: ['id', 'folder_id', 'filename', 'pgn_text'],
  folders: ['id', 'name', 'parent_id'],
  meta: ['key', 'value'],
};

const EMPTY_TABLES = [
  'folders',
  'files',
  'sync_deleted',
  'kv_docs',
  'game_library_meta',
  'game_folders',
  'games',
  'game_sources',
  'game_annotations',
  'game_deleted_entities',
  'migration_operations',
] as const;

async function readMeta(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function assertAuthorizedSchema(db: OpeningsSqlDatabase): Promise<void> {
  await migrateSqlitePreviewSchema(db);
  await inspectSchema(db, false);
}

async function inspectSchema(db: OpeningsSqlDatabase, legacy: boolean): Promise<void> {
  const version = await db.getFirst<{ user_version: number }>('PRAGMA user_version');
  if (version?.user_version !== 0) throw new SqlitePreviewError('sqlite_unknown_version');
  const foreignKeys = await db.getFirst<{ foreign_keys: number }>('PRAGMA foreign_keys');
  if (foreignKeys?.foreign_keys !== 1) throw new SqlitePreviewError('sqlite_foreign_keys');

  const objects = await db.getAll<{ type: string; name: string }>(
    "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'",
  );
  const tables = new Set(objects.filter((row) => row.type === 'table').map((row) => row.name));
  const indexes = new Set(objects.filter((row) => row.type === 'index').map((row) => row.name));
  for (const row of objects) {
    if (row.type === 'table' && !(REQUIRED_TABLES as readonly string[]).includes(row.name)) {
      throw new SqlitePreviewError('sqlitepreview_unexpected_object');
    }
    if (row.type === 'view' || row.type === 'trigger') {
      throw new SqlitePreviewError('sqlitepreview_unexpected_object');
    }
  }
  for (const table of REQUIRED_TABLES) {
    if (legacy && (SYNC_FOUNDATION_TABLES as readonly string[]).includes(table)) continue;
    if (!tables.has(table)) throw new SqlitePreviewError('sqlite_schema_incomplete');
  }
  for (const index of REQUIRED_INDEXES) {
    if (legacy && (SYNC_FOUNDATION_INDEXES as readonly string[]).includes(index)) continue;
    if (!indexes.has(index)) throw new SqlitePreviewError('sqlitepreview_schema_index_missing');
  }
  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    const info = await db.getAll<{ name: string }>(`PRAGMA table_info(${table})`);
    const names = new Set(info.map((row) => row.name));
    for (const column of columns) {
      if (legacy && table === 'game_annotations' && column === 'revision') continue;
      if (!names.has(column)) throw new SqlitePreviewError('sqlitepreview_schema_column_missing');
    }
  }
  const gamesFk = await db.getAll<{ table: string; from: string; to: string }>(
    'PRAGMA foreign_key_list(games)',
  );
  if (!gamesFk.some((ref) => ref.table === 'game_folders' && ref.from === 'folder_id' && ref.to === 'id')) {
    throw new SqlitePreviewError('library_foreign_keys');
  }
  if (await db.getFirst('PRAGMA foreign_key_check')) {
    throw new SqlitePreviewError('sqlite_foreign_keys');
  }
  const integrity = await db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check');
  if (integrity?.integrity_check !== 'ok') throw new SqlitePreviewError('sqlitepreview_integrity_failed');
}

export async function readNativeIdentity(
  db: OpeningsSqlDatabase,
  expectedOwner: string = SQLITE_PREVIEW_OWNER,
): Promise<SqlitePreviewMarkers> {
  // A foreign or damaged file is refused before any migration writes to it.
  const before = await inspectNativeIdentity(db, expectedOwner);
  if (before.schema === SQLITE_PREVIEW_SCHEMA) return before;
  await assertAuthorizedSchema(db);
  await assertSyncFoundationScope(db, expectedOwner);
  return { ...before, schema: SQLITE_PREVIEW_SCHEMA };
}

/** Read identity without migrating. Used while a restore journal still checks the file digest. */
export async function inspectNativeIdentity(
  db: OpeningsSqlDatabase,
  expectedOwner: string = SQLITE_PREVIEW_OWNER,
): Promise<SqlitePreviewMarkers> {
  const hasMeta = await db.getFirst<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'",
  );
  const stored = hasMeta ? await readMeta(db, SQLITE_PREVIEW_META.schema) : null;
  if (stored != null && stored !== SQLITE_PREVIEW_SCHEMA_V1 && stored !== SQLITE_PREVIEW_SCHEMA) {
    throw new SqlitePreviewError(
      Number(stored) > Number(SQLITE_PREVIEW_SCHEMA) ? 'sqlitepreview_schema_future' : 'sqlitepreview_schema_unknown',
    );
  }
  const legacy = stored === SQLITE_PREVIEW_SCHEMA_V1;
  await inspectSchema(db, legacy);
  const engine = await readMeta(db, OPENINGS_ENGINE_META_KEY);
  if (engine !== OPENINGS_ENGINE_META_VALUE) throw new SqlitePreviewError('sqlite_unknown_engine');
  const librarySchema = await readMeta(db, GAME_LIBRARY_SCHEMA_META_KEY);
  if (librarySchema !== String(GAME_LIBRARY_SCHEMA_VERSION)) {
    throw new SqlitePreviewError(
      librarySchema && Number(librarySchema) > GAME_LIBRARY_SCHEMA_VERSION
        ? 'library_schema_future'
        : 'library_schema_invalid',
    );
  }
  const backend = await readMeta(db, GAME_LIBRARY_BACKEND_META_KEY);
  if (backend !== GAME_LIBRARY_BACKEND_SQLITE) {
    throw new SqlitePreviewError('sqlitepreview_backend_not_native');
  }
  const markers: SqlitePreviewMarkers = {
    origin: (await readMeta(db, SQLITE_PREVIEW_META.origin)) ?? '',
    spaceId: (await readMeta(db, SQLITE_PREVIEW_META.spaceId)) ?? '',
    owner: (await readMeta(db, SQLITE_PREVIEW_META.owner)) ?? '',
    generation: (await readMeta(db, SQLITE_PREVIEW_META.generation)) ?? '',
    schema: (await readMeta(db, SQLITE_PREVIEW_META.schema)) ?? '',
  };
  if (markers.origin !== SQLITE_PREVIEW_ORIGIN) {
    throw new SqlitePreviewError('sqlitepreview_unrecognized_database');
  }
  if (markers.owner !== expectedOwner) {
    throw new SqlitePreviewError('sqlitepreview_unexpected_owner');
  }
  if (!legacy && markers.schema !== SQLITE_PREVIEW_SCHEMA) {
    throw new SqlitePreviewError(
      markers.schema && Number(markers.schema) > Number(SQLITE_PREVIEW_SCHEMA)
        ? 'sqlitepreview_schema_future'
        : 'sqlitepreview_schema_unknown',
    );
  }
  if (!markers.spaceId || markers.generation !== SQLITE_PREVIEW_GENERATION) {
    throw new SqlitePreviewError('sqlitepreview_identity_incoherent');
  }
  if (!legacy) await assertSyncFoundationScope(db, expectedOwner);
  return markers;
}

export async function assertSpaceRowsBelong(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<void> {
  const generation = Number(SQLITE_PREVIEW_GENERATION);
  const scoped = [
    'game_library_meta',
    'game_folders',
    'games',
    'game_sources',
    'game_annotations',
    'game_deleted_entities',
  ];
  for (const table of scoped) {
    const foreign = await db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id != ? OR generation != ?`,
      [spaceId, generation],
    );
    if (Number(foreign?.n ?? 0) !== 0) {
      throw new SqlitePreviewError('sqlitepreview_foreign_space_rows');
    }
  }
  const foreignOps = await db.getFirst<{ n: number }>(
    'SELECT COUNT(*) AS n FROM migration_operations WHERE owner_id != ?',
    [spaceId],
  );
  if (Number(foreignOps?.n ?? 0) !== 0) {
    throw new SqlitePreviewError('sqlitepreview_foreign_space_rows');
  }
}

export async function assertEmptyGuest(db: OpeningsSqlDatabase): Promise<void> {
  for (const table of [...EMPTY_TABLES, ...SYNC_FOUNDATION_TABLES.filter((name) => name !== 'sync_meta')]) {
    const row = await db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
    if (Number(row?.n ?? 0) !== 0) throw new SqlitePreviewError('sqlitepreview_unexpected_user_data');
  }
  const fixture = await readMeta(db, 'fixture.02c');
  if (fixture != null) throw new SqlitePreviewError('sqlitepreview_fixture_refused');
}

export async function businessIsEmpty(db: OpeningsSqlDatabase): Promise<boolean> {
  for (const table of ['games', 'game_folders', 'files', 'folders'] as const) {
    const row = await db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
    if (Number(row?.n ?? 0) !== 0) return false;
  }
  return true;
}
