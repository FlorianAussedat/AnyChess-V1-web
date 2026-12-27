import { Chess } from 'chess.js';
import { importPgnGames } from '../gameLibrary/importPgnGames.ts';
import { parsePgn } from '../repertoire/pgnParser.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { mergePreferencesDocument } from '../preferences/PreferencesStore.ts';
import { buildRepertoire } from '../repertoire/repertoireTree.ts';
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
import { sha256Bytes } from './backupDigest.ts';
import { assertSyncFoundationScope } from './sync/migrate.ts';
import { MOVE_COMMENT_KIND_PREFIX } from './sync/annotations.ts';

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

const STANDARD_START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function startingFen(initialFen: string): string {
  return !initialFen || initialFen === 'start' ? STANDARD_START_FEN : initialFen;
}

function moveSans(moves: unknown[]): string[] {
  return moves.map((move) => {
    if (typeof move === 'string') return move;
    if (isRecord(move) && typeof move.san === 'string') return move.san;
    businessMismatch();
  });
}

function normalizedFen(fen: string): string {
  try {
    return new Chess(startingFen(fen)).fen();
  } catch {
    businessMismatch();
  }
}

function pgnStartFen(headers: Record<string, string>): string {
  const setup = headers.SetUp === '1';
  const fenHeader = headers.FEN;
  if (setup && fenHeader) return fenHeader;
  return fenHeader ?? STANDARD_START_FEN;
}

/**
 * saveReaderGameToLibrary stores a legal FEN with an empty history.
 * importPgnGames rejects that zero-move PGN, so the empty case is checked here.
 */
function assertEmptyFenPosition(rawPgn: string, moves: unknown[], initialFen: string): void {
  if (moveSans(moves).length !== 0) {
    throw new Error('sqlitepreview_backup_business_mismatch:raw_pgn');
  }
  let games;
  try {
    games = parsePgn(rawPgn);
  } catch {
    throw new Error('sqlitepreview_backup_business_mismatch:raw_pgn');
  }
  if (games.length !== 1 || games[0]!.root) {
    throw new Error('sqlitepreview_backup_business_mismatch:raw_pgn');
  }
  const stored = normalizedFen(initialFen);
  let fromPgn: string;
  try {
    fromPgn = new Chess(pgnStartFen(games[0]!.headers)).fen();
  } catch {
    throw new Error('sqlitepreview_backup_business_mismatch:raw_pgn');
  }
  if (stored !== fromPgn) throw new Error('sqlitepreview_backup_business_mismatch:pgn_history');
}

/** Historical game import rejects illegal SAN. Stored history must match that main line. */
function assertGameHistory(rawPgn: string, moves: unknown[], initialFen: string): void {
  const imported = importPgnGames(rawPgn);
  if (imported.imported.length !== 1 || imported.skippedInvalid > 0 || imported.errors.length > 0) {
    assertEmptyFenPosition(rawPgn, moves, initialFen);
    return;
  }
  const expected = imported.imported[0]!.moves.map((move) => move.san);
  const sans = moveSans(moves);
  if (sans.length !== expected.length) throw new Error('sqlitepreview_backup_business_mismatch:pgn_history');
  let chess: Chess;
  try {
    chess = new Chess(startingFen(initialFen));
  } catch {
    businessMismatch();
  }
  for (let index = 0; index < sans.length; index += 1) {
    let played;
    try {
      played = chess.move(sans[index]!);
    } catch {
      throw new Error('sqlitepreview_backup_business_mismatch:illegal_san');
    }
    if (!played) throw new Error('sqlitepreview_backup_business_mismatch:illegal_san');
    if (played.san !== expected[index]) throw new Error('sqlitepreview_backup_business_mismatch:pgn_history');
    const stored = moves[index];
    if (isRecord(stored) && typeof stored.fenAfter === 'string' && stored.fenAfter !== chess.fen()) {
      throw new Error('sqlitepreview_backup_business_mismatch:pgn_history');
    }
  }
}

/**
 * Histories already accepted in this process, by the SHA-256 of their exact
 * inputs. A backup or restore validates the same games several times.
 */
const acceptedHistories = new Set<string>();
const ACCEPTED_HISTORIES_MAX = 50_000;

async function checkGameHistory(rawPgn: string, moves: unknown[], movesJson: string, initialFen: string) {
  const key = await sha256Bytes(new TextEncoder().encode(JSON.stringify([rawPgn, movesJson, initialFen])));
  if (acceptedHistories.has(key)) return;
  assertGameHistory(rawPgn, moves, initialFen);
  if (acceptedHistories.size >= ACCEPTED_HISTORIES_MAX) acceptedHistories.clear();
  acceptedHistories.add(key);
}

/** Opening files are validated by the historical repertoire engine, including variations. */
function assertOpeningPgn(raw: string): void {
  const repertoire = buildRepertoire(raw);
  if (repertoire.errors.length > 0 || repertoire.headers.length === 0) {
    throw new Error('sqlitepreview_backup_business_mismatch:pgn_text');
  }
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

function assertMasteryCounters(rec: Record<string, unknown>): void {
  if (!Array.isArray(rec.recent) || rec.recent.some((item) => item !== 'success' && item !== 'failure')) {
    businessMismatch();
  }
  if (
    typeof rec.totalAttempts !== 'number' ||
    typeof rec.totalSuccesses !== 'number' ||
    !Number.isFinite(rec.totalAttempts) ||
    !Number.isFinite(rec.totalSuccesses) ||
    rec.totalAttempts < 0 ||
    rec.totalSuccesses < 0 ||
    rec.totalSuccesses > rec.totalAttempts ||
    typeof rec.lastRevisionAt !== 'string'
  ) {
    businessMismatch();
  }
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
      if (!isRecord(rec)) businessMismatch();
      assertMasteryCounters(rec);
    }
    if (parsed.retired != null) {
      if (!isRecord(parsed.retired)) businessMismatch();
      for (const rec of Object.values(parsed.retired)) {
        if (!isRecord(rec)) businessMismatch();
        assertMasteryCounters(rec);
      }
    }
    return;
  }
  if (key === 'sqlitepreview.opening-mastery.v1') {
    const parsed = parseJson(value, key);
    if (!isRecord(parsed) || !isRecord(parsed.histories)) businessMismatch();
    for (const history of Object.values(parsed.histories)) {
      if (!Array.isArray(history) || history.some((item) => item !== 'success' && item !== 'failure')) {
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
/** Reads a table in pages so that validating a large library stays bounded in memory. */
async function* pages<T extends object>(db: OpeningsSqlDatabase, table: string, columns: string, size = 100): AsyncGenerator<T> {
  let after: number | null = null;
  for (;;) {
    const rows: Array<T & { validation_rowid: number }> = await db.getAll(
      `SELECT rowid AS validation_rowid, ${columns} FROM ${table}${after === null ? '' : ' WHERE rowid > ?'} ORDER BY rowid LIMIT ?`,
      after === null ? [size] : [after, size]);
    for (const row of rows) yield row as T;
    if (rows.length < size) return;
    after = rows[rows.length - 1]!.validation_rowid;
  }
}

export async function validateGuestSnapshot(
  db: OpeningsSqlDatabase,
  expectedSpaceId: string,
  expectedGeneration: string,
  expectedOwner: string,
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
    owner !== expectedOwner ||
    origin !== SQLITE_PREVIEW_ORIGIN ||
    (schema !== SQLITE_PREVIEW_SCHEMA && schema !== '1')
  ) {
    throw new Error('sqlitepreview_backup_identity_mismatch');
  }
  if (schema === SQLITE_PREVIEW_SCHEMA) {
    const columns = await db.getAll<{ name: string }>('PRAGMA table_info(game_annotations)');
    if (!columns.some((column) => column.name === 'revision')) {
      throw new Error('sqlitepreview_schema_column_missing');
    }
    await assertSyncFoundationScope(db, owner);
  }
  const comments = new Map<string, Map<number, string>>();

  const games = pages<{
    workspace_id: string;
    generation: number;
    id: string;
    folder_id: string | null;
    headers_json: string;
    initial_fen: string;
    moves_json: string;
    has_variations: number;
  }>(db, 'games', 'workspace_id, generation, id, folder_id, headers_json, initial_fen, moves_json, has_variations');
  for await (const game of games) {
    if (game.workspace_id !== spaceId || String(game.generation) !== generation) {
      throw new Error('sqlitepreview_backup_business_mismatch');
    }
    const headers = parseJson(game.headers_json, 'headers_json');
    if (!isRecord(headers)) businessMismatch();
    const moves = assertMovesJson(game.moves_json);
    const byPly = new Map<number, string>();
    for (const move of moves) {
      if (isRecord(move) && typeof move.ply === 'number' && typeof move.comment === 'string' && move.comment.trim()) {
        byPly.set(move.ply, move.comment.trim());
      }
    }
    comments.set(game.id, byPly);
    const source = await db.getFirst<{ raw_pgn: string; provenance_json: string | null }>(
      'SELECT raw_pgn, provenance_json FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?',
      [game.workspace_id, game.generation, game.id],
    );
    if (!source?.raw_pgn) throw new Error('sqlitepreview_backup_business_mismatch');
    await checkGameHistory(source.raw_pgn, moves, game.moves_json, game.initial_fen);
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
    const annotations = pages<{
      workspace_id: string;
      generation: number;
      game_id: string;
      kind: string;
      payload_json: string;
    }>(db, 'game_annotations', 'workspace_id, generation, game_id, kind, payload_json');
    for await (const annotation of annotations) {
      if (!annotation.kind) businessMismatch();
      const payload = parseJson(annotation.payload_json, 'payload_json');
      if (annotation.kind.startsWith(MOVE_COMMENT_KIND_PREFIX)) {
        const ply = Number(annotation.kind.slice(MOVE_COMMENT_KIND_PREFIX.length));
        const stored = comments.get(annotation.game_id)?.get(ply);
        if (!isRecord(payload) || payload.ply !== ply || !stored || payload.comment !== stored) {
          throw new Error('sqlitepreview_backup_business_mismatch:annotation_projection');
        }
      }
      const game = await db.getFirst<{ id: string }>(
        'SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
        [annotation.workspace_id, annotation.generation, annotation.game_id],
      );
      if (!game) businessMismatch();
    }
  }

  const files = pages<{ id: string; folder_id: string; pgn_text: string; summary_json: string }>(db, 'files', 'id, folder_id, pgn_text, summary_json');
  for await (const file of files) {
    const folder = await db.getFirst<{ id: string }>('SELECT id FROM folders WHERE id = ?', [file.folder_id]);
    if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
    parseJson(file.summary_json, 'summary_json');
    assertOpeningPgn(file.pgn_text);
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
