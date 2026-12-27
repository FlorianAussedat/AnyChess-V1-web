/** Isolated Android probe identity. Never Preview, Lab, or Rehearsal. */
export const SQLITE_PREVIEW_VARIANT = 'sqlitepreview';
export const SQLITE_PREVIEW_PACKAGE = 'com.anychess.sqlitepreview';
export const SQLITE_PREVIEW_SCHEME = 'anychesssqlitepreview';
export const SQLITE_PREVIEW_NAME = 'AnyChess SQLite Essai';

/** Single guest business file for the S1 probe. Not the historical corpus name. */
export const SQLITE_PREVIEW_DB_NAME = 'sqlitepreview-guest.db';
export const SQLITE_PREVIEW_SESSION_DB_NAME = 'sqlitepreview-session.db';
export const SQLITE_PREVIEW_ACCOUNT_DB_PREFIX = 'sqlitepreview-account-';
export const SQLITE_PREVIEW_DIR = 'anychess-sqlitepreview';
export const SQLITE_PREVIEW_INTENT_FILE = 'creation.intent.json';
export const SQLITE_PREVIEW_VALIDATED_FILE = 'space.validated.json';

export const SQLITE_PREVIEW_ORIGIN = 'native_blank_v1';
export const SQLITE_PREVIEW_OWNER = 'guest';
export const SQLITE_PREVIEW_SCHEMA = '2';
/** Schema written by Preview vc5. Opened databases migrate to schema 2. */
export const SQLITE_PREVIEW_SCHEMA_V1 = '1';
export const SQLITE_PREVIEW_GENERATION = '1';

export const SQLITE_PREVIEW_META = {
  origin: 'sqlitepreview.origin',
  spaceId: 'sqlitepreview.space_id',
  owner: 'sqlitepreview.owner',
  generation: 'sqlitepreview.generation',
  schema: 'sqlitepreview.schema',
} as const;

/** Historical or laboratory database names this variant must never open. */
export const SQLITE_PREVIEW_FORBIDDEN_DB_NAMES = [
  'anychess_openings_v1.db',
  'rehearsal-openings.db',
  'rehearsal-score.db',
  'anychess_storage_lab_v1.db',
  'anychess_storage_lab_matrix_v1.db',
  'anychess_storage_lab_env_probe.db',
  'RKStorage',
] as const;
