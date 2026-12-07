/**
 * Lot 04 — alternate repertoire continuations (reliability pass).
 *
 * Identity is always composite {@link alternateLineKey} = `fileId:pathId`.
 * Position identity uses {@link positionKey} (placement + side + castling + EP).
 * Stockfish never decides repertoire membership.
 */
import { Chess } from 'chess.js';
import { positionKey, DEFAULT_FEN } from './repertoireTree.ts';
import { openingLineKey } from './openingMastery.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';

export { openingLineKey as alternateLineKey };

export type AlternatePathMeta = {
  pathId: string;
  fileId: string;
  folderId: string;
  sans: readonly string[];
  startFen?: string;
  displayName: string;
  lineName?: string | null;
  trainingSide?: 'white' | 'black' | null;
  /**
   * Effective Lot 03 review eligibility (activation ∧ folder/file gates).
   * `true` = in revision programme; `false` = known but out of programme;
   * `null` = unknown / study free-play (not revision-scoped).
   */
  reviewEligible: boolean | null;
  /** @deprecated alias of reviewEligible for call sites still using the old name */
  reviewActivated?: boolean | null;
};

export type AlternateContinuationHit = AlternatePathMeta & {
  plyIndex: number;
  uci: string;
  san: string;
  /** SAN prefix length shared with the moves actually played so far. */
  commonPrefixLength: number;
  /** True when join ply exceeds common SAN prefix (real transposition). */
  isTransposition: boolean;
  /** Composite `fileId:pathId`. */
  lineKey: string;
};

export type AlternateMoveIndex = {
  at: Map<string, Map<string, AlternateContinuationHit[]>>;
  plyCount: number;
  pathCount: number;
};

export type AlternateLookupResult =
  | { kind: 'none' }
  | {
      kind: 'hit';
      selected: AlternateContinuationHit;
      candidates: AlternateContinuationHit[];
      offReviewProgramme: boolean;
      /** True when leaving the exercise’s targeted folder/file scope. */
      leftTargetedScope: boolean;
    };

export type SelectAlternateOptions = {
  historySans: readonly string[];
  preferFileId?: string | null;
  preferFolderId?: string | null;
  preferPathId?: string | null;
  /** Prefer lines with reviewEligible === true (default true). */
  preferActivated?: boolean;
  /** Exercise target scope — leaving it is signalled, not an error. */
  targetFileId?: string | null;
  targetFolderId?: string | null;
};

export type BifurcationKind =
  | 'same-path'
  | 'sibling'
  | 'cross-file'
  | 'cross-folder'
  | 'transposition'
  | 'off-programme';

export type BifurcationEvent = {
  ply: number;
  fromLineKey: string;
  toLineKey: string;
  fromPathId: string;
  toPathId: string;
  fromFileId: string;
  toFileId: string;
  toFolderId: string;
  offReviewProgramme: boolean;
  leftTargetedScope: boolean;
  isTransposition: boolean;
  commonPrefixLength: number;
  joinPlyOnTarget: number;
  kind: BifurcationKind;
  lineName?: string | null;
  reviewEligible: boolean | null;
};

export type SrsCreditMode = 'full' | 'partial-from-join' | 'withheld';

/**
 * Durable bifurcation ledger for one logical attempt (persist in parked
 * extras / stats session metadata).
 */
export type BifurcationAttribution = {
  attemptId: string;
  startedLineKey: string;
  startedPathId: string;
  startedFileId: string;
  startedFolderId: string;
  activeLineKey: string;
  activePathId: string;
  activeFileId: string;
  activeFolderId: string;
  activeLineName: string | null;
  trainingSide: 'white' | 'black' | null;
  /** Origin of the exercise when it started. */
  originMode: 'review' | 'study' | 'folder' | 'unknown';
  /**
   * When true, the attempt has left the review programme (disabled line /
   * gates). Hosts must treat subsequent stats as learning, not review SRS.
   */
  learningContinuation: boolean;
  bifurcations: BifurcationEvent[];
  /** Composite keys partially evaluated then left. */
  partialLineKeys: string[];
  /** Line that may receive credit (null when withheld). */
  creditLineKey: string | null;
  creditPathId: string | null;
  creditFileId: string | null;
  creditMode: SrsCreditMode;
  /** First ply on the credit path that was actually reached by the user. */
  evaluatedFromPly: number;
  withholdStartedPathCredit: boolean;
};

function uciOf(from: string, to: string, promotion?: string | null): string {
  return `${from}${to}${promotion ?? ''}`;
}

export function lineKeyOf(fileId: string, pathId: string): string {
  return openingLineKey(fileId, pathId);
}

function sameLine(a: { fileId: string; pathId: string }, b: { fileId: string; pathId: string }): boolean {
  return a.fileId === b.fileId && a.pathId === b.pathId;
}

function normalizeEligible(meta: AlternatePathMeta): boolean | null {
  if (meta.reviewEligible != null) return meta.reviewEligible;
  if (meta.reviewActivated != null) return meta.reviewActivated;
  return null;
}

/**
 * Build an O(1) position→uci index from training paths (no PGN re-parse).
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
    const eligible = normalizeEligible(path);
    const lineKey = lineKeyOf(path.fileId, path.pathId);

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
        reviewEligible: eligible,
        reviewActivated: eligible,
        plyIndex: ply,
        uci,
        san: move.san,
        commonPrefixLength: 0,
        isTransposition: false,
        lineKey,
      };
      const list = byUci.get(uci) ?? [];
      if (!list.some((h) => h.lineKey === lineKey && h.plyIndex === ply)) {
        list.push(hit);
        byUci.set(uci, list);
        plyCount += 1;
      }
    }
  }

  return { at, plyCount, pathCount: paths.length };
}

function commonPrefix(history: readonly string[], pathSans: readonly string[]): number {
  let n = 0;
  const limit = Math.min(history.length, pathSans.length);
  while (n < limit && history[n] === pathSans[n]) n += 1;
  return n;
}

export function lookupAlternateContinuations(
  index: AlternateMoveIndex,
  fenBefore: string,
  uci: string,
  options: SelectAlternateOptions,
): AlternateLookupResult {
  const key = positionKey(fenBefore);
  const raw = index.at.get(key)?.get(uci) ?? [];
  if (!raw.length) return { kind: 'none' };

  const candidates = raw.map((hit) => {
    const prefix = commonPrefix(options.historySans, hit.sans);
    return {
      ...hit,
      reviewEligible: normalizeEligible(hit),
      reviewActivated: normalizeEligible(hit),
      commonPrefixLength: prefix,
      isTransposition: hit.plyIndex > prefix,
      lineKey: hit.lineKey || lineKeyOf(hit.fileId, hit.pathId),
    };
  });

  const selected = selectAlternateContinuation(candidates, options);
  if (!selected) return { kind: 'none' };

  const offReviewProgramme = selected.reviewEligible === false;
  const leftTargetedScope =
    (options.targetFolderId != null && selected.folderId !== options.targetFolderId) ||
    (options.targetFileId != null && selected.fileId !== options.targetFileId);

  return {
    kind: 'hit',
    selected,
    candidates,
    offReviewProgramme,
    leftTargetedScope,
  };
}

/**
 * Prefer activated/eligible continuations in review before disabled ones.
 * Never interrupt the user with a choice dialog.
 */
export function selectAlternateContinuation(
  candidates: readonly AlternateContinuationHit[],
  options: SelectAlternateOptions,
): AlternateContinuationHit | null {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0]!;

  const preferActivated = options.preferActivated !== false;
  const preferLineKey =
    options.preferFileId && options.preferPathId
      ? lineKeyOf(options.preferFileId, options.preferPathId)
      : null;

  const scored = candidates.map((hit) => {
    let score = 0;
    const key = hit.lineKey || lineKeyOf(hit.fileId, hit.pathId);
    if (preferLineKey && key === preferLineKey) score += 1_000_000;
    if (options.preferPathId && hit.pathId === options.preferPathId && hit.fileId === options.preferFileId)
      score += 900_000;
    if (options.preferFileId && hit.fileId === options.preferFileId) score += 100_000;
    if (options.preferFolderId && hit.folderId === options.preferFolderId) score += 10_000;
    const eligible = normalizeEligible(hit);
    if (preferActivated && eligible === true) score += 5_000;
    // Malus only when activation preference is on (Lot 04 exercises).
    // Lot 08 passes preferActivated: false — chess correspondence must not
    // demote deactivated lines.
    if (preferActivated && eligible === false) score -= 2_000;
    score += hit.commonPrefixLength * 10;
    // Prefer non-transposition joins when scores otherwise tie.
    if (!hit.isTransposition) score += 5;
    score += Math.min(50, hit.sans.length - hit.plyIndex);
    return { hit, score, key };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.key.localeCompare(b.key);
  });
  return scored[0]!.hit;
}

export function isMoveOnActivePath(
  pathSans: readonly string[],
  historySans: readonly string[],
  playedSan: string,
): boolean {
  const ply = historySans.length;
  return pathSans[ply] === playedSan;
}

export function remainingSansAfterHit(hit: AlternateContinuationHit): string[] {
  return hit.sans.slice(hit.plyIndex + 1);
}

function classifyBifurcation(input: {
  fromFileId: string;
  toFileId: string;
  fromFolderId: string;
  toFolderId: string;
  offReviewProgramme: boolean;
  isTransposition: boolean;
}): BifurcationKind {
  if (input.offReviewProgramme) return 'off-programme';
  if (input.isTransposition) return 'transposition';
  if (input.fromFolderId !== input.toFolderId) return 'cross-folder';
  if (input.fromFileId !== input.toFileId) return 'cross-file';
  return 'sibling';
}

export function emptyBifurcationAttribution(input: {
  attemptId: string;
  pathId: string;
  fileId: string;
  folderId?: string;
  lineName?: string | null;
  trainingSide?: 'white' | 'black' | null;
  originMode?: BifurcationAttribution['originMode'];
}): BifurcationAttribution {
  const key = lineKeyOf(input.fileId, input.pathId);
  return {
    attemptId: input.attemptId,
    startedLineKey: key,
    startedPathId: input.pathId,
    startedFileId: input.fileId,
    startedFolderId: input.folderId ?? '',
    activeLineKey: key,
    activePathId: input.pathId,
    activeFileId: input.fileId,
    activeFolderId: input.folderId ?? '',
    activeLineName: input.lineName ?? null,
    trainingSide: input.trainingSide ?? null,
    originMode: input.originMode ?? 'unknown',
    learningContinuation: false,
    bifurcations: [],
    partialLineKeys: [],
    creditLineKey: key,
    creditPathId: input.pathId,
    creditFileId: input.fileId,
    creditMode: 'full',
    evaluatedFromPly: 0,
    withholdStartedPathCredit: false,
  };
}

export function recordBifurcation(
  state: BifurcationAttribution,
  input: {
    ply: number;
    hit: Pick<
      AlternateContinuationHit,
      | 'pathId'
      | 'fileId'
      | 'folderId'
      | 'plyIndex'
      | 'commonPrefixLength'
      | 'isTransposition'
      | 'lineName'
      | 'reviewEligible'
      | 'lineKey'
    >;
    offReviewProgramme: boolean;
    leftTargetedScope?: boolean;
  },
): BifurcationAttribution {
  const toLineKey = input.hit.lineKey || lineKeyOf(input.hit.fileId, input.hit.pathId);
  if (toLineKey === state.activeLineKey && !input.offReviewProgramme) return state;

  const partial = new Set(state.partialLineKeys);
  if (state.activeLineKey !== toLineKey) partial.add(state.activeLineKey);

  const kind = classifyBifurcation({
    fromFileId: state.activeFileId,
    toFileId: input.hit.fileId,
    fromFolderId: state.activeFolderId,
    toFolderId: input.hit.folderId,
    offReviewProgramme: input.offReviewProgramme,
    isTransposition: input.hit.isTransposition,
  });

  const event: BifurcationEvent = {
    ply: input.ply,
    fromLineKey: state.activeLineKey,
    toLineKey,
    fromPathId: state.activePathId,
    toPathId: input.hit.pathId,
    fromFileId: state.activeFileId,
    toFileId: input.hit.fileId,
    toFolderId: input.hit.folderId,
    offReviewProgramme: input.offReviewProgramme,
    leftTargetedScope: input.leftTargetedScope === true,
    isTransposition: input.hit.isTransposition,
    commonPrefixLength: input.hit.commonPrefixLength,
    joinPlyOnTarget: input.hit.plyIndex,
    kind,
    lineName: input.hit.lineName ?? null,
    reviewEligible: input.hit.reviewEligible ?? null,
  };

  const learningContinuation = state.learningContinuation || input.offReviewProgramme;
  const withhold =
    state.withholdStartedPathCredit ||
    toLineKey !== state.startedLineKey ||
    input.offReviewProgramme ||
    input.hit.isTransposition;

  let creditMode: SrsCreditMode = 'full';
  if (learningContinuation || input.offReviewProgramme) {
    creditMode = 'withheld';
  } else if (input.hit.isTransposition || input.hit.commonPrefixLength < input.hit.plyIndex) {
    creditMode = 'partial-from-join';
  } else if (toLineKey !== state.startedLineKey) {
    // Sibling with full shared prefix — credit the completed active line only.
    creditMode = 'full';
  }
  if (state.creditMode === 'withheld') creditMode = 'withheld';
  else if (state.creditMode === 'partial-from-join' && creditMode === 'full') {
    creditMode = 'partial-from-join';
  }

  return {
    ...state,
    activeLineKey: toLineKey,
    activePathId: input.hit.pathId,
    activeFileId: input.hit.fileId,
    activeFolderId: input.hit.folderId,
    activeLineName: input.hit.lineName?.trim() || state.activeLineName,
    learningContinuation,
    bifurcations: [...state.bifurcations, event],
    partialLineKeys: [...partial],
    creditLineKey: creditMode === 'withheld' ? null : toLineKey,
    creditPathId: creditMode === 'withheld' ? null : input.hit.pathId,
    creditFileId: creditMode === 'withheld' ? null : input.hit.fileId,
    creditMode,
    evaluatedFromPly:
      creditMode === 'partial-from-join'
        ? Math.max(state.evaluatedFromPly, input.hit.plyIndex)
        : state.evaluatedFromPly,
    withholdStartedPathCredit: withhold,
  };
}

/**
 * Whether a completed attempt may write a full review / SRS success.
 * Partial / transposition / off-programme never get a full ladder advance.
 */
export function mayWriteFullReviewSuccess(attr: BifurcationAttribution): boolean {
  if (attr.learningContinuation) return false;
  if (attr.creditMode !== 'full') return false;
  if (!attr.creditLineKey || !attr.creditPathId || !attr.creditFileId) return false;
  return true;
}

/**
 * User plies that were actually evaluated on the credit path (for stats).
 * For partial-from-join, only plies >= evaluatedFromPly count toward expected.
 */
export function evaluatedUserPlyCount(
  pathSans: readonly string[],
  side: 'white' | 'black',
  fromPlyInclusive: number,
): number {
  return pathSans.filter((_, index) => {
    if (index < fromPlyInclusive) return false;
    return side === 'white' ? index % 2 === 0 : index % 2 === 1;
  }).length;
}

export function alternateMetasFromTrainingPaths(
  paths: readonly ContinueLinePath[],
  meta: {
    fileId: string;
    folderId: string;
    displayName: string;
    trainingSide?: 'white' | 'black' | null;
    reviewEligible?: (pathId: string) => boolean | null;
    /** @deprecated use reviewEligible */
    reviewActivated?: (pathId: string) => boolean | null;
    lineNameFor?: (path: ContinueLinePath) => string | null | undefined;
  },
): AlternatePathMeta[] {
  const eligibleFn = meta.reviewEligible ?? meta.reviewActivated;
  return paths.map((p) => {
    const eligible = eligibleFn?.(p.id) ?? null;
    return {
      pathId: p.id,
      fileId: meta.fileId,
      folderId: meta.folderId,
      sans: p.sans,
      startFen: p.fensBefore[0],
      displayName: meta.displayName,
      lineName: meta.lineNameFor?.(p) ?? p.sourceLabel ?? null,
      trainingSide: meta.trainingSide ?? null,
      reviewEligible: eligible,
      reviewActivated: eligible,
    };
  });
}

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
          const lineKey = hit.lineKey || lineKeyOf(hit.fileId, hit.pathId);
          if (!list.some((h) => (h.lineKey || lineKeyOf(h.fileId, h.pathId)) === lineKey && h.plyIndex === hit.plyIndex)) {
            list.push({ ...hit, lineKey });
            plyCount += 1;
          }
        }
        dest.set(uci, list);
      }
    }
  }
  return { at, plyCount, pathCount };
}

/** Serialize for parked extras / durable attempt metadata. */
export function serializeBifurcationAttribution(
  attr: BifurcationAttribution,
): Record<string, unknown> {
  return { ...attr };
}

export function parseBifurcationAttribution(
  raw: unknown,
): BifurcationAttribution | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<BifurcationAttribution>;
  if (!o.attemptId || !o.startedFileId || !o.startedPathId) return null;
  return {
    ...emptyBifurcationAttribution({
      attemptId: o.attemptId,
      fileId: o.startedFileId,
      pathId: o.startedPathId,
      folderId: o.startedFolderId,
      lineName: o.activeLineName,
      trainingSide: o.trainingSide,
      originMode: o.originMode,
    }),
    ...o,
    bifurcations: Array.isArray(o.bifurcations) ? o.bifurcations : [],
    partialLineKeys: Array.isArray(o.partialLineKeys) ? o.partialLineKeys : [],
  } as BifurcationAttribution;
}

export function sameLineIdentity(
  a: { fileId: string; pathId: string },
  b: { fileId: string; pathId: string },
): boolean {
  return sameLine(a, b);
}
