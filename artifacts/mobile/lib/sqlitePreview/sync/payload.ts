/**
 * Canonical business payloads for library synchronisation (payload version 2).
 *
 * Serialisation is deterministic: object keys are sorted by UTF-8 byte order,
 * no whitespace is emitted and numbers are safe integers. A receiver accepts a
 * payload only when re-serialising it gives back the same text.
 *
 * Main-line comments travel as annotation entities. The game payload carries
 * the moves without those comments and the PGN source without them, so a
 * comment edit never changes the game entity.
 */
import { UNFILED_GAME_FOLDER_ID } from '../../gameLibrary/unfiledFolder.ts';

export const LIBRARY_PAYLOAD_VERSION = 2;
export const LIBRARY_PAYLOAD_MAX_DEPTH = 32;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type LibraryKind = 'folder' | 'game' | 'annotation';

export type FolderPayload = {
  v: 2;
  id: string;
  name: string;
  parentId: string | null;
  systemKey: string | null;
  sortIndex: number | null;
  createdAt: number;
  updatedAt: number;
};

/** [san, fenAfter] or [san, fenAfter, otherFields] when ply is index + 1; otherwise the stored object. */
export type MovePayload = [string, string] | [string, string, JsonObject] | JsonObject | string;

export type GameSourcePayload = { pgn: string; provenance: string | null };

export type GamePayload = {
  v: 2;
  id: string;
  folderId: string | null;
  displayName: string | null;
  fingerprint: string;
  movesFingerprint: string;
  headers: JsonObject;
  initialFen: string;
  moves: MovePayload[];
  hasVariations: boolean;
  result: string | null;
  white: string | null;
  black: string | null;
  gameDate: string | null;
  importedAt: number;
  sourceFileName: string | null;
  platform: string | null;
  externalId: string | null;
  unknownFields: string | null;
  analysisMeta: string | null;
  source: GameSourcePayload | null;
  extraAnnotations: Array<{ kind: string; payload: string; updatedAt: number }>;
};

export type AnnotationPayload = {
  v: 2;
  gameId: string;
  ply: number;
  /** Digest of the initial position and every move up to and including the annotated one. */
  target: string;
  comment: string;
  clock: string | null;
};

export type DeletePayload = { v: 2; id: string; deleted: true };

export type LibraryPayload = FolderPayload | GamePayload | AnnotationPayload | DeletePayload;

export class PayloadError extends Error {
  readonly detail: string;
  constructor(detail: string) {
    super(`invalid_payload:${detail}`);
    this.detail = detail;
  }
}

function fail(detail: string): never {
  throw new PayloadError(detail);
}

const encoder = new TextEncoder();

function compareKeys(a: string, b: string): number {
  if (a === b) return 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const p = a.charCodeAt(i);
    const q = b.charCodeAt(i);
    if (p > 0x7f || q > 0x7f) break;
    if (p !== q) return p - q;
    if (i === len - 1) return a.length - b.length;
  }
  if (len === 0) return a.length - b.length;
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return x.length - y.length;
}

function checkText(text: string) {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0) fail('nul');
    if (c < 0xd800 || c > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (c > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) fail('surrogate');
    i++;
  }
}

export function canonicalJson(value: unknown, depth = 0): string {
  if (depth > LIBRARY_PAYLOAD_MAX_DEPTH) fail('depth');
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isSafeInteger(value)) fail('number');
      return String(value === 0 ? 0 : value);
    case 'string':
      checkText(value);
      return JSON.stringify(value);
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item, depth + 1)).join(',')}]`;
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort(compareKeys);
      return `{${keys.map((k) => `${canonicalJson(k, depth + 1)}:${canonicalJson(record[k], depth + 1)}`).join(',')}}`;
    }
    default:
      return fail('type');
  }
}

const isObject = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const optStr = (v: unknown) => v === null || isStr(v);

export function isEntityId(v: unknown): v is string {
  return isStr(v) && v.length > 0 && Array.from(v).length <= 200 && !/[\u0000-\u001f\u007f]/.test(v);
}

function exactKeys(o: JsonObject, keys: readonly string[], label: string) {
  const own = Object.keys(o);
  if (own.length !== keys.length || !keys.every((k) => Object.prototype.hasOwnProperty.call(o, k))) fail(`${label}_keys`);
}

export const FOLDER_FIELDS = ['v', 'id', 'name', 'parentId', 'systemKey', 'sortIndex', 'createdAt', 'updatedAt'] as const;
export const GAME_FIELDS = [
  'v', 'id', 'folderId', 'displayName', 'fingerprint', 'movesFingerprint', 'headers', 'initialFen', 'moves',
  'hasVariations', 'result', 'white', 'black', 'gameDate', 'importedAt', 'sourceFileName', 'platform',
  'externalId', 'unknownFields', 'analysisMeta', 'source', 'extraAnnotations',
] as const;
export const ANNOTATION_FIELDS = ['v', 'gameId', 'ply', 'target', 'comment', 'clock'] as const;
const DELETE_FIELDS = ['v', 'id', 'deleted'] as const;

export function annotationId(gameId: string, ply: number): string {
  return `${gameId}:${ply}`;
}

export function parseAnnotationId(id: string): { gameId: string; ply: number } | null {
  const cut = id.lastIndexOf(':');
  if (cut <= 0) return null;
  const tail = id.slice(cut + 1);
  if (!/^[1-9][0-9]{0,5}$/.test(tail)) return null;
  return { gameId: id.slice(0, cut), ply: Number(tail) };
}

function checkMove(move: unknown, index: number) {
  if (isStr(move)) return;
  if (Array.isArray(move)) {
    if ((move.length !== 2 && move.length !== 3) || !isStr(move[0]) || !isStr(move[1])) fail('move');
    if (move.length === 3) {
      const extra = move[2];
      if (!isObject(extra) || !Object.keys(extra).length) fail('move_extra');
      for (const k of ['ply', 'san', 'fenAfter']) if (k in extra) fail('move_extra');
      if (isAnnotationComment(extra.comment)) fail('move_comment');
    }
    return;
  }
  if (!isObject(move) || !isStr(move.san)) fail('move');
  if (isAnnotationComment(move.comment) && move.ply === index + 1 && index < 999999) fail('move_comment');
}

function checkFolder(o: JsonObject, id: string) {
  exactKeys(o, FOLDER_FIELDS, 'folder');
  if (o.id !== id || id === UNFILED_GAME_FOLDER_ID) fail('folder_id');
  if (!isStr(o.name) || !o.name) fail('folder_name');
  if (o.parentId !== null && !isEntityId(o.parentId)) fail('folder_parent');
  if (!optStr(o.systemKey) || o.systemKey === 'unfiled') fail('folder_system');
  if (o.sortIndex !== null && !isInt(o.sortIndex)) fail('folder_sort');
  if (!isInt(o.createdAt) || !isInt(o.updatedAt)) fail('folder_time');
}

function checkGame(o: JsonObject, id: string) {
  exactKeys(o, GAME_FIELDS, 'game');
  if (o.id !== id) fail('game_id');
  if (o.folderId !== null && !isEntityId(o.folderId)) fail('game_folder');
  for (const k of ['displayName', 'result', 'white', 'black', 'gameDate', 'sourceFileName', 'platform', 'externalId', 'unknownFields', 'analysisMeta']) {
    if (!optStr(o[k])) fail(`game_${k}`);
  }
  for (const k of ['fingerprint', 'movesFingerprint', 'initialFen']) if (!isStr(o[k])) fail(`game_${k}`);
  if (!isObject(o.headers)) fail('game_headers');
  if (!Array.isArray(o.moves)) fail('game_moves');
  o.moves.forEach(checkMove);
  if (typeof o.hasVariations !== 'boolean') fail('game_variations');
  if (!isInt(o.importedAt)) fail('game_imported');
  if (o.source !== null) {
    if (!isObject(o.source)) fail('game_source');
    exactKeys(o.source, ['pgn', 'provenance'], 'source');
    if (!isStr(o.source.pgn) || !optStr(o.source.provenance)) fail('game_pgn');
  }
  if (!Array.isArray(o.extraAnnotations)) fail('game_extra');
  let previous: string | null = null;
  for (const extra of o.extraAnnotations) {
    if (!isObject(extra)) fail('game_extra');
    exactKeys(extra, ['kind', 'payload', 'updatedAt'], 'extra');
    if (!isStr(extra.kind) || !extra.kind || extra.kind.startsWith('move-comment:') || !isStr(extra.payload) || !isInt(extra.updatedAt)) fail('game_extra');
    if (previous !== null && compareKeys(previous, extra.kind) >= 0) fail('game_extra_order');
    previous = extra.kind;
  }
}

function checkAnnotation(o: JsonObject, id: string) {
  exactKeys(o, ANNOTATION_FIELDS, 'annotation');
  const parsed = parseAnnotationId(id);
  if (!parsed || o.gameId !== parsed.gameId || o.ply !== parsed.ply) fail('annotation_id');
  if (!isAnnotationComment(o.comment)) fail('annotation_comment');
  if (!isStr(o.target) || !/^[0-9a-f]{64}$/.test(o.target)) fail('annotation_target');
  if (!optStr(o.clock)) fail('annotation_clock');
}

/** Parses and validates a version 2 payload. Throws PayloadError. */
export function decodeLibraryPayload(kind: string, id: string, text: string, deleted = false): LibraryPayload {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail('json');
  }
  if (!isObject(body)) fail('object');
  if (body.v !== LIBRARY_PAYLOAD_VERSION) fail('version');
  if (canonicalJson(body) !== text) fail('canonical');
  if (kind === 'annotation' && !parseAnnotationId(id)) fail('annotation_id');
  if (kind === 'folder' && id === UNFILED_GAME_FOLDER_ID) fail('folder_id');
  if (deleted) {
    exactKeys(body, DELETE_FIELDS, 'delete');
    if (body.id !== id || body.deleted !== true) fail('delete');
    return body as unknown as DeletePayload;
  }
  if (kind === 'folder') checkFolder(body, id);
  else if (kind === 'game') checkGame(body, id);
  else if (kind === 'annotation') checkAnnotation(body, id);
  else fail('kind');
  return body as unknown as LibraryPayload;
}

export function isValidLibraryPayload(kind: string, id: string, text: string, deleted = false): boolean {
  try {
    decodeLibraryPayload(kind, id, text, deleted);
    return true;
  } catch {
    return false;
  }
}

export function encodeLibraryPayload(payload: LibraryPayload): string {
  return canonicalJson(payload);
}

export function encodeDeletePayload(id: string): string {
  return canonicalJson({ v: 2, id, deleted: true });
}

/** Parent reference of an already validated version 2 payload. The system folder is implicit. */
export function libraryPayloadParent(kind: string, id: string, payload: LibraryPayload): { kind: 'folder' | 'game'; id: string } | null {
  if ('deleted' in payload) return null;
  if (kind === 'annotation') return { kind: 'game', id: (payload as AnnotationPayload).gameId };
  const parent = kind === 'game' ? (payload as GamePayload).folderId : kind === 'folder' ? (payload as FolderPayload).parentId : null;
  if (!parent || parent === UNFILED_GAME_FOLDER_ID) return null;
  return { kind: 'folder', id: parent };
}

export function isAnnotationComment(value: unknown): value is string {
  return isStr(value) && /[^ \t\n\r]/.test(value);
}

/** Ply of a stored move that can own an annotation entity. */
export function annotationPly(move: unknown): number | null {
  if (!isObject(move)) return null;
  const ply = move.ply;
  return isInt(ply) && ply >= 1 && ply <= 999999 ? ply : null;
}

export function encodeMove(move: unknown, index: number): MovePayload {
  if (typeof move === 'string') return move;
  const rest = { ...(move as JsonObject) };
  if (annotationPly(rest) === index + 1 && isAnnotationComment(rest.comment)) {
    delete rest.comment;
    if (rest.clock === undefined || isStr(rest.clock)) delete rest.clock;
  }
  if (rest.ply === index + 1 && isStr(rest.san) && isStr(rest.fenAfter)) {
    const { ply: _ply, san, fenAfter, ...extra } = rest;
    return Object.keys(extra).length ? [san as string, fenAfter as string, extra] : [san as string, fenAfter as string];
  }
  return rest;
}

export function decodeMove(move: MovePayload, index: number): JsonObject | string {
  if (typeof move === 'string') return move;
  if (Array.isArray(move)) return { ply: index + 1, san: move[0], fenAfter: move[1], ...(move[2] ?? {}) };
  return { ...move };
}

export function sortExtraAnnotations<T extends { kind: string }>(rows: T[]): T[] {
  return rows.sort((a, b) => compareKeys(a.kind, b.kind));
}

/** Text whose SHA-256 identifies the move at `ply` of a game. */
export function annotationTargetText(initialFen: string, sans: readonly string[], ply: number): string {
  return canonicalJson(['anychess-move-v1', initialFen, sans.slice(0, ply)]);
}

export function moveSan(move: MovePayload): string {
  if (typeof move === 'string') return move;
  return Array.isArray(move) ? move[0] : (move.san as string);
}

/** Whether ply `ply` of a game payload can carry an annotation. */
export function annotatable(moves: readonly MovePayload[], ply: number): boolean {
  const move = moves[ply - 1];
  if (move === undefined || typeof move === 'string') return false;
  if (Array.isArray(move)) return true;
  return move.ply === ply;
}
