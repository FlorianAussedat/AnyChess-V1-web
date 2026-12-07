/**
 * Lot 07 reliability — node difficulty from ledger events.
 *
 * Aligns with Lot 06 frequent-error SoT:
 * - ≥3 distinct presentations with a real miss qualify as frequent
 * - Multiple tries in one session = one presentation
 * - Content revision must match current line revision
 * - Reveal / assist tracked separately from wrong-legal
 * - Unaided solid success required for the green band
 *
 * Complexity: O(events + nodes × linesThrough) via a single event index pass.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';
import {
  buildFrequentErrorCandidates,
  type FrequentErrorStatus,
} from '../openingStatsDashboard/frequentErrorCandidates.ts';
import type { OpeningTreeForest, OpeningTreeNode } from './types.ts';
import {
  TREE_FREQUENT_ERROR_MIN_PRESENTATIONS,
  TREE_SOLID_MIN_PRESENTATIONS,
  type TreeDifficultyBand,
} from './readingMode.ts';

export type NodeMovePerformance = {
  presentations: number;
  /** Distinct presentations with a real wrong-legal miss. */
  presentationsWithError: number;
  presentationsWithReveal: number;
  presentationsWithAssist: number;
  /** Unaided clean successes (no wrong, assist, or reveal). */
  presentationsUnaidedClean: number;
  firstTryCorrect: number;
  firstTryDenominator: number;
  lastActivityAtIso: string | null;
  hintsUsed: number;
  isFrequentError: boolean;
  frequentStatus: FrequentErrorStatus | null;
  band: TreeDifficultyBand;
};

type PlySessionAgg = {
  sessionId: string;
  atIso: string;
  hadWrong: boolean;
  hadReveal: boolean;
  hadAssist: boolean;
  firstTrySuccess: boolean;
  evaluated: boolean;
  hints: number;
};

type PlyBucketKey = string; // fileId:pathId:contentRevision:plyIndex

function plyBucketKey(
  fileId: string,
  pathId: string,
  contentRevision: number,
  plyIndex: number,
): PlyBucketKey {
  return `${fileId}:${pathId}:${contentRevision}:${plyIndex}`;
}

function emptyPerf(): NodeMovePerformance {
  return {
    presentations: 0,
    presentationsWithError: 0,
    presentationsWithReveal: 0,
    presentationsWithAssist: 0,
    presentationsUnaidedClean: 0,
    firstTryCorrect: 0,
    firstTryDenominator: 0,
    lastActivityAtIso: null,
    hintsUsed: 0,
    isFrequentError: false,
    frequentStatus: null,
    band: 'unknown',
  };
}

function bandFromPerf(perf: Omit<NodeMovePerformance, 'band'>): TreeDifficultyBand {
  if (perf.presentations <= 0) return 'unknown';
  if (perf.isFrequentError && perf.frequentStatus !== 'corrected') return 'frequent';
  if (perf.presentationsWithError > 0) return 'caution';
  // Green only when enough unaided clean presentations (assist ≠ solid).
  if (
    perf.presentationsUnaidedClean >= TREE_SOLID_MIN_PRESENTATIONS &&
    perf.presentationsWithAssist === 0 &&
    perf.presentationsWithReveal === 0
  ) {
    return 'solid';
  }
  if (perf.presentationsWithAssist > 0 || perf.presentationsWithReveal > 0) {
    return 'caution';
  }
  return 'unknown';
}

/**
 * Single pass over events → buckets keyed by line+revision+ply.
 * Callers look up by node without re-scanning events.
 */
export function indexMoveEventsByPly(
  events: readonly OpeningMoveAttemptEvent[],
): Map<PlyBucketKey, Map<string, PlySessionAgg>> {
  const byKey = new Map<PlyBucketKey, Map<string, PlySessionAgg>>();
  for (const e of events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    const key = plyBucketKey(
      e.line.fileId,
      e.line.pathId,
      e.line.contentRevision,
      e.plyIndex,
    );
    let sessions = byKey.get(key);
    if (!sessions) {
      sessions = new Map();
      byKey.set(key, sessions);
    }
    let row = sessions.get(e.sessionId);
    if (!row) {
      row = {
        sessionId: e.sessionId,
        atIso: e.atIso,
        hadWrong: false,
        hadReveal: false,
        hadAssist: false,
        firstTrySuccess: false,
        evaluated: false,
        hints: 0,
      };
      sessions.set(e.sessionId, row);
    }
    if (e.atIso > row.atIso) row.atIso = e.atIso;
    if (e.outcome === 'wrong-legal' || e.wrongCountOnPly > 0) row.hadWrong = true;
    if (e.revealed || e.outcome === 'revealed' || e.outcome === 'correct-after-reveal') {
      row.hadReveal = true;
    }
    if (e.assisted || e.hintUsed || e.outcome === 'correct-assisted') {
      row.hadAssist = true;
    }
    if (e.hintUsed || e.assisted) row.hints += 1;
    if (
      e.outcome === 'correct-first-try' ||
      e.outcome === 'correct-after-error' ||
      e.outcome === 'correct-assisted' ||
      e.outcome === 'correct-after-reveal' ||
      e.outcome === 'wrong-legal' ||
      e.outcome === 'revealed'
    ) {
      row.evaluated = true;
      // One first-try vote per presentation (session), not per attempt event.
      if (e.firstTrySuccess || e.outcome === 'correct-first-try') {
        row.firstTrySuccess = true;
      }
    }
  }
  return byKey;
}

function mergeSessions(
  targets: readonly Map<string, PlySessionAgg>[],
): Map<string, PlySessionAgg> {
  const out = new Map<string, PlySessionAgg>();
  for (const sessions of targets) {
    for (const [id, row] of sessions) {
      const prev = out.get(id);
      if (!prev) {
        out.set(id, { ...row });
        continue;
      }
      if (row.atIso > prev.atIso) prev.atIso = row.atIso;
      prev.hadWrong = prev.hadWrong || row.hadWrong;
      prev.hadReveal = prev.hadReveal || row.hadReveal;
      prev.hadAssist = prev.hadAssist || row.hadAssist;
      prev.firstTrySuccess = prev.firstTrySuccess || row.firstTrySuccess;
      prev.evaluated = prev.evaluated || row.evaluated;
      prev.hints += row.hints;
    }
  }
  return out;
}

export function performanceFromSessions(
  sessions: Map<string, PlySessionAgg>,
  frequent?: { isFrequent: boolean; status: FrequentErrorStatus | null },
): NodeMovePerformance {
  let presentationsWithError = 0;
  let presentationsWithReveal = 0;
  let presentationsWithAssist = 0;
  let presentationsUnaidedClean = 0;
  let firstTryCorrect = 0;
  let firstTryDenominator = 0;
  let hintsUsed = 0;
  let lastActivityAtIso: string | null = null;
  for (const row of sessions.values()) {
    if (row.hadWrong) presentationsWithError += 1;
    if (row.hadReveal) presentationsWithReveal += 1;
    if (row.hadAssist) presentationsWithAssist += 1;
    if (
      row.evaluated &&
      !row.hadWrong &&
      !row.hadReveal &&
      !row.hadAssist
    ) {
      presentationsUnaidedClean += 1;
    }
    if (row.evaluated) {
      firstTryDenominator += 1;
      if (row.firstTrySuccess) firstTryCorrect += 1;
    }
    hintsUsed += row.hints;
    if (!lastActivityAtIso || row.atIso > lastActivityAtIso) {
      lastActivityAtIso = row.atIso;
    }
  }
  const presentations = sessions.size;
  const isFrequentError =
    frequent?.isFrequent === true ||
    presentationsWithError >= TREE_FREQUENT_ERROR_MIN_PRESENTATIONS;
  const base = {
    presentations,
    presentationsWithError,
    presentationsWithReveal,
    presentationsWithAssist,
    presentationsUnaidedClean,
    firstTryCorrect,
    firstTryDenominator,
    lastActivityAtIso,
    hintsUsed,
    isFrequentError,
    frequentStatus: frequent?.status ?? null,
  };
  return { ...base, band: bandFromPerf(base) };
}

export function buildNodeMovePerformanceFromIndex(input: {
  node: OpeningTreeNode;
  eventIndex: Map<PlyBucketKey, Map<string, PlySessionAgg>>;
  frequentByPly?: Map<string, { status: FrequentErrorStatus }>;
}): NodeMovePerformance {
  if (input.node.plyIndex <= 0 || !input.node.san) return emptyPerf();
  const ply = input.node.plyIndex - 1;
  const buckets: Map<string, PlySessionAgg>[] = [];
  let frequentStatus: FrequentErrorStatus | null = null;
  let isFrequent = false;
  for (const rev of input.node.lineRevisions) {
    const key = plyBucketKey(rev.fileId, rev.pathId, rev.contentRevision, ply);
    const sessions = input.eventIndex.get(key);
    if (sessions) buckets.push(sessions);
    const feKey = `${openingStatsLineKey(rev.fileId, rev.pathId)}:${rev.contentRevision}:${ply}`;
    const fe = input.frequentByPly?.get(feKey);
    if (fe) {
      isFrequent = true;
      if (
        !frequentStatus ||
        fe.status === 'current' ||
        (fe.status === 'stale' && frequentStatus === 'corrected')
      ) {
        frequentStatus = fe.status;
      }
    }
  }
  if (buckets.length === 0) return emptyPerf();
  return performanceFromSessions(mergeSessions(buckets), {
    isFrequent,
    status: frequentStatus,
  });
}

/** True single-pass forest aggregation. */
export function buildForestMovePerformance(input: {
  forest: OpeningTreeForest;
  events: readonly OpeningMoveAttemptEvent[];
}): Map<string, NodeMovePerformance> {
  const eventIndex = indexMoveEventsByPly(input.events);
  const feCandidates = buildFrequentErrorCandidates({ events: input.events });
  const frequentByPly = new Map<string, { status: FrequentErrorStatus }>();
  for (const c of feCandidates) {
    const key = `${openingStatsLineKey(c.fileId, c.pathId)}:${c.contentRevision}:${c.plyIndex}`;
    frequentByPly.set(key, { status: c.status });
  }
  const out = new Map<string, NodeMovePerformance>();
  for (const node of input.forest.nodes.values()) {
    out.set(
      node.id,
      buildNodeMovePerformanceFromIndex({
        node,
        eventIndex,
        frequentByPly,
      }),
    );
  }
  return out;
}

/** @deprecated Prefer buildNodeMovePerformanceFromIndex / buildForestMovePerformance. */
export function buildNodeMovePerformance(input: {
  node: OpeningTreeNode;
  events: readonly OpeningMoveAttemptEvent[];
}): NodeMovePerformance {
  const fakeForest = {
    nodes: new Map([[input.node.id, input.node]]),
  } as OpeningTreeForest;
  // Build a minimal forest-shaped call via index for one node.
  const eventIndex = indexMoveEventsByPly(input.events);
  const feCandidates = buildFrequentErrorCandidates({ events: input.events });
  const frequentByPly = new Map<string, { status: FrequentErrorStatus }>();
  for (const c of feCandidates) {
    frequentByPly.set(
      `${openingStatsLineKey(c.fileId, c.pathId)}:${c.contentRevision}:${c.plyIndex}`,
      { status: c.status },
    );
  }
  void fakeForest;
  return buildNodeMovePerformanceFromIndex({
    node: input.node,
    eventIndex,
    frequentByPly,
  });
}

/** Band already computed on NodeMovePerformance — UI maps via difficultyVisualFromPerformance in nodeVisual. */
