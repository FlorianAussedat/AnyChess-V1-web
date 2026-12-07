/**
 * Lot 04 — alternate repertoire continuations.
 *
 * When the player plays a legal move that is not the currently expected
 * training branch, look it up in a position-keyed index of the player's own
 * repertoire (same camp). Never invents moves; Stockfish is not consulted.
 *
 * Index keys use {@link positionKey} (piece placement + side + castling + EP)
 * so real transpositions match and castling/EP rights are respected.
 */
import { Chess } from 'chess.js';
import { positionKey, DEFAULT_FEN } from './repertoireTree.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';

export type AlternatePathMeta = {
  /** Stable path id (usually fen|sans). */
  pathId: string;
  fileId: string;
  folderId: string;
  /** Full root→leaf SAN path. */
  sans: readonly string[];
  /** Optional start FEN (custom initial positions). */
  startFen?: string;
  /** Display name for the opening / file. */
  displayName: string;
  /** Variation label when known. */
  lineName?: string | null;
  /**
   * Lot 03 review activation for this path.
   * `true` = in the revision programme; `false` = known but not activated;
   * `null` = unknown / not applicable (study free-play).
   */
  reviewActivated: boolean | null;
};

export type AlternateContinuationHit = AlternatePathMeta & {
  /** 0-based ply index of the played move on this path. */
  plyIndex: number;
  /** UCI of the accepted move. */
  uci: string;
  /** SAN of the accepted move (normalised by chess.js when indexed). */
  san: string;
  /** Common prefix length with the history played so far (before this move). */
  commonPrefixLength: number;
};

export type AlternateMoveIndex = {
  /** positionKey → uci → hits */
  at: Map<string, Map<string, AlternateContinuationHit[]>>;
  /** How many path plies were indexed. */
  plyCount: number;
  pathCount: number;
};

export type AlternateLookupResult =
  | { kind: 'none' }
  | {
      kind: 'hit';
      /** Selected continuation (never null when kind=hit). */
      selected: AlternateContinuationHit;
      /** All compatible hits before selection. */
      candidates: AlternateContinuationHit[];
      /**
       * True when the only reason this is “off programme” is Lot 03
       * activation — the move still belongs to the repertoire.
       */
      offReviewProgramme: boolean;
    };

export type SelectAlternateOptions = {
  /** SANs already played before the candidate move. */
  historySans: readonly string[];
  /** Prefer staying on the same file / folder / started path. */
  preferFileId?: string | null;
  preferFolderId?: string | null;
  preferPathId?: string | null;
  /**
   * When true (default for review), prefer activated paths; inactive paths
   * remain selectable if the player explicitly played into them.
   */
  preferActivated?: boolean;
};

function uciOf(from: string, to: string, promotion?: string | null): string {
  return `${from}${to}${promotion ?? ''}`;
}

/**
 * Build an O(1) position→uci index from training paths.
 * Does not re-parse PGN text — callers supply already-extracted paths.
 */
export function buildAlternateMoveIndex(
  paths: readonly AlternatePathMeta[],
): AlternateMoveIndex {
  const at = new Map<string, Map<string, AlternateContinuationHit[]>>();
  let plyCount = 0;

  for (const path of paths) {
    if (!path.sans.length) continue;
    const start = path.startFen?.trim() || DEFAULT_FEN;
    let chess: Chess;
    try {
      chess = new Chess(start);
    } catch {
      continue;
    }

    for (let ply = 0; ply < path.sans.length; ply += 1) {
      const beforeFen = chess.fen();
      const san = path.sans[ply]!;
      let move;
      try {
        move = chess.move(san);
      } catch {
        break;
      }
      if (!move) break;

      const key = positionKey(beforeFen);
      const uci = uciOf(move.from, move.to, move.promotion ?? null);
      let byUci = at.get(key);
      if (!byUci) {
        byUci = new Map();
        at.set(key, byUci);
      }
      const hit: AlternateContinuationHit = {
        ...path,
        plyIndex: ply,
        uci,
        san: move.san,
        commonPrefixLength: 0,
      };
      const list = byUci.get(uci) ?? [];
      // Dedup identical pathId at same ply.
      if (!list.some((h) => h.pathId === path.pathId && h.plyIndex === ply)) {
        list.push(hit);
        byUci.set(uci, list);
        plyCount += 1;
      }
    }
  }

  return { at, plyCount, pathCount: paths.length };
}

function commonPrefix(
  history: readonly string[],
  pathSans: readonly string[],
): number {
  let n = 0;
  const limit = Math.min(history.length, pathSans.length);
  while (n < limit && history[n] === pathSans[n]) n += 1;
  return n;
}

/**
 * Look up repertoire continuations that contain `uci` from `fenBefore`.
 * Returns none when the move is absent from the indexed repertoire.
 */
export function lookupAlternateContinuations(
  index: AlternateMoveIndex,
  fenBefore: string,
  uci: string,
  options: SelectAlternateOptions,
): AlternateLookupResult {
  const key = positionKey(fenBefore);
  const raw = index.at.get(key)?.get(uci) ?? [];
  if (!raw.length) return { kind: 'none' };

  const candidates = raw.map((hit) => ({
    ...hit,
    commonPrefixLength: commonPrefix(options.historySans, hit.sans),
  }));

  const selected = selectAlternateContinuation(candidates, options);
  if (!selected) return { kind: 'none' };

  const offReviewProgramme =
    selected.reviewActivated === false &&
    // At least one activated candidate would have been “in programme”.
    candidates.some((c) => c.reviewActivated === true) === false
      ? true
      : selected.reviewActivated === false;

  return {
    kind: 'hit',
    selected,
    candidates,
    offReviewProgramme: selected.reviewActivated === false,
  };
}

/**
 * Choose one continuation among compatible hits without interrupting the user.
 * Priority: preferred path → same file → same folder → activated → longest
 * common prefix with history → shortest remaining path id (stable).
 */
export function selectAlternateContinuation(
  candidates: readonly AlternateContinuationHit[],
  options: SelectAlternateOptions,
): AlternateContinuationHit | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0]!;

  const preferActivated = options.preferActivated !== false;
  const scored = candidates.map((hit) => {
    let score = 0;
    if (options.preferPathId && hit.pathId === options.preferPathId) score += 1_000_000;
    if (options.preferFileId && hit.fileId === options.preferFileId) score += 100_000;
    if (options.preferFolderId && hit.folderId === options.preferFolderId) score += 10_000;
    if (preferActivated && hit.reviewActivated === true) score += 1_000;
    if (hit.reviewActivated === false) score -= 100;
    score += hit.commonPrefixLength * 10;
    // Prefer longer remaining theory (more of the variant left).
    score += Math.min(50, hit.sans.length - hit.plyIndex);
    return { hit, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.hit.pathId.localeCompare(b.hit.pathId);
  });
  return scored[0]!.hit;
}

/**
 * True when the played move stays on the same path (expected SAN/UCI at ply).
 */
export function isMoveOnActivePath(
  pathSans: readonly string[],
  historySans: readonly string[],
  playedSan: string,
): boolean {
  const ply = historySans.length;
  return pathSans[ply] === playedSan;
}

/**
 * Remaining SANs after accepting a hit (exclusive of the just-played ply).
 */
export function remainingSansAfterHit(hit: AlternateContinuationHit): string[] {
  return hit.sans.slice(hit.plyIndex + 1);
}

/**
 * Stats attribution rules for a single logical attempt that may bifurcate.
 *
 * - One attemptId for the whole exercise.
 * - Errors never recorded for valid repertoire bifurcations.
 * - Full SRS / mastery credit only for the path actually completed.
 * - The abandoned start path is not marked reviewed/success.
 */
export type BifurcationAttribution = {
  attemptId: string;
  startedPathId: string;
  startedFileId: string;
  activePathId: string;
  activeFileId: string;
  bifurcations: Array<{
    ply: number;
    fromPathId: string;
    toPathId: string;
    offReviewProgramme: boolean;
  }>;
  /** Path ids that were partially evaluated (prefix only). */
  partialPathIds: string[];
  /** Path that should receive completion / mastery credit when successful. */
  creditPathId: string | null;
  /** When true, do not write a success revision for the started path. */
  withholdStartedPathCredit: boolean;
};

export function emptyBifurcationAttribution(input: {
  attemptId: string;
  pathId: string;
  fileId: string;
}): BifurcationAttribution {
  return {
    attemptId: input.attemptId,
    startedPathId: input.pathId,
    startedFileId: input.fileId,
    activePathId: input.pathId,
    activeFileId: input.fileId,
    bifurcations: [],
    partialPathIds: [],
    creditPathId: input.pathId,
    withholdStartedPathCredit: false,
  };
}

export function recordBifurcation(
  state: BifurcationAttribution,
  input: {
    ply: number;
    toPathId: string;
    toFileId: string;
    offReviewProgramme: boolean;
  },
): BifurcationAttribution {
  if (input.toPathId === state.activePathId) return state;
  const partial = new Set(state.partialPathIds);
  if (state.activePathId !== input.toPathId) {
    partial.add(state.activePathId);
  }
  return {
    ...state,
    activePathId: input.toPathId,
    activeFileId: input.toFileId,
    bifurcations: [
      ...state.bifurcations,
      {
        ply: input.ply,
        fromPathId: state.activePathId,
        toPathId: input.toPathId,
        offReviewProgramme: input.offReviewProgramme,
      },
    ],
    partialPathIds: [...partial],
    creditPathId: input.toPathId,
    withholdStartedPathCredit:
      state.withholdStartedPathCredit ||
      input.toPathId !== state.startedPathId ||
      input.offReviewProgramme,
  };
}

/**
 * Convert ContinueLinePath rows (+ meta) into AlternatePathMeta list.
 */
export function alternateMetasFromTrainingPaths(
  paths: readonly ContinueLinePath[],
  meta: {
    fileId: string;
    folderId: string;
    displayName: string;
    reviewActivated?: (pathId: string) => boolean | null;
    lineNameFor?: (path: ContinueLinePath) => string | null | undefined;
  },
): AlternatePathMeta[] {
  return paths.map((p) => ({
    pathId: p.id,
    fileId: meta.fileId,
    folderId: meta.folderId,
    sans: p.sans,
    startFen: p.fensBefore[0],
    displayName: meta.displayName,
    lineName: meta.lineNameFor?.(p) ?? p.sourceLabel ?? null,
    reviewActivated: meta.reviewActivated?.(p.id) ?? null,
  }));
}

/** Merge several indices (same position keys). */
export function mergeAlternateMoveIndexes(
  indexes: readonly AlternateMoveIndex[],
): AlternateMoveIndex {
  const at = new Map<string, Map<string, AlternateContinuationHit[]>>();
  let plyCount = 0;
  let pathCount = 0;
  for (const index of indexes) {
    pathCount += index.pathCount;
    for (const [key, byUci] of index.at) {
      let dest = at.get(key);
      if (!dest) {
        dest = new Map();
        at.set(key, dest);
      }
      for (const [uci, hits] of byUci) {
        const list = dest.get(uci) ?? [];
        for (const hit of hits) {
          if (!list.some((h) => h.pathId === hit.pathId && h.plyIndex === hit.plyIndex)) {
            list.push(hit);
            plyCount += 1;
          }
        }
        dest.set(uci, list);
      }
    }
  }
  return { at, plyCount, pathCount };
}
