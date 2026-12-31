/**
 * Field merges that are demonstrably safe. Compatibility is never inferred
 * from device clocks. A missing common ancestor refuses the merge.
 */
import {
  decodeLibraryPayload,
  encodeLibraryPayload,
  type AnnotationPayload,
  type FolderPayload,
  type GamePayload,
  type JsonObject,
} from './payload.ts';

export type MergeResult =
  | { ok: true; payload: string; deleted: boolean }
  | { ok: false; reason: 'ancestor_missing' | 'incompatible' | 'deleted' | 'unsupported' };

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pick<T>(base: T, local: T, remote: T): T | 'conflict' {
  if (same(local, remote)) return local;
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  return 'conflict';
}

function mergeHeaders(base: JsonObject, local: JsonObject, remote: JsonObject): JsonObject | 'conflict' {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  const out: JsonObject = {};
  for (const key of [...keys].sort()) {
    const chosen = pick(base[key], local[key], remote[key]);
    if (chosen === 'conflict') return 'conflict';
    if (chosen !== undefined) out[key] = chosen as JsonObject[string];
  }
  return out;
}

export function mergeFolderPayloads(baseText: string, localText: string, remoteText: string, id: string): MergeResult {
  const base = decodeLibraryPayload('folder', id, baseText) as FolderPayload;
  const local = decodeLibraryPayload('folder', id, localText) as FolderPayload;
  const remote = decodeLibraryPayload('folder', id, remoteText) as FolderPayload;
  const name = pick(base.name, local.name, remote.name);
  const parentId = pick(base.parentId, local.parentId, remote.parentId);
  const sortIndex = pick(base.sortIndex, local.sortIndex, remote.sortIndex);
  if (name === 'conflict' || parentId === 'conflict' || sortIndex === 'conflict') return { ok: false, reason: 'incompatible' };
  return {
    ok: true,
    deleted: false,
    payload: encodeLibraryPayload({
      ...local,
      name,
      parentId,
      sortIndex,
      updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    }),
  };
}

export function mergeGamePayloads(baseText: string, localText: string, remoteText: string, id: string): MergeResult {
  const base = decodeLibraryPayload('game', id, baseText) as GamePayload;
  const local = decodeLibraryPayload('game', id, localText) as GamePayload;
  const remote = decodeLibraryPayload('game', id, remoteText) as GamePayload;
  if (!same(local.moves, remote.moves) && !same(local.moves, base.moves) && !same(remote.moves, base.moves)) {
    return { ok: false, reason: 'incompatible' };
  }
  if (!same(local.initialFen, remote.initialFen) && !same(local.initialFen, base.initialFen) && !same(remote.initialFen, base.initialFen)) {
    return { ok: false, reason: 'incompatible' };
  }
  const displayName = pick(base.displayName, local.displayName, remote.displayName);
  const folderId = pick(base.folderId, local.folderId, remote.folderId);
  const headers = mergeHeaders(base.headers, local.headers, remote.headers);
  if (displayName === 'conflict' || folderId === 'conflict' || headers === 'conflict') return { ok: false, reason: 'incompatible' };
  const moves = same(local.moves, base.moves) ? remote.moves : local.moves;
  const initialFen = same(local.initialFen, base.initialFen) ? remote.initialFen : local.initialFen;
  const source = same(local.source, base.source) ? remote.source : same(remote.source, base.source) ? local.source : same(local.source, remote.source) ? local.source : null;
  if (source === null && local.source && remote.source && !same(local.source, remote.source) && !same(local.source, base.source) && !same(remote.source, base.source)) {
    return { ok: false, reason: 'incompatible' };
  }
  const chosen = same(moves, local.moves) && same(initialFen, local.initialFen) ? local : remote;
  return {
    ok: true,
    deleted: false,
    payload: encodeLibraryPayload({
      ...chosen,
      displayName,
      folderId,
      headers,
      moves,
      initialFen,
      source: source ?? chosen.source,
    }),
  };
}

export function mergeAnnotationPayloads(baseText: string, localText: string, remoteText: string, id: string): MergeResult {
  const local = decodeLibraryPayload('annotation', id, localText) as AnnotationPayload;
  const remote = decodeLibraryPayload('annotation', id, remoteText) as AnnotationPayload;
  if (local.target !== remote.target) return { ok: false, reason: 'incompatible' };
  if (local.comment === remote.comment && local.clock === remote.clock) {
    return { ok: true, deleted: false, payload: localText };
  }
  if (!baseText) return { ok: false, reason: 'ancestor_missing' };
  const base = decodeLibraryPayload('annotation', id, baseText) as AnnotationPayload;
  const comment = pick(base.comment, local.comment, remote.comment);
  const clock = pick(base.clock, local.clock, remote.clock);
  if (comment === 'conflict' || clock === 'conflict') return { ok: false, reason: 'incompatible' };
  return { ok: true, deleted: false, payload: encodeLibraryPayload({ ...local, comment, clock }) };
}

export function tryMerge(kind: string, id: string, baseText: string | null, localText: string, remoteText: string, localDeleted: boolean, remoteDeleted: boolean): MergeResult {
  if (localDeleted || remoteDeleted) return { ok: false, reason: 'deleted' };
  if (!baseText) return { ok: false, reason: 'ancestor_missing' };
  try {
    if (kind === 'folder') return mergeFolderPayloads(baseText, localText, remoteText, id);
    if (kind === 'game') return mergeGamePayloads(baseText, localText, remoteText, id);
    if (kind === 'annotation') return mergeAnnotationPayloads(baseText, localText, remoteText, id);
    return { ok: false, reason: 'unsupported' };
  } catch {
    return { ok: false, reason: 'incompatible' };
  }
}
