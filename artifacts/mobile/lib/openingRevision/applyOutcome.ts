/**
 * Apply one qualified session outcome to an adaptive mastery state.
 *
 * Independent-success / ladder rules (algorithm v2):
 * - Only `perfect` outcomes can advance the SRS ladder.
 * - Ladder advancement also requires the review to be at or after `nextDueAtIso`
 *   (or first evaluation). Early practice never increases the interval index and
 *   never pushes the due date later.
 * - Additionally, ≥ OPENING_SRS_INDEPENDENT_GAP_MS must separate independent
 *   successes (blocks same-day grinding even when due).
 * - Early perfect: keep due + interval; history still updates the score mildly.
 * - Rapid perfect while due (gap < 18h): no ladder jump; mild near-term refresh.
 * - `autonomous-with-errors` may keep/gently shorten the interval but never advances.
 * - `assisted` / `revealed` pull the next due closer and reduce consecutive perfects.
 * - `empty` / `insufficient-data` leave the state unchanged.
 * - `incomplete` records fragility without treating missing plies as errors.
 */
import {
  OPENING_REVISION_ALGORITHM_VERSION,
  OPENING_SRS_INDEPENDENT_GAP_MS,
  OPENING_SRS_INTERVAL_DAYS,
} from './config.ts';
import type { OpeningRevisionClock } from './clock.ts';
import {
  dueIsoFrom,
  emptyAdaptiveState,
  intervalDaysForIndex,
  refreshScoreAndStatus,
} from './score.ts';
import type { OpeningAdaptiveMasteryState, OpeningLineOutcomeKind } from './types.ts';

export type OpeningReviewTiming = 'first' | 'early' | 'due' | 'overdue' | 'rapid';

function pushHistory(
  history: readonly OpeningLineOutcomeKind[],
  outcome: OpeningLineOutcomeKind,
): OpeningLineOutcomeKind[] {
  return [...history, outcome].slice(-20);
}

function shortenIntervalIndex(index: number, steps: number): number {
  return Math.max(-1, index - steps);
}

export function classifyOpeningReviewTiming(
  prev: OpeningAdaptiveMasteryState,
  reviewedAtMs: number,
): OpeningReviewTiming {
  if (prev.intervalIndex < 0 || !prev.nextDueAtIso) return 'first';
  const dueMs = Date.parse(prev.nextDueAtIso);
  if (Number.isNaN(dueMs)) return 'first';
  if (reviewedAtMs < dueMs) return 'early';

  const lastIndependentIso = prev.lastIndependentSuccessAtIso;
  const lastMs = lastIndependentIso ? Date.parse(lastIndependentIso) : NaN;
  const gapOk =
    !lastIndependentIso ||
    Number.isNaN(lastMs) ||
    reviewedAtMs - lastMs >= OPENING_SRS_INDEPENDENT_GAP_MS;
  if (!gapOk) return 'rapid';
  if (reviewedAtMs - dueMs >= 86_400_000) return 'overdue';
  return 'due';
}

export function applyOpeningOutcome(
  prev: OpeningAdaptiveMasteryState,
  outcome: OpeningLineOutcomeKind,
  reviewedAtIso: string,
  clock: OpeningRevisionClock,
): OpeningAdaptiveMasteryState {
  if (outcome === 'empty' || outcome === 'insufficient-data') {
    return refreshScoreAndStatus(prev, clock);
  }

  let next: OpeningAdaptiveMasteryState = {
    ...prev,
    algorithmVersion: OPENING_REVISION_ALGORITHM_VERSION,
    lastReviewedAtIso: reviewedAtIso,
    outcomeHistory: pushHistory(prev.outcomeHistory, outcome),
  };

  const reviewedAtMs = Date.parse(reviewedAtIso);
  const timing = classifyOpeningReviewTiming(prev, reviewedAtMs);

  if (outcome === 'perfect') {
    if (timing === 'first' || timing === 'due' || timing === 'overdue') {
      const newIndex = Math.min(
        prev.intervalIndex + 1,
        OPENING_SRS_INTERVAL_DAYS.length - 1,
      );
      // First independent perfect starts at index 0 (1 day).
      const intervalIndex = prev.intervalIndex < 0 ? 0 : newIndex;
      const intervalDays = intervalDaysForIndex(intervalIndex)!;
      next = {
        ...next,
        intervalIndex,
        intervalDays,
        independentSuccessCount: prev.independentSuccessCount + 1,
        consecutiveIndependentPerfect: prev.consecutiveIndependentPerfect + 1,
        lastIndependentSuccessAtIso: reviewedAtIso,
        nextDueAtIso: dueIsoFrom(reviewedAtIso, intervalDays),
      };
    } else if (timing === 'early') {
      // Anticipated practice: useful familiarity signal, no ladder / no due push.
      next = {
        ...next,
        intervalIndex: prev.intervalIndex,
        intervalDays: prev.intervalDays,
        nextDueAtIso: prev.nextDueAtIso,
        independentSuccessCount: prev.independentSuccessCount,
        consecutiveIndependentPerfect: prev.consecutiveIndependentPerfect,
        lastIndependentSuccessAtIso: prev.lastIndependentSuccessAtIso,
      };
    } else {
      // rapid while due/overdue window but < 18h gap: reinforce without ladder jump.
      const days = Math.max(1, Math.floor((prev.intervalDays ?? 1) / 2));
      next = {
        ...next,
        consecutiveIndependentPerfect: prev.consecutiveIndependentPerfect,
        nextDueAtIso: dueIsoFrom(reviewedAtIso, days),
        intervalDays: prev.intervalDays,
        intervalIndex: prev.intervalIndex,
      };
    }
  } else if (outcome === 'autonomous-with-errors') {
    const intervalIndex = shortenIntervalIndex(prev.intervalIndex, 0);
    const fromLadder = intervalDaysForIndex(intervalIndex);
    const intervalDays =
      fromLadder ??
      Math.max(1, Math.floor((prev.intervalDays ?? 1) * 0.75) || 1);
    next = {
      ...next,
      consecutiveIndependentPerfect: 0,
      intervalIndex,
      intervalDays,
      nextDueAtIso: dueIsoFrom(reviewedAtIso, intervalDays),
    };
  } else if (outcome === 'assisted') {
    const intervalIndex = shortenIntervalIndex(prev.intervalIndex, 1);
    const intervalDays = intervalDaysForIndex(intervalIndex) ?? 1;
    next = {
      ...next,
      consecutiveIndependentPerfect: 0,
      intervalIndex,
      intervalDays,
      nextDueAtIso: dueIsoFrom(reviewedAtIso, intervalDays),
    };
  } else if (outcome === 'revealed') {
    const intervalIndex = shortenIntervalIndex(prev.intervalIndex, 2);
    const intervalDays = intervalDaysForIndex(intervalIndex) ?? 1;
    next = {
      ...next,
      consecutiveIndependentPerfect: 0,
      intervalIndex,
      intervalDays,
      nextDueAtIso: dueIsoFrom(reviewedAtIso, Math.min(intervalDays, 1)),
    };
  } else if (outcome === 'incomplete') {
    next = {
      ...next,
      consecutiveIndependentPerfect: 0,
      // Keep interval; pull due nearer (1 day) so the line resurfaces.
      nextDueAtIso: dueIsoFrom(reviewedAtIso, 1),
      intervalDays: prev.intervalDays ?? 1,
    };
  }

  return refreshScoreAndStatus(next, clock);
}

export function resetAdaptiveStateForContentRevision(
  prev: OpeningAdaptiveMasteryState,
  contentRevision: number,
): OpeningAdaptiveMasteryState {
  return emptyAdaptiveState({
    fileId: prev.fileId,
    pathId: prev.pathId,
    contentRevision,
    exerciseMode: prev.exerciseMode,
    trainingSide: prev.trainingSide,
  });
}
