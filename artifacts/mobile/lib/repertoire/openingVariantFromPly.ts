/**
 * Create a new opening line PGN from a prefix of an existing study.
 * Preserves comments / board directives on the kept prefix only.
 *
 * Position convention (documented):
 * - plyIndex 0  → initial position (empty move list, keep start FEN / headers)
 * - plyIndex N  → after N half-moves on the active line (1-based count of moves kept)
 */
import { parseReaderPgn } from '../gameReader/parseReaderPgn.ts';
import type { ReaderGame, ReaderNode } from '../gameReader/types.ts';
import { serializeOpeningPgn } from '../openingStudy/serializeOpeningPgn.ts';
import { parsePgn } from './pgnParser.ts';

export type VariantFromPlyResult = {
  pgnText: string;
  /** Number of half-moves kept (0 = start only). */
  keptPlies: number;
  startFen: string;
};

function cloneNode(node: ReaderNode): ReaderNode {
  return {
    ...node,
    nags: node.nags ? [...node.nags] : undefined,
    childIds: [],
  };
}

/**
 * Walk the main line (`moves` / depth-0 path via rootIds[0] chain) and keep
 * only the first `plyCount` moves. Side variations after the cut are dropped.
 * Comments on kept nodes are preserved as-is (including %cal/%csl).
 */
export function truncateReaderGameToPly(
  game: ReaderGame,
  plyCount: number,
): ReaderGame {
  const keep = Math.max(0, Math.floor(plyCount));
  if (keep === 0) {
    return {
      ...game,
      moves: [],
      nodesById: {},
      rootIds: [],
      hasVariations: false,
    };
  }

  // Prefer explicit main-line node ids from flat moves when available.
  const mainIds: string[] = [];
  if (game.moves.length > 0 && game.moves.every((m) => m.nodeId)) {
    for (const move of game.moves) {
      if (move.nodeId) mainIds.push(move.nodeId);
    }
  } else {
    let childIds = game.rootIds;
    while (childIds.length > 0 && mainIds.length < game.moves.length + 64) {
      const id = childIds[0]!;
      mainIds.push(id);
      const node = game.nodesById[id];
      if (!node) break;
      childIds = node.childIds;
    }
  }

  const keptIds = mainIds.slice(0, keep);
  const nodesById: Record<string, ReaderNode> = {};
  for (let i = 0; i < keptIds.length; i += 1) {
    const id = keptIds[i]!;
    const src = game.nodesById[id];
    if (!src) continue;
    const cloned = cloneNode(src);
    if (i + 1 < keptIds.length) {
      cloned.childIds = [keptIds[i + 1]!];
    }
    // Drop side variations — only the main continuation of the prefix.
    nodesById[id] = cloned;
  }

  const rootIds = keptIds[0] ? [keptIds[0]] : [];
  const moves = game.moves.slice(0, keep).map((m, idx) => ({
    ...m,
    nodeId: keptIds[idx],
    hasVariations: false,
  }));

  return {
    ...game,
    moves,
    nodesById,
    rootIds,
    hasVariations: false,
  };
}

export function createVariantPgnFromPly(
  pgnText: string,
  plyCount: number,
  options?: { displayName?: string },
): VariantFromPlyResult {
  const parsed = parseReaderPgn(pgnText, {
    allowEmptyMoves: true,
    rawPgn: pgnText,
  });
  if (!parsed.ok) {
    throw new Error(parsed.error ?? 'Invalid PGN');
  }
  const game = parsed.game;
  const maxPlies = game.moves.length;
  const kept = Math.min(Math.max(0, Math.floor(plyCount)), maxPlies);
  const truncated = truncateReaderGameToPly(game, kept);

  let headers: Record<string, string> = { ...(game.headers as Record<string, string>) };
  try {
    const games = parsePgn(pgnText);
    headers = { ...headers, ...(games[0]?.headers ?? {}) };
  } catch {
    // keep reader headers
  }
  if (options?.displayName?.trim()) {
    headers.Opening = options.displayName.trim();
  }

  const out = serializeOpeningPgn(headers, truncated);
  return {
    pgnText: out,
    keptPlies: kept,
    startFen: truncated.initialFen,
  };
}
