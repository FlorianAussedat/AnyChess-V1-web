import type { GameLibraryFolder } from '../types.ts';
import type { StoredGameRecord } from './types.ts';
import { UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';

type Historical = {
  version: 1 | 2;
  folders: GameLibraryFolder[];
  games: StoredGameRecord[];
  deleted: string[];
  header: Record<string, unknown>;
};
export function requireProof(ok: unknown, code = 'corrupt'): asserts ok {
  if (!ok) throw new Error(code);
}
function object(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
function id(x: unknown): x is string {
  return typeof x === 'string' && !!x.trim() && !x.includes('\0');
}
function time(x: unknown) {
  return Number.isSafeInteger(x) && Number(x) >= 0;
}
function optionalString(x: unknown) {
  return x == null || typeof x === 'string';
}
function fen(x: unknown) {
  return (
    typeof x === 'string' &&
    /^([1-8prnbqkPRNBQK]+\/){7}[1-8prnbqkPRNBQK]+ [wb] (?:-|[KQkq]+) (?:-|[a-h][36]) \d+ \d+$/.test(
      x,
    ) &&
    x
      .split(' ')[0]
      .split('/')
      .every((row) => [...row].reduce((n, c) => n + (Number(c) || 1), 0) === 8)
  );
}
function game(g: StoredGameRecord, folders: Set<string>) {
  requireProof(
    id(g.fingerprint) &&
      fen(g.initialFen) &&
      object(g.headers) &&
      object(g.source) &&
      time(g.source.importedAt),
  );
  requireProof(g.folderId == null || folders.has(g.folderId));
  requireProof(typeof g.hasVariations === 'boolean' && Array.isArray(g.moves));
  for (const k of ['white', 'black', 'result', 'event', 'date', 'site'])
    requireProof(optionalString(g.headers[k as keyof typeof g.headers]));
  requireProof(
    [g.source.rawPgn, g.source.fileName, g.displayName, g.platform, g.externalId].every(
      optionalString,
    ),
  );
  requireProof(!g.hasVariations || id(g.source.rawPgn));
  requireProof(g.moves.length > 0 || id(g.source.rawPgn));
  requireProof(g.updatedAt == null || time(g.updatedAt));
  requireProof(g.revision == null || (time(g.revision) && g.revision > 0));
  requireProof(g.unknownFields == null || object(g.unknownFields));
  if (g.analysis != null)
    requireProof(
      object(g.analysis) &&
        typeof g.analysis.hasBeenAnalyzed === 'boolean' &&
        time(g.analysis.analyzedAt) &&
        id(g.analysis.profileId),
    );
  g.moves.forEach((m, i) =>
    requireProof(
      m?.ply === i + 1 &&
        id(m.san) &&
        fen(m.fenAfter) &&
        optionalString(m.comment) &&
        optionalString(m.clock) &&
        (m.nags == null || (Array.isArray(m.nags) && m.nags.every(id))),
    ),
  );
  const kinds = new Set<string>();
  requireProof(g.annotations == null || Array.isArray(g.annotations));
  for (const a of g.annotations ?? []) {
    requireProof(
      id(a?.kind) && !kinds.has(a.kind) && time(a.updatedAt) && Object.hasOwn(a, 'payload'),
    );
    kinds.add(a.kind);
  }
}

// Parent-first execution order, original array order retained by the manifest.
export function historicalLibrary(input: unknown): Historical {
  requireProof(object(input));
  const { version, games, folders, syncDeletedIds, ...extra } = input;
  requireProof((version === 1 || version === 2) && Array.isArray(games));
  requireProof(Array.isArray(folders) || (version === 1 && folders === undefined));
  requireProof(syncDeletedIds === undefined || Array.isArray(syncDeletedIds));
  const ids = new Set<string>(),
    known = new Set<string>();
  const children = new Map<string | null, GameLibraryFolder[]>();
  const original: GameLibraryFolder[] = folders ?? [];
  for (const f of original) {
    requireProof(
      id(f?.id) && !ids.has(f.id) && id(f.name) && time(f.createdAt) && time(f.updatedAt),
    );
    requireProof(f.parentId === null || id(f.parentId));
    requireProof(f.systemKey == null || f.systemKey === 'unfiled');
    if (f.systemKey || f.id === UNFILED_GAME_FOLDER_ID)
      requireProof(f.id === UNFILED_GAME_FOLDER_ID && f.parentId === null);
    ids.add(f.id);
    known.add(f.id);
    if (!children.has(f.parentId)) children.set(f.parentId, []);
    children.get(f.parentId)!.push(f);
  }
  const ordered = children.get(null) ?? [];
  for (const f of ordered) for (const child of children.get(f.id) ?? []) ordered.push(child);
  requireProof(ordered.length === original.length);
  for (const g of games) {
    requireProof(id(g?.id) && !ids.has(g.id));
    ids.add(g.id);
    game(g, known);
  }
  for (const key of syncDeletedIds ?? []) {
    requireProof(id(key) && !ids.has(key));
    ids.add(key);
  }
  return {
    version,
    games,
    folders: ordered,
    deleted: syncDeletedIds ?? [],
    header: {
      version,
      extra,
      order: original.map((f) => f.id),
      hasFolders: folders !== undefined,
      hasDeleted: syncDeletedIds !== undefined,
    },
  };
}

// JSON.parse alone silently overwrites repeated keys and rounds large integers.
// Reject ambiguous input before deriving any migration proof.
export function parseHistorical(text: string) {
  const keys: Set<string>[] = [];
  for (const token of text.matchAll(
    /"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
  )) {
    const raw = token[0];
    if (raw === '{') keys.push(new Set());
    else if (raw === '}') keys.pop();
    else if (raw.endsWith(':')) {
      const name = JSON.parse(raw.slice(0, -1));
      const current = keys[keys.length - 1];
      requireProof(current && !current.has(name));
      current.add(name);
    } else if (raw[0] !== '"') {
      const n = Number(raw);
      requireProof(
        Number.isFinite(n) &&
          !Object.is(n, -0) &&
          (!Number.isInteger(n) || Number.isSafeInteger(n)),
      );
    }
  }
  return JSON.parse(text);
}
