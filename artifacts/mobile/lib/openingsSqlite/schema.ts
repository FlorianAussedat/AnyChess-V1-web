/**
 * Canonical SQL DDL for the openings corpus (Preview 0.0.8+).
 * Lot 02B adds game-library tables in the same DB via
 * gameLibrary/sqlite/schema.ts — keep PRAGMA user_version = 0 /
 * engine sqlite_v1; library.schema is a separate meta key.
 */
export const OPENINGS_SQLITE_SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  side TEXT,
  enabled INTEGER,
  system_key TEXT,
  sort_index INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY NOT NULL,
  folder_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  display_name TEXT,
  imported_at TEXT NOT NULL,
  updated_at TEXT,
  enabled INTEGER,
  priority INTEGER,
  sort_index INTEGER,
  summary_json TEXT NOT NULL,
  pgn_text TEXT NOT NULL,
  FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sync_deleted (
  id TEXT PRIMARY KEY NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_docs (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
CREATE INDEX IF NOT EXISTS idx_kv_docs_prefix ON kv_docs(key);
`;

export const OPENINGS_DB_NAME = 'anychess_openings_v1.db';
export const OPENINGS_ENGINE_META_KEY = 'engine';
export const OPENINGS_ENGINE_META_VALUE = 'sqlite_v1';
