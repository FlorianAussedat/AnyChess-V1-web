/**
 * Game-library tables hosted in the existing openings corpus database.
 * App storage schema version, SQLite PRAGMA user_version, and document
 * versions (gameLibrary.v1 key / snapshot.version) remain independent.
 */

/** Controlled library DDL generation stored in meta.library.schema */
export const GAME_LIBRARY_SCHEMA_VERSION = 1;

export const GAME_LIBRARY_SCHEMA_META_KEY = 'library.schema';

/**
 * Active read/write backend for the live library.
 * Lot 02B installs tables but keeps async_v1 — no automatic switch.
 */
export const GAME_LIBRARY_BACKEND_META_KEY = 'library.active_backend';
export const GAME_LIBRARY_BACKEND_ASYNC = 'async_v1';
export const GAME_LIBRARY_BACKEND_SQLITE = 'sqlite_v1';

export const GAME_LIBRARY_TABLES = [
  'game_library_meta',
  'game_folders',
  'games',
  'game_sources',
  'game_annotations',
  'game_deleted_entities',
  'migration_operations',
] as const;

export const GAME_LIBRARY_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS game_library_meta (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (workspace_id, generation, key)
);

CREATE TABLE IF NOT EXISTS game_folders (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  system_key TEXT,
  sort_index INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, generation, id),
  FOREIGN KEY (workspace_id, generation, parent_id)
    REFERENCES game_folders(workspace_id, generation, id)
);

CREATE TABLE IF NOT EXISTS games (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  id TEXT NOT NULL,
  folder_id TEXT,
  display_name TEXT,
  moves_fingerprint TEXT NOT NULL,
  content_fingerprint TEXT NOT NULL,
  annotation_fingerprint TEXT NOT NULL,
  headers_json TEXT NOT NULL,
  initial_fen TEXT NOT NULL,
  moves_json TEXT NOT NULL,
  has_variations INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  white TEXT,
  black TEXT,
  game_date TEXT,
  imported_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  source_file_name TEXT,
  platform TEXT,
  external_id TEXT,
  unknown_fields_json TEXT,
  analysis_meta_json TEXT,
  PRIMARY KEY (workspace_id, generation, id),
  FOREIGN KEY (workspace_id, generation, folder_id)
    REFERENCES game_folders(workspace_id, generation, id)
);

CREATE TABLE IF NOT EXISTS game_sources (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  game_id TEXT NOT NULL,
  raw_pgn TEXT NOT NULL,
  raw_pgn_sha256 TEXT NOT NULL,
  provenance_json TEXT,
  PRIMARY KEY (workspace_id, generation, game_id),
  FOREIGN KEY (workspace_id, generation, game_id)
    REFERENCES games(workspace_id, generation, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS game_annotations (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  game_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, generation, game_id, kind),
  FOREIGN KEY (workspace_id, generation, game_id)
    REFERENCES games(workspace_id, generation, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS game_deleted_entities (
  workspace_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, generation, id)
);

CREATE TABLE IF NOT EXISTS migration_operations (
  operation_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  target_generation INTEGER NOT NULL,
  state TEXT NOT NULL,
  progress_cursor TEXT,
  counters_json TEXT NOT NULL,
  digests_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  detail_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_game_folders_parent
  ON game_folders(workspace_id, generation, parent_id, sort_index);
CREATE INDEX IF NOT EXISTS idx_games_folder_imported
  ON games(workspace_id, generation, folder_id, imported_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_games_content_fp
  ON games(workspace_id, generation, content_fingerprint);
CREATE INDEX IF NOT EXISTS idx_games_moves_fp
  ON games(workspace_id, generation, moves_fingerprint);
CREATE INDEX IF NOT EXISTS idx_games_annotation_fp
  ON games(workspace_id, generation, annotation_fingerprint);
CREATE INDEX IF NOT EXISTS idx_games_players
  ON games(workspace_id, generation, white, black);
CREATE INDEX IF NOT EXISTS idx_games_external
  ON games(workspace_id, generation, platform, external_id);
CREATE INDEX IF NOT EXISTS idx_game_deleted_kind
  ON game_deleted_entities(workspace_id, generation, entity_kind);
CREATE INDEX IF NOT EXISTS idx_migration_ops_owner
  ON migration_operations(owner_id, updated_at);
`;
