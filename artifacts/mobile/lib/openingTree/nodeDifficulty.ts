/**
 * Lot 07 / 13C ter — node difficulty from ledger events.
 *
 * First-try error rate (Difficultés) uses **autonomous** first attempts only:
 *   autonomous first-try errors / autonomous first-try evaluable
 *
 * Assist / reveal without a prior autonomous attempt are tracked separately and
 * never enter that denominator. A real wrong before help still counts as an error.
 * `firstTrySuccess=false` alone is never enough to invent an error.
 *
 * Frequent-error SoT (≥3 distinct presentations with a real miss) is preserved.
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

export type AutonomousFirstTryKind = 'none' | 'success' | 'error';

export type NodeMovePerformance = {
  presentations: number;
  /** Distinct presentations with a real wrong-legal miss. */
  presentationsWithError: number;
  presentationsWithReveal: number;
  presentationsWithAssist: number;
  /** Unaided clean successes (no wrong, assist, or reveal). */
  presentationsUnaidedClean: number;
  /** Autonomous first-try successes (subset of firstTryDenominator). */
  firstTryCorrect: number;
  /**
   * Autonomous first-try evaluable presentations.
   * Excludes help-before-attempt and insufficient / technical-only rows.
   */
  firstTryDenominator: number;
  /** Explicit autonomous first-try errors (same source as color / caption). */
  firstTryAutonomousErrors: number;
  /** Assist/reveal before any autonomous attempt on this ply. */
  presentationsHelpBeforeAttempt: number;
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
  /** Classified autonomous first attempt for error-rate SoT. */
  autonomousFirstTry: AutonomousFirstTryKind;
  /** Help/reveal occurred while still no autonomous attempt. */
  helpBeforeAutonomous: boolean;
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
    firstTryAutonomousErrors: 0,
    presentationsHelpBeforeAttempt: 0,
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

function isAssistEvent(e: OpeningMoveAttemptEvent): boolean {
  return e.assisted || e.hintUsed || e.outcome === 'correct-assisted';
}

function isRevealEvent(e: OpeningMoveAttemptEvent): boolean {
  return (
    e.revealed ||
    e.outcome === 'revealed' ||
    e.outcome === 'correct-after-reveal'
  );
}

function isDocumentedWrong(e: OpeningMoveAttemptEvent): boolean {
  return e.outcome === 'wrong-legal' || e.wrongCountOnPly > 0;
}

function isAutonomousFirstSuccess(e: OpeningMoveAttemptEvent): boolean {
  if (isDocumentedWrong(e) || isAssistEvent(e) || isRevealEvent(e)) return false;
  return e.outcome === 'correct-first-try' || e.autonomousSuccess === true;
}

/**
 * Apply one ledger event onto a session aggregate in chronological order.
 * Never invents an error from `firstTrySuccess === false` alone.
 */
export function applyMoveEventToSessionAgg(
  row: PlySessionAgg,
  e: OpeningMoveAttemptEvent,
): void {
  if (e.atIso > row.atIso) row.atIso = e.atIso;

  const wrong = isDocumentedWrong(e);
  const assist = isAssistEvent(e);
  const reveal = isRevealEvent(e);

  if (wrong) row.hadWrong = true;
  if (reveal) row.hadReveal = true;
  if (assist) row.hadAssist = true;
  if (e.hintUsed || e.assisted) row.hints += 1;

  if (row.autonomousFirstTry === 'none') {
    if (wrong) {
      row.autonomousFirstTry = 'error';
    } else if (e.outcome === 'correct-after-error') {
      // Documented post-error correction without a separate wrong-legal row.
      row.autonomousFirstTry = 'error';
      row.hadWrong = true;
    } else if (isAutonomousFirstSuccess(e)) {
      row.autonomousFirstTry = 'success';
    } else if (assist || reveal) {
      row.helpBeforeAutonomous = true;
    }
    // invalid-input / abandoned / completed / ambiguous → leave 'none'
  }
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
        autonomousFirstTry: 'none',
        helpBeforeAutonomous: false,
        hints: 0,
      };
      sessions.set(e.sessionId, row);
    }
    applyMoveEventToSessionAgg(row, e);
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
      prev.helpBeforeAutonomous =
        prev.helpBeforeAutonomous || row.helpBeforeAutonomous;
      prev.hints += row.hints;
      // Prefer error over success over none when merging the same session id.
      if (
        prev.autonomousFirstTry === 'error' ||
        row.autonomousFirstTry === 'error'
      ) {
        prev.autonomousFirstTry = 'error';
      } else if (
        prev.autonomousFirstTry === 'success' ||
        row.autonomousFirstTry === 'success'
      ) {
        prev.autonomousFirstTry = 'success';
      }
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
  let presentationsHelpBeforeAttempt = 0;
  let firstTryCorrect = 0;
  let firstTryAutonomousErrors = 0;
  let firstTryDenominator = 0;
  let hintsUsed = 0;
  let lastActivityAtIso: string | null = null;
  for (const row of sessions.values()) {
    if (row.hadWrong) presentationsWithError += 1;
    if (row.hadReveal) presentationsWithReveal += 1;
    if (row.hadAssist) presentationsWithAssist += 1;
    if (
      row.autonomousFirstTry === 'success' &&
      !row.hadWrong &&
      !row.hadReveal &&
      !row.hadAssist
    ) {
      presentationsUnaidedClean += 1;
    }
    if (row.helpBeforeAutonomous && row.autonomousFirstTry === 'none') {
      presentationsHelpBeforeAttempt += 1;
    }
    if (row.autonomousFirstTry === 'success') {
      firstTryDenominator += 1;
      firstTryCorrect += 1;
    } else if (row.autonomousFirstTry === 'error') {
      firstTryDenominator += 1;
      firstTryAutonomousErrors += 1;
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
    firstTryAutonomousErrors,
    presentationsHelpBeforeAttempt,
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
  const eventIndex = indexMoveEventsByPly(input.events);
  const feCandidates = buildFrequentErrorCandidates({ events: input.events });
  const frequentByPly = new Map<string, { status: FrequentErrorStatus }>();
  for (const c of feCandidates) {
    frequentByPly.set(
      `${openingStatsLineKey(c.fileId, c.pathId)}:${c.contentRevision}:${c.plyIndex}`,
      { status: c.status },
    );
  }
  return buildNodeMovePerformanceFromIndex({
    node: input.node,
    eventIndex,
    frequentByPly,
  });
}

/** Band already computed on NodeMovePerformance — UI maps via difficultyVisualFromPerformance in nodeVisual. */
