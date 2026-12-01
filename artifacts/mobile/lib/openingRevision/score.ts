/**
 * Adaptive mastery score (0–100) — internal progress indicator, not a calibrated
 * probability. Speed never contributes. Never evaluated → null (not 0%).
 *
 * Formula (documented):
 *   base = 12 * independentSuccessCount + 10 * consecutiveIndependentPerfect
 *        + 8 * min(intervalIndex + 1, 7)   // ladder progress
 *   penalties:
 *     -18 per recent revealed outcome (last 5)
 *     -10 per recent assisted
 *     -8  per recent autonomous-with-errors
 *     -14 per incomplete (with work)
 *   freshness: if due/overdue, -min(25, daysOverdue * 3)
 *   clamp 0..100
 */
import {
  OPENING_SRS_INTERVAL_DAYS,
  OPENING_REVISION_ALGORITHM_VERSION,
} from './config.ts';
import type { OpeningRevisionClock } from './clock.ts';
import { daysToMs } from './clock.ts';
import type {
  OpeningAdaptiveMasteryState,
  OpeningLineOutcomeKind,
  OpeningMasteryStatus,
} from './types.ts';

export function emptyAdaptiveState(input: {
  fileId: string;
  pathId: string;
  contentRevision: number;
  exerciseMode: OpeningAdaptiveMasteryState['exerciseMode'];
  trainingSide: OpeningAdaptiveMasteryState['trainingSide'];
}): OpeningAdaptiveMasteryState {
  return {
    fileId: input.fileId,
    pathId: input.pathId,
    contentRevision: input.contentRevision,
    exerciseMode: input.exerciseMode,
    trainingSide: input.trainingSide,
    scorePercent: null,
    status: 'new',
    intervalIndex: -1,
    intervalDays: null,
    nextDueAtIso: null,
    lastReviewedAtIso: null,
    lastIndependentSuccessAtIso: null,
    independentSuccessCount: 0,
    consecutiveIndependentPerfect: 0,
    outcomeHistory: [],
    selectionHint: null,
    algorithmVersion: OPENING_REVISION_ALGORITHM_VERSION,
  };
}

export function computeMasteryScorePercent(state: {
  independentSuccessCount: number;
  consecutiveIndependentPerfect: number;
  intervalIndex: number;
  outcomeHistory: readonly OpeningLineOutcomeKind[];
  nextDueAtIso: string | null;
  nowMs: number;
}): number | null {
  if (state.outcomeHistory.length === 0 && state.independentSuccessCount === 0) {
    return null;
  }
  let score =
    12 * Math.max(0, state.independentSuccessCount) +
    10 * Math.max(0, state.consecutiveIndependentPerfect) +
    8 * Math.max(0, Math.min(state.intervalIndex + 1, OPENING_SRS_INTERVAL_DAYS.length));

  const recent = state.outcomeHistory.slice(-5);
  for (const o of recent) {
    if (o === 'revealed') score -= 18;
    else if (o === 'assisted') score -= 10;
    else if (o === 'autonomous-with-errors') score -= 8;
    else if (o === 'incomplete') score -= 14;
  }

  if (state.nextDueAtIso) {
    const due = Date.parse(state.nextDueAtIso);
    if (!Number.isNaN(due) && state.nowMs > due) {
      const daysOverdue = (state.nowMs - due) / 86_400_000;
      score -= Math.min(25, daysOverdue * 3);
    }
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

export function deriveMasteryStatus(
  state: OpeningAdaptiveMasteryState,
  clock: OpeningRevisionClock,
): OpeningMasteryStatus {
  if (state.scorePercent == null && state.outcomeHistory.length === 0) return 'new';
  const now = clock.nowMs();
  if (state.nextDueAtIso) {
    const due = Date.parse(state.nextDueAtIso);
    if (!Number.isNaN(due) && now >= due) return 'due';
  }
  const recent = state.outcomeHistory.slice(-3);
  if (
    recent.includes('revealed') ||
    recent.filter((o) => o === 'autonomous-with-errors' || o === 'assisted').length >= 2
  ) {
    return 'fragile';
  }
  if (
    state.consecutiveIndependentPerfect >= 3 &&
    state.intervalIndex >= 2 &&
    (state.scorePercent ?? 0) >= 70
  ) {
    return 'mastered';
  }
  return 'learning';
}

export function refreshScoreAndStatus(
  state: OpeningAdaptiveMasteryState,
  clock: OpeningRevisionClock,
): OpeningAdaptiveMasteryState {
  const scorePercent = computeMasteryScorePercent({
    independentSuccessCount: state.independentSuccessCount,
    consecutiveIndependentPerfect: state.consecutiveIndependentPerfect,
    intervalIndex: state.intervalIndex,
    outcomeHistory: state.outcomeHistory,
    nextDueAtIso: state.nextDueAtIso,
    nowMs: clock.nowMs(),
  });
  const next = { ...state, scorePercent };
  return { ...next, status: deriveMasteryStatus(next, clock) };
}

export function intervalDaysForIndex(index: number): number | null {
  if (index < 0) return null;
  const capped = Math.min(index, OPENING_SRS_INTERVAL_DAYS.length - 1);
  return OPENING_SRS_INTERVAL_DAYS[capped]!;
}

export function dueIsoFrom(lastIso: string, intervalDays: number): string {
  return new Date(Date.parse(lastIso) + daysToMs(intervalDays)).toISOString();
}
