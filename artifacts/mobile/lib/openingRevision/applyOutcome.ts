/**
 * Apply one qualified session outcome to an adaptive mastery state.
 *
 * Independent-success rule:
 * - Only `perfect` outcomes can advance the SRS ladder.
 * - A perfect outcome counts as “independent” only if ≥ OPENING_SRS_INDEPENDENT_GAP_MS
 *   has elapsed since the previous independent success (or the previous review that
 *   advanced the ladder). Same-day grinding improves local familiarity (history) but
 *   does not skip ladder steps.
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

function pushHistory(
  history: readonly OpeningLineOutcomeKind[],
  outcome: OpeningLineOutcomeKind,
): OpeningLineOutcomeKind[] {
  return [...history, outcome].slice(-20);
}

function shortenIntervalIndex(index: number, steps: number): number {
  return Math.max(-1, index - steps);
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
  const lastIndependentIso = prev.lastIndependentSuccessAtIso;
  const gapOk =
    !lastIndependentIso ||
    Number.isNaN(Date.parse(lastIndependentIso)) ||
    reviewedAtMs - Date.parse(lastIndependentIso) >= OPENING_SRS_INDEPENDENT_GAP_MS;

  if (outcome === 'perfect') {
    const independent = gapOk || prev.independentSuccessCount === 0 || prev.intervalIndex < 0;
    if (independent) {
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
    } else {
      // Rapid re-success: refresh due mildly (half current interval, min 1 day) without ladder jump.
      const days = Math.max(1, Math.floor((prev.intervalDays ?? 1) / 2));
      next = {
        ...next,
        consecutiveIndependentPerfect: prev.consecutiveIndependentPerfect,
        nextDueAtIso: dueIsoFrom(reviewedAtIso, days),
        intervalDays: prev.intervalDays,
      };
    }
  } else if (outcome === 'autonomous-with-errors') {
    const intervalIndex = shortenIntervalIndex(prev.intervalIndex, 0);
    const intervalDays =
      intervalDaysForIndex(intervalIndex) ??
      Math.max(1, Math.floor((prev.intervalDays ?? 3) * 0.75));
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
