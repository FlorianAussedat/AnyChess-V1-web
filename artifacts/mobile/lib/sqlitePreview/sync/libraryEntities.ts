/**
 * Reads and writes library rows as canonical sync entities.
 * Callers own the transaction. Nothing here records an outbox operation.
 */
import { extractClkFromComment } from '../../gameLibrary/clk.ts';
import { stripMainLineComments, writeMainLineComments } from '../../gameLibrary/mainLineComments.ts';
import type { ImportedGameMove } from '../../gameLibrary/types.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_GENERATION, SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { annotationFingerprint, MOVE_COMMENT_KIND_PREFIX, projectMoveComments } from './annotations.ts';
import { syncPayloadDigest } from './outbox.ts';
import {
  annotationId,
  annotationPly,
  annotationTargetText,
  annotatable,
  moveSan,
  decodeMove,
  encodeLibraryPayload,
  encodeMove,
  isAnnotationComment,
  parseAnnotationId,
  PayloadError,
  sortExtraAnnotations,
  type AnnotationPayload,
  type FolderPayload,
  type GamePayload,
  type JsonObject,
  type LibraryKind,
} from './payload.ts';

export const LIBRARY_GENERATION = Number(SQLITE_PREVIEW_GENERATION);
const G = LIBRARY_GENERATION;

export async function librarySpaceId(db: OpeningsSqlDatabase): Promise<string> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.spaceId]);
  if (!row?.value) throw new SqlitePreviewError('sqlitepreview_identity_incoherent');
  return row.value;
}

type FolderRow = {
  id: string; name: string; parent_id: string | null; system_key: string | null; sort_index: number | null;
  created_at: number; updated_at: number; revision: number;
};

export type GameRow = {
  id: string; folder_id: string | null; display_name: string | null; moves_fingerprint: string; content_fingerprint: string;
  headers_json: string; initial_fen: string; moves_json: string; has_variations: number; result: string | null;
  white: string | null; black: string | null; game_date: string | null; imported_at: number; revision: number;
  source_file_name: string | null; platform: string | null; external_id: string | null; unknown_fields_json: string | null;
  analysis_meta_json: string | null; raw_pgn: string | null; provenance_json: string | null; has_source: number;
};

const GAME_COLUMNS = `g.id, g.folder_id, g.display_name, g.moves_fingerprint, g.content_fingerprint, g.headers_json,
  g.initial_fen, g.moves_json, g.has_variations, g.result, g.white, g.black, g.game_date, g.imported_at, g.revision,
  g.source_file_name, g.platform, g.external_id, g.unknown_fields_json, g.analysis_meta_json,
  s.raw_pgn, s.provenance_json, CASE WHEN s.game_id IS NULL THEN 0 ELSE 1 END AS has_source`;
const GAME_FROM = `FROM games g LEFT JOIN game_sources s
  ON s.workspace_id = g.workspace_id AND s.generation = g.generation AND s.game_id = g.id`;

type StoredMove = JsonObject | string;
type ExtraRow = { game_id: string; kind: string; payload_json: string; updated_at: number };

export function folderPayloadOf(row: FolderRow): FolderPayload {
  return {
    v: 2, id: row.id, name: row.name, parentId: row.parent_id, systemKey: row.system_key,
    sortIndex: row.sort_index === null ? null : Number(row.sort_index),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

export function storedMoves(raw: string): StoredMove[] {
  return JSON.parse(raw) as StoredMove[];
}

export function commentsOf(moves: readonly StoredMove[]): Map<number, string> {
  const out = new Map<number, string>();
  moves.forEach((move, index) => {
    const ply = annotationPly(move);
    if (ply === index + 1 && isAnnotationComment((move as JsonObject).comment)) out.set(ply, (move as JsonObject).comment as string);
  });
  return out;
}

export function sansOf(moves: readonly StoredMove[]): string[] {
  return moves.map((m) => (typeof m === 'string' ? m : (m.san as string)));
}

export function annotationTarget(initialFen: string, sans: readonly string[], ply: number): Promise<string> {
  return syncPayloadDigest(annotationTargetText(initialFen, sans, ply));
}

export function payloadTarget(game: GamePayload, ply: number): Promise<string> | null {
  return annotatable(game.moves, ply) ? annotationTarget(game.initialFen, game.moves.slice(0, ply).map(moveSan), ply) : null;
}

export function storedTarget(initialFen: string, moves: readonly StoredMove[], ply: number): Promise<string> | null {
  return annotationPly(moves[ply - 1]) === ply ? annotationTarget(initialFen, sansOf(moves.slice(0, ply)), ply) : null;
}

function clockOf(move: StoredMove | undefined): string | null {
  return move && typeof move !== 'string' && typeof move.clock === 'string' ? move.clock : null;
}

export async function annotationOf(gameId: string, initialFen: string, moves: readonly StoredMove[], ply: number): Promise<AnnotationPayload | null> {
  const move = moves[ply - 1];
  if (annotationPly(move) !== ply) return null;
  const comment = (move as JsonObject).comment;
  if (!isAnnotationComment(comment)) return null;
  return annotationPayloadOf(gameId, ply, comment, await annotationTarget(initialFen, sansOf(moves.slice(0, ply)), ply), clockOf(move));
}

/** PGN source without main-line comments when those comments are carried by annotations. */
function sourceBase(raw: string, moves: readonly StoredMove[]): string {
  if (!moves.length || moves.some((m, i) => annotationPly(m) !== i + 1)) return raw;
  return stripMainLineComments(raw) ?? raw;
}

export function gamePayloadOf(row: GameRow, extras: readonly ExtraRow[]): GamePayload {
  const moves = storedMoves(row.moves_json);
  return {
    v: 2,
    id: row.id,
    folderId: row.folder_id,
    displayName: row.display_name,
    fingerprint: row.content_fingerprint,
    movesFingerprint: row.moves_fingerprint,
    headers: JSON.parse(row.headers_json) as JsonObject,
    initialFen: row.initial_fen,
    moves: moves.map(encodeMove),
    hasVariations: Number(row.has_variations) === 1,
    result: row.result,
    white: row.white,
    black: row.black,
    gameDate: row.game_date,
    importedAt: Number(row.imported_at),
    sourceFileName: row.source_file_name,
    platform: row.platform,
    externalId: row.external_id,
    unknownFields: row.unknown_fields_json,
    analysisMeta: row.analysis_meta_json,
    source: Number(row.has_source) ? { pgn: sourceBase(row.raw_pgn ?? '', moves), provenance: row.provenance_json } : null,
    extraAnnotations: sortExtraAnnotations(extras.map((e) => ({ kind: e.kind, payload: e.payload_json, updatedAt: Number(e.updated_at) }))),
  };
}

export function annotationPayloadOf(gameId: string, ply: number, comment: string, target: string, clock: string | null): AnnotationPayload {
  return { v: 2, gameId, ply, target, comment, clock };
}

export function readFolderRow(db: OpeningsSqlDatabase, space: string, id: string) {
  return db.getFirst<FolderRow>(
    'SELECT id, name, parent_id, system_key, sort_index, created_at, updated_at, revision FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [space, G, id],
  );
}

export function readGameRow(db: OpeningsSqlDatabase, space: string, id: string) {
  return db.getFirst<GameRow>(`SELECT ${GAME_COLUMNS} ${GAME_FROM} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`, [space, G, id]);
}

async function extrasOf(db: OpeningsSqlDatabase, space: string, id: string) {
  return db.getAll<ExtraRow>(
    `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
     WHERE workspace_id = ? AND generation = ? AND game_id = ? AND substr(kind, 1, ?) != ?`,
    [space, G, id, MOVE_COMMENT_KIND_PREFIX.length, MOVE_COMMENT_KIND_PREFIX],
  );
}

export async function gameEntityPayload(db: OpeningsSqlDatabase, space: string, row: GameRow): Promise<string> {
  return encodeLibraryPayload(gamePayloadOf(row, await extrasOf(db, space, row.id)));
}

/**
 * A local write is never refused because its content cannot be encoded.
 * The marker is not a valid payload, so the sync cycle isolates it.
 */
export async function encodablePayload(id: string, build: () => string | Promise<string>): Promise<string> {
  try {
    return await build();
  } catch (error) {
    if (error instanceof PayloadError || error instanceof SyntaxError) return JSON.stringify({ unencodable: id });
    throw error;
  }
}

export async function readLibraryEntity(db: OpeningsSqlDatabase, space: string, kind: LibraryKind, id: string): Promise<string | null> {
  if (kind === 'folder') {
    if (id === UNFILED_GAME_FOLDER_ID) return null;
    const row = await readFolderRow(db, space, id);
    return row ? encodablePayload(id, () => encodeLibraryPayload(folderPayloadOf(row))) : null;
  }
  if (kind === 'game') {
    const row = await readGameRow(db, space, id);
    return row ? encodablePayload(id, () => gameEntityPayload(db, space, row)) : null;
  }
  const parsed = parseAnnotationId(id);
  if (!parsed) return null;
  const row = await db.getFirst<{ moves_json: string; initial_fen: string }>('SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, parsed.gameId]);
  if (!row) return null;
  const moves = storedMoves(row.moves_json);
  if (!commentsOf(moves).has(parsed.ply)) return null;
  return encodablePayload(id, async () => encodeLibraryPayload((await annotationOf(parsed.gameId, row.initial_fen, moves, parsed.ply))!));
}

export type LibraryEntity = { entityKind: LibraryKind; entityId: string; payload: string };

export async function listLibraryEntities(db: OpeningsSqlDatabase, space: string): Promise<LibraryEntity[]> {
  const out: LibraryEntity[] = [];
  for await (const batch of libraryEntityBatches(db, space)) out.push(...batch);
  return out;
}

/** Yields library entities in bounded batches read page by page from SQLite. */
export async function* libraryEntityBatches(db: OpeningsSqlDatabase, space: string, size = 100): AsyncGenerator<LibraryEntity[]> {
  const folders = await db.getAll<FolderRow>(
    'SELECT id, name, parent_id, system_key, sort_index, created_at, updated_at, revision FROM game_folders WHERE workspace_id = ? AND generation = ? AND id != ? ORDER BY id',
    [space, G, UNFILED_GAME_FOLDER_ID],
  );
  for (let i = 0; i < folders.length; i += size) {
    const batch: LibraryEntity[] = [];
    for (const f of folders.slice(i, i + size)) batch.push({ entityKind: 'folder', entityId: f.id, payload: await encodablePayload(f.id, () => encodeLibraryPayload(folderPayloadOf(f))) });
    yield batch;
  }
  let after: string | null = null;
  for (;;) {
    const games: GameRow[] = await db.getAll<GameRow>(
      `SELECT ${GAME_COLUMNS} ${GAME_FROM} WHERE g.workspace_id = ? AND g.generation = ? AND (? IS NULL OR g.id > ?) ORDER BY g.id LIMIT ?`,
      [space, G, after, after, size],
    );
    if (!games.length) return;
    after = games[games.length - 1]!.id;
    const extras = new Map<string, ExtraRow[]>();
    for (const e of await db.getAll<ExtraRow>(
      `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
       WHERE workspace_id = ? AND generation = ? AND game_id >= ? AND game_id <= ? AND substr(kind, 1, ?) != ?`,
      [space, G, games[0]!.id, after, MOVE_COMMENT_KIND_PREFIX.length, MOVE_COMMENT_KIND_PREFIX],
    )) {
      const list = extras.get(e.game_id) ?? [];
      list.push(e);
      extras.set(e.game_id, list);
    }
    const batch: LibraryEntity[] = [];
    for (const g of games) {
      batch.push({ entityKind: 'game', entityId: g.id, payload: await encodablePayload(g.id, () => encodeLibraryPayload(gamePayloadOf(g, extras.get(g.id) ?? []))) });
      const moves = storedMoves(g.moves_json);
      for (const ply of commentsOf(moves).keys()) {
        const id = annotationId(g.id, ply);
        batch.push({ entityKind: 'annotation', entityId: id, payload: await encodablePayload(id, async () => encodeLibraryPayload((await annotationOf(g.id, g.initial_fen, moves, ply))!)) });
      }
    }
    yield batch;
    if (games.length < size) return;
  }
}

/** Identities of every library entity, without building payloads. */
export async function* libraryEntityIds(db: OpeningsSqlDatabase, space: string, size = 200): AsyncGenerator<Array<{ entityKind: LibraryKind; entityId: string }>> {
  const folders = await db.getAll<{ id: string }>('SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id != ? ORDER BY id', [space, G, UNFILED_GAME_FOLDER_ID]);
  yield folders.map((f) => ({ entityKind: 'folder' as const, entityId: f.id }));
  let after: string | null = null;
  for (;;) {
    const games: Array<{ id: string; moves_json: string }> = await db.getAll<{ id: string; moves_json: string }>(
      'SELECT id, moves_json FROM games WHERE workspace_id = ? AND generation = ? AND (? IS NULL OR id > ?) ORDER BY id LIMIT ?',
      [space, G, after, after, size],
    );
    if (!games.length) return;
    after = games[games.length - 1]!.id;
    const out: Array<{ entityKind: LibraryKind; entityId: string }> = [];
    for (const g of games) {
      out.push({ entityKind: 'game', entityId: g.id });
      for (const ply of commentsOf(storedMoves(g.moves_json)).keys()) out.push({ entityKind: 'annotation', entityId: annotationId(g.id, ply) });
    }
    yield out;
    if (games.length < size) return;
  }
}

export async function ensureUnfiledRow(db: OpeningsSqlDatabase, space: string) {
  const now = Date.now();
  await db.run(
    `INSERT OR IGNORE INTO game_folders (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
     VALUES (?, ?, ?, 'À classer', NULL, 'unfiled', 0, ?, ?, 1)`,
    [space, G, UNFILED_GAME_FOLDER_ID, now, now],
  );
}

export async function writeFolder(db: OpeningsSqlDatabase, space: string, f: FolderPayload) {
  if (f.parentId === UNFILED_GAME_FOLDER_ID) await ensureUnfiledRow(db, space);
  await db.run(
    `INSERT INTO game_folders (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(workspace_id, generation, id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id,
       system_key = excluded.system_key, sort_index = excluded.sort_index, created_at = excluded.created_at,
       updated_at = excluded.updated_at, revision = revision + 1`,
    [space, G, f.id, f.name, f.parentId, f.systemKey, f.sortIndex, f.createdAt, f.updatedAt],
  );
}

type Note = { comment: string; clock: string | null };

function notesOf(moves: readonly StoredMove[]): Map<number, Note> {
  return new Map([...commentsOf(moves)].map(([ply, comment]) => [ply, { comment, clock: clockOf(moves[ply - 1]) }]));
}

function withNotes(moves: StoredMove[], notes: Map<number, Note>): StoredMove[] {
  return moves.map((move, index) => {
    const ply = annotationPly(move);
    if (ply !== index + 1) return move;
    const next = { ...(move as JsonObject) };
    const note = notes.get(ply);
    if (isAnnotationComment(next.comment)) {
      delete next.comment;
      if (typeof next.clock === 'string') delete next.clock;
    }
    if (note) {
      next.comment = note.comment;
      if (note.clock !== null) next.clock = note.clock;
      else if (typeof next.clock === 'string') delete next.clock;
    }
    return next;
  });
}

/** PGN source whose main-line comments match the stored moves. */
export function coherentSource(raw: string, moves: readonly StoredMove[]): string {
  if (!moves.length || moves.some((m, i) => annotationPly(m) !== i + 1)) return raw;
  const comments = commentsOf(moves);
  const list = moves.map((_, i) => comments.get(i + 1) ?? '');
  return writeMainLineComments(raw, list) ?? raw;
}

function projectable(moves: readonly StoredMove[]): ImportedGameMove[] {
  return moves.filter((m): m is JsonObject => typeof m !== 'string' && typeof m.ply === 'number') as unknown as ImportedGameMove[];
}

export async function writeSource(db: OpeningsSqlDatabase, space: string, id: string, pgn: string, provenance: string | null) {
  await db.run(
    `INSERT INTO game_sources (workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, generation, game_id) DO UPDATE SET raw_pgn = excluded.raw_pgn, raw_pgn_sha256 = excluded.raw_pgn_sha256,
       provenance_json = excluded.provenance_json`,
    [space, G, id, pgn, await syncPayloadDigest(pgn), provenance],
  );
}

/** Projects move comments and returns the annotation fingerprint. */
export async function projectComments(db: OpeningsSqlDatabase, space: string, id: string, moves: readonly StoredMove[], now: number) {
  const projected = await projectMoveComments(db, space, G, id, projectable(moves), now);
  return { projected, fingerprint: await annotationFingerprint(projected) };
}

export async function writeGame(db: OpeningsSqlDatabase, space: string, g: GamePayload) {
  if (g.folderId === UNFILED_GAME_FOLDER_ID) await ensureUnfiledRow(db, space);
  const existing = await db.getFirst<{ moves_json: string; initial_fen: string }>('SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, g.id]);
  const incoming = g.moves.map(decodeMove);
  const kept = new Map<number, Note>();
  if (existing) {
    const before = storedMoves(existing.moves_json);
    const shared = sharedPrefix(existing.initial_fen, before, g.initialFen, incoming);
    for (const [ply, note] of notesOf(before)) {
      if (ply > shared || annotationPly(incoming[ply - 1]) !== ply) throw new SqlitePreviewError('sqlitepreview_annotation_target_mismatch');
      kept.set(ply, note);
    }
  }
  const moves = withNotes(incoming, kept);
  const now = Date.now();
  await db.run(
    `INSERT INTO games (workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
       annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black, game_date,
       imported_at, updated_at, revision, source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'none', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, generation, id) DO UPDATE SET folder_id = excluded.folder_id, display_name = excluded.display_name,
       moves_fingerprint = excluded.moves_fingerprint, content_fingerprint = excluded.content_fingerprint,
       headers_json = excluded.headers_json, initial_fen = excluded.initial_fen, moves_json = excluded.moves_json,
       has_variations = excluded.has_variations, result = excluded.result, white = excluded.white, black = excluded.black,
       game_date = excluded.game_date, imported_at = excluded.imported_at, updated_at = excluded.updated_at,
       revision = revision + 1, source_file_name = excluded.source_file_name, platform = excluded.platform,
       external_id = excluded.external_id, unknown_fields_json = excluded.unknown_fields_json,
       analysis_meta_json = excluded.analysis_meta_json`,
    [space, G, g.id, g.folderId, g.displayName, g.movesFingerprint, g.fingerprint, JSON.stringify(g.headers), g.initialFen,
      JSON.stringify(moves), g.hasVariations ? 1 : 0, g.result, g.white, g.black, g.gameDate, g.importedAt, now,
      g.sourceFileName, g.platform, g.externalId, g.unknownFields, g.analysisMeta],
  );
  if (g.source) await writeSource(db, space, g.id, coherentSource(g.source.pgn, moves), g.source.provenance);
  else await db.run('DELETE FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?', [space, G, g.id]);
  await db.run(
    'DELETE FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ? AND substr(kind, 1, ?) != ?',
    [space, G, g.id, MOVE_COMMENT_KIND_PREFIX.length, MOVE_COMMENT_KIND_PREFIX],
  );
  for (const e of g.extraAnnotations) {
    await db.run(
      'INSERT INTO game_annotations (workspace_id, generation, game_id, kind, payload_json, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [space, G, g.id, e.kind, e.payload, e.updatedAt],
    );
  }
  const { fingerprint } = await projectComments(db, space, g.id, moves, now);
  await db.run('UPDATE games SET annotation_fingerprint = ? WHERE workspace_id = ? AND generation = ? AND id = ?', [fingerprint, space, G, g.id]);
}

/** Number of leading moves two lines have in common. */
export function sharedPrefix(fenA: string, a: readonly StoredMove[], fenB: string, b: readonly StoredMove[]): number {
  if (fenA !== fenB) return 0;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n) {
    const x = a[i]!;
    const y = b[i]!;
    if ((typeof x === 'string' ? x : x.san) !== (typeof y === 'string' ? y : y.san)) break;
    i++;
  }
  return i;
}

/** Sets or clears one main-line comment in moves_json, the projection and the PGN source. */
export async function writeComment(
  db: OpeningsSqlDatabase, space: string, gameId: string, ply: number, comment: string | null,
  clock: string | null = comment === null ? null : extractClkFromComment(comment) ?? null,
) {
  const row = await readGameRow(db, space, gameId);
  if (!row) throw new SqlitePreviewError('sqlitepreview_game_missing', false);
  const current = storedMoves(row.moves_json);
  if (annotationPly(current[ply - 1]) !== ply) throw new SqlitePreviewError('sqlitepreview_move_missing', false);
  const notes = notesOf(current);
  if (comment === null) notes.delete(ply);
  else notes.set(ply, { comment, clock });
  const moves = withNotes(current, notes);
  const now = Date.now();
  const { projected, fingerprint } = await projectComments(db, space, gameId, moves, now);
  await db.run(
    `UPDATE games SET moves_json = ?, annotation_fingerprint = ?, updated_at = ?, revision = revision + 1
     WHERE workspace_id = ? AND generation = ? AND id = ?`,
    [JSON.stringify(moves), fingerprint, now, space, G, gameId],
  );
  if (Number(row.has_source)) {
    const raw = row.raw_pgn ?? '';
    const next = coherentSource(raw, moves);
    if (next !== raw) await writeSource(db, space, gameId, next, row.provenance_json);
  }
  return projected;
}

export async function removeGame(db: OpeningsSqlDatabase, space: string, id: string) {
  await db.run('DELETE FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?', [space, G, id]);
  await db.run('DELETE FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?', [space, G, id]);
  await db.run('DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, id]);
  await db.run(
    `INSERT OR REPLACE INTO game_deleted_entities (workspace_id, generation, id, entity_kind, deleted_at) VALUES (?, ?, ?, 'game', ?)`,
    [space, G, id, Date.now()],
  );
}

export async function removeFolder(db: OpeningsSqlDatabase, space: string, id: string) {
  await db.run('DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, id]);
  await db.run(
    `INSERT OR REPLACE INTO game_deleted_entities (workspace_id, generation, id, entity_kind, deleted_at) VALUES (?, ?, ?, 'folder', ?)`,
    [space, G, id, Date.now()],
  );
}

export type LibraryScan = { entities: LibraryEntity[]; next: string | null };

/**
 * One resumable step over the library: folders by id, then games by id with
 * their annotations. `after` is the `next` of the previous step.
 */
export async function scanLibraryEntities(db: OpeningsSqlDatabase, space: string, after: string | null, size: number, withPayload = true): Promise<LibraryScan> {
  const [stage, from] = after === null ? ['f', null] : (JSON.parse(after) as [string, string | null]);
  const range = (col: string) => (from === null ? '' : ` AND ${col} > ?`);
  const bound = from === null ? [] : [from];
  if (stage === 'f') {
    const folders = await db.getAll<FolderRow>(
      `SELECT id, name, parent_id, system_key, sort_index, created_at, updated_at, revision FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND id != ? ${range('id')} ORDER BY id LIMIT ?`,
      [space, G, UNFILED_GAME_FOLDER_ID, ...bound, size],
    );
    const entities: LibraryEntity[] = [];
    for (const f of folders) entities.push({ entityKind: 'folder', entityId: f.id, payload: withPayload ? await encodablePayload(f.id, () => encodeLibraryPayload(folderPayloadOf(f))) : '' });
    const next = folders.length === size ? JSON.stringify(['f', folders[folders.length - 1]!.id]) : JSON.stringify(['g', null]);
    return { entities, next };
  }
  if (!withPayload) {
    const games = await db.getAll<{ id: string; moves_json: string }>(
      `SELECT id, moves_json FROM games WHERE workspace_id = ? AND generation = ?${range('id')} ORDER BY id LIMIT ?`,
      [space, G, ...bound, size],
    );
    const entities: LibraryEntity[] = [];
    for (const g of games) {
      entities.push({ entityKind: 'game', entityId: g.id, payload: '' });
      for (const ply of commentsOf(storedMoves(g.moves_json)).keys()) entities.push({ entityKind: 'annotation', entityId: annotationId(g.id, ply), payload: '' });
    }
    return { entities, next: games.length === size ? JSON.stringify(['g', games[games.length - 1]!.id]) : null };
  }
  const games = await db.getAll<GameRow>(
    `SELECT ${GAME_COLUMNS} ${GAME_FROM} WHERE g.workspace_id = ? AND g.generation = ? ${range('g.id')} ORDER BY g.id LIMIT ?`,
    [space, G, ...bound, size],
  );
  if (!games.length) return { entities: [], next: null };
  const last = games[games.length - 1]!.id;
  const extras = new Map<string, ExtraRow[]>();
  for (const e of await db.getAll<ExtraRow>(
    `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
     WHERE workspace_id = ? AND generation = ? AND game_id >= ? AND game_id <= ? AND substr(kind, 1, ?) != ?`,
    [space, G, games[0]!.id, last, MOVE_COMMENT_KIND_PREFIX.length, MOVE_COMMENT_KIND_PREFIX],
  )) {
    const list = extras.get(e.game_id) ?? [];
    list.push(e);
    extras.set(e.game_id, list);
  }
  const entities: LibraryEntity[] = [];
  for (const g of games) {
    entities.push({ entityKind: 'game', entityId: g.id, payload: await encodablePayload(g.id, () => encodeLibraryPayload(gamePayloadOf(g, extras.get(g.id) ?? []))) });
    const moves = storedMoves(g.moves_json);
    for (const ply of commentsOf(moves).keys()) {
      const id = annotationId(g.id, ply);
      entities.push({ entityKind: 'annotation', entityId: id, payload: await encodablePayload(id, async () => encodeLibraryPayload((await annotationOf(g.id, g.initial_fen, moves, ply))!)) });
    }
  }
  return { entities, next: games.length === size ? JSON.stringify(['g', last]) : null };
}
