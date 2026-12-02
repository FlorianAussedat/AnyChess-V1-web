/**
 * Create a new opening line PGN from a prefix of an existing study.
 * Preserves comments / board directives on the kept prefix only.
 *
 * Position convention (documented):
 * - plyIndex 0  → initial position (empty move list, keep start FEN / headers)
 * - plyIndex N  → after N half-moves on the active line (1-based count of moves kept)
 */
import { Chess } from 'chess.js';
import { parseReaderPgn } from '../gameReader/parseReaderPgn.ts';
import type { ReaderGame, ReaderNode } from '../gameReader/types.ts';
import { serializeOpeningPgn } from '../openingStudy/serializeOpeningPgn.ts';
import { parsePgn } from './pgnParser.ts';
import { DEFAULT_FEN } from './repertoireTree.ts';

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

function resolveHeaders(
  pgnText: string,
  game: ReaderGame,
  displayName?: string,
): Record<string, string> {
  let headers: Record<string, string> = { ...(game.headers as Record<string, string>) };
  try {
    const games = parsePgn(pgnText);
    headers = { ...headers, ...(games[0]?.headers ?? {}) };
  } catch {
    // keep reader headers
  }
  if (displayName?.trim()) {
    headers.Opening = displayName.trim();
  }
  return headers;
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
  const headers = resolveHeaders(pgnText, game, options?.displayName);
  const out = serializeOpeningPgn(headers, truncated);
  return {
    pgnText: out,
    keptPlies: kept,
    startFen: truncated.initialFen,
  };
}

/**
 * Build a new study PGN from an explicit SAN prefix (any branch path).
 * Walks matching SANs in the source tree and keeps comments / NAGs on those plies.
 * Falls back to a chess.js-generated main line when the path cannot be walked.
 */
export function createVariantPgnFromPathSans(
  pgnText: string,
  pathSans: readonly string[],
  options?: { displayName?: string; plyCount?: number },
): VariantFromPlyResult {
  const keep = Math.max(
    0,
    Math.floor(options?.plyCount ?? pathSans.length),
  );
  const targetSans = pathSans.slice(0, keep);
  const parsed = parseReaderPgn(pgnText, {
    allowEmptyMoves: true,
    rawPgn: pgnText,
  });
  if (!parsed.ok) {
    throw new Error(parsed.error ?? 'Invalid PGN');
  }
  const game = parsed.game;
  const headers = resolveHeaders(pgnText, game, options?.displayName);

  if (targetSans.length === 0) {
    const truncated = truncateReaderGameToPly(game, 0);
    return {
      pgnText: serializeOpeningPgn(headers, truncated),
      keptPlies: 0,
      startFen: truncated.initialFen,
    };
  }

  // Walk any branch that matches the SAN sequence.
  const matchedIds: string[] = [];
  let childIds = game.rootIds;
  for (const want of targetSans) {
    let found: ReaderNode | null = null;
    for (const id of childIds) {
      const node = game.nodesById[id];
      if (node && node.san === want) {
        found = node;
        break;
      }
    }
    if (!found) {
      matchedIds.length = 0;
      break;
    }
    matchedIds.push(found.id);
    childIds = found.childIds;
  }

  if (matchedIds.length === targetSans.length && matchedIds.length > 0) {
    const nodesById: Record<string, ReaderNode> = {};
    for (let i = 0; i < matchedIds.length; i += 1) {
      const id = matchedIds[i]!;
      const src = game.nodesById[id]!;
      const cloned = cloneNode(src);
      if (i + 1 < matchedIds.length) cloned.childIds = [matchedIds[i + 1]!];
      nodesById[id] = cloned;
    }
    const moves = matchedIds.map((id, idx) => {
      const n = game.nodesById[id]!;
      return {
        ply: idx + 1,
        moveNumber: n.moveNumber,
        color: n.color,
        san: n.san,
        fenBefore: n.fenBefore,
        fenAfter: n.fenAfter,
        from: n.from,
        to: n.to,
        promotion: n.promotion,
        comment: n.comment,
        nags: n.nags,
        hasVariations: false,
        nodeId: id,
      };
    });
    const truncated: ReaderGame = {
      ...game,
      moves,
      nodesById,
      rootIds: [matchedIds[0]!],
      hasVariations: false,
    };
    return {
      pgnText: serializeOpeningPgn(headers, truncated),
      keptPlies: matchedIds.length,
      startFen: truncated.initialFen,
    };
  }

  // Fallback: synthesize a legal prefix without source annotations.
  let chess: Chess;
  try {
    const fen =
      game.initialFen && game.initialFen.split(' ').length >= 4
        ? game.initialFen
        : DEFAULT_FEN;
    chess = fen === DEFAULT_FEN ? new Chess() : new Chess(fen);
  } catch {
    chess = new Chess();
  }
  const moves: ReaderGame['moves'] = [];
  for (let i = 0; i < targetSans.length; i += 1) {
    const before = chess.fen();
    let played;
    try {
      played = chess.move(targetSans[i]!);
    } catch {
      played = null;
    }
    if (!played) break;
    const fullmove = Number.parseInt(before.split(/\s+/)[5] ?? '1', 10) || 1;
    moves.push({
      ply: i + 1,
      moveNumber: fullmove,
      color: played.color === 'w' ? 'white' : 'black',
      san: played.san,
      fenBefore: before,
      fenAfter: chess.fen(),
      from: played.from,
      to: played.to,
      promotion: played.promotion,
      hasVariations: false,
    });
  }
  const truncated: ReaderGame = {
    ...game,
    moves,
    nodesById: {},
    rootIds: [],
    hasVariations: false,
  };
  return {
    pgnText: serializeOpeningPgn(headers, truncated),
    keptPlies: moves.length,
    startFen: truncated.initialFen,
  };
}
