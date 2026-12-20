import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { mergePreferencesDocument } from '../preferences/PreferencesStore.ts';
import { parsePgn } from '../repertoire/pgnParser.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import {
  isOpeningStatsBatchKey,
  OPENING_STATS_META_KEY,
  OPENING_STATS_SCHEMA_VERSION,
} from '../openingStats/types.ts';
import {
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
} from './constants.ts';

export type GuestSnapshotIdentity = {
  spaceId: string;
  generation: string;
  owner: string;
  origin: string;
};

const REQUIRED_TABLES = [
  'meta',
  'folders',
  'files',
  'kv_docs',
  'game_folders',
  'games',
  'game_sources',
] as const;

const ACTIVITY_SESSIONS_KEY = StorageKeys.activitySessions.key;
const MASTERY_KEY = StorageKeys.openingLineMastery.key;
const PREFERENCES_KEY = StorageKeys.userPreferences.key;

async function metaValue(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

function businessMismatch(): never {
  throw new Error('sqlitepreview_backup_business_mismatch');
}

function parseJson(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`sqlitepreview_backup_business_mismatch:${label}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** PGN must parse and look like a game, not arbitrary text. */
function assertPgnText(raw: string, label: string): void {
  if (!raw.trim()) businessMismatch();
  const looksLikePgn = /\[[A-Za-z0-9]+\s+"/.test(raw) || /\d+\./.test(raw);
  if (!looksLikePgn) throw new Error(`sqlitepreview_backup_business_mismatch:${label}`);
  let games;
  try {
    games = parsePgn(raw);
  } catch {
    throw new Error(`sqlitepreview_backup_business_mismatch:${label}`);
  }
  if (games.length === 0) throw new Error(`sqlitepreview_backup_business_mismatch:${label}`);
}

function assertMovesJson(raw: string): unknown[] {
  const parsed = parseJson(raw, 'moves_json');
  if (!Array.isArray(parsed)) businessMismatch();
  for (const move of parsed) {
    if (typeof move === 'string') continue;
    if (!isRecord(move) || typeof move.san !== 'string') businessMismatch();
    if (move.variations != null && !Array.isArray(move.variations)) businessMismatch();
  }
  return parsed;
}

function assertKnownDocument(key: string, value: string): void {
  if (key === PREFERENCES_KEY) {
    const parsed = parseJson(value, key);
    if (!mergePreferencesDocument(parsed)) businessMismatch();
    return;
  }
  if (key === MASTERY_KEY) {
    const parsed = parseJson(value, key);
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.lines)) businessMismatch();
    for (const rec of Object.values(parsed.lines)) {
      if (!isRecord(rec) || !Array.isArray(rec.recent)) businessMismatch();
      if (
        typeof rec.totalAttempts !== 'number' ||
        typeof rec.totalSuccesses !== 'number' ||
        typeof rec.lastRevisionAt !== 'string'
      ) {
        businessMismatch();
      }
    }
    return;
  }
  if (key === OPENING_STATS_META_KEY) {
    const parsed = parseJson(value, key);
    if (
      !isRecord(parsed) ||
      parsed.schemaVersion !== OPENING_STATS_SCHEMA_VERSION ||
      !Array.isArray(parsed.batchMonths) ||
      !Array.isArray(parsed.tombstones) ||
      typeof parsed.updatedAt !== 'string'
    ) {
      businessMismatch();
    }
    return;
  }
  if (isOpeningStatsBatchKey(key)) {
    const parsed = parseJson(value, key);
    if (
      !isRecord(parsed) ||
      parsed.schemaVersion !== OPENING_STATS_SCHEMA_VERSION ||
      typeof parsed.month !== 'string' ||
      !Array.isArray(parsed.events) ||
      !Array.isArray(parsed.sessions) ||
      typeof parsed.updatedAt !== 'string'
    ) {
      businessMismatch();
    }
    for (const event of parsed.events) {
      if (!isRecord(event)) businessMismatch();
      const stamped =
        (typeof event.atIso === 'string' && event.atIso) || (typeof event.at === 'string' && event.at);
      if (!stamped) businessMismatch();
    }
    return;
  }
  if (key === ACTIVITY_SESSIONS_KEY) {
    const parsed = parseJson(value, key);
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.sessions)) businessMismatch();
    return;
  }
  const trimmed = value.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) parseJson(value, key);
}

/**
 * Integrity, identity, and business checks used before a generation is published
 * and again before a quarantined restore becomes active.
 * Unknown optional document keys are kept. Known documents, PGN, moves,
 * variations, and annotations must be readable.
 */
export async function validateGuestSnapshot(
  db: OpeningsSqlDatabase,
  expectedSpaceId: string,
  expectedGeneration: string,
): Promise<GuestSnapshotIdentity> {
  await db.exec('PRAGMA foreign_keys = ON');
  const integrity = await db.getAll<Record<string, string>>('PRAGMA integrity_check');
  const integrityValue = integrity[0] ? Object.values(integrity[0])[0] : null;
  if (integrityValue !== 'ok') throw new Error('sqlitepreview_backup_integrity');
  const foreignKeys = await db.getAll<Record<string, string>>('PRAGMA foreign_key_check');
  if (foreignKeys.length > 0) throw new Error('sqlitepreview_backup_foreign_keys');

  const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  const names = new Set(tables.map((row) => row.name));
  for (const table of REQUIRED_TABLES) {
    if (!names.has(table)) throw new Error('sqlitepreview_backup_empty');
  }

  const spaceId = await metaValue(db, SQLITE_PREVIEW_META.spaceId);
  const generation = await metaValue(db, SQLITE_PREVIEW_META.generation);
  const owner = await metaValue(db, SQLITE_PREVIEW_META.owner);
  const origin = await metaValue(db, SQLITE_PREVIEW_META.origin);
  const schema = await metaValue(db, SQLITE_PREVIEW_META.schema);
  if (
    !spaceId ||
    spaceId !== expectedSpaceId ||
    generation !== expectedGeneration ||
    generation !== SQLITE_PREVIEW_GENERATION ||
    owner !== SQLITE_PREVIEW_OWNER ||
    origin !== SQLITE_PREVIEW_ORIGIN ||
    schema !== SQLITE_PREVIEW_SCHEMA
  ) {
    throw new Error('sqlitepreview_backup_identity_mismatch');
  }

  const games = await db.getAll<{
    workspace_id: string;
    generation: number;
    id: string;
    folder_id: string | null;
    headers_json: string;
    moves_json: string;
    has_variations: number;
  }>('SELECT workspace_id, generation, id, folder_id, headers_json, moves_json, has_variations FROM games');
  for (const game of games) {
    if (game.workspace_id !== spaceId || String(game.generation) !== generation) {
      throw new Error('sqlitepreview_backup_business_mismatch');
    }
    const headers = parseJson(game.headers_json, 'headers_json');
    if (!isRecord(headers)) businessMismatch();
    const moves = assertMovesJson(game.moves_json);
    const source = await db.getFirst<{ raw_pgn: string; provenance_json: string | null }>(
      'SELECT raw_pgn, provenance_json FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?',
      [game.workspace_id, game.generation, game.id],
    );
    if (!source?.raw_pgn) throw new Error('sqlitepreview_backup_business_mismatch');
    assertPgnText(source.raw_pgn, 'raw_pgn');
    if (source.provenance_json) parseJson(source.provenance_json, 'provenance_json');
    if (game.has_variations === 1) {
      const pgnHasVariation = source.raw_pgn.includes('(');
      const movesHaveVariation = moves.some(
        (move) => isRecord(move) && Array.isArray(move.variations) && move.variations.length > 0,
      );
      if (!pgnHasVariation && !movesHaveVariation) businessMismatch();
    }
    if (game.folder_id) {
      const folder = await db.getFirst<{ id: string }>(
        'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
        [game.workspace_id, game.generation, game.folder_id],
      );
      if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
    }
  }

  if (names.has('game_annotations')) {
    const annotations = await db.getAll<{
      workspace_id: string;
      generation: number;
      game_id: string;
      kind: string;
      payload_json: string;
    }>('SELECT workspace_id, generation, game_id, kind, payload_json FROM game_annotations');
    for (const annotation of annotations) {
      if (!annotation.kind) businessMismatch();
      parseJson(annotation.payload_json, 'payload_json');
      const game = await db.getFirst<{ id: string }>(
        'SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
        [annotation.workspace_id, annotation.generation, annotation.game_id],
      );
      if (!game) businessMismatch();
    }
  }

  const files = await db.getAll<{ id: string; folder_id: string; pgn_text: string; summary_json: string }>(
    'SELECT id, folder_id, pgn_text, summary_json FROM files',
  );
  for (const file of files) {
    const folder = await db.getFirst<{ id: string }>('SELECT id FROM folders WHERE id = ?', [file.folder_id]);
    if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
    parseJson(file.summary_json, 'summary_json');
    assertPgnText(file.pgn_text, 'pgn_text');
  }

  const openingFolders = await db.getAll<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM folders',
  );
  const openingIds = new Set(openingFolders.map((folder) => folder.id));
  for (const folder of openingFolders) {
    if (folder.parent_id && !openingIds.has(folder.parent_id)) {
      throw new Error('sqlitepreview_backup_business_mismatch');
    }
  }

  const docs = await db.getAll<{ key: string; value: string }>('SELECT key, value FROM kv_docs');
  for (const doc of docs) {
    if (typeof doc.value !== 'string') businessMismatch();
    assertKnownDocument(doc.key, doc.value);
  }
  return { spaceId, generation, owner, origin };
}

export type GuestBackupInventory = {
  libraryFolderCount: number;
  folderCount: number;
  fileCount: number;
  gameCount: number;
  documentCount: number;
  preferencesIncluded: boolean;
};

export async function readGuestBackupInventory(db: OpeningsSqlDatabase): Promise<GuestBackupInventory> {
  const library = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM game_folders');
  const folders = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM folders');
  const files = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM files');
  const games = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM games');
  const docs = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM kv_docs');
  const prefs = await db.getFirst<{ value: string }>(
    "SELECT value FROM kv_docs WHERE key = 'anychess.preferences.user.v1'",
  );
  return {
    libraryFolderCount: Number(library?.n ?? 0),
    folderCount: Number(folders?.n ?? 0),
    fileCount: Number(files?.n ?? 0),
    gameCount: Number(games?.n ?? 0),
    documentCount: Number(docs?.n ?? 0),
    preferencesIncluded: Boolean(prefs?.value),
  };
}
