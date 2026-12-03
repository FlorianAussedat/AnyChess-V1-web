/**
 * Independent RCA validation progress for a single pedagogical line.
 */
import { PEDAGOGY_ACQUIRED_RCA_REQUIRED, PEDAGOGY_INDEPENDENT_GAP_MS } from './config.ts';
import type { PedagogicalLineState } from './types.ts';

export type LineValidationProgress = {
  state: PedagogicalLineState['state'];
  independentRcaCount: number;
  independentRcaNeeded: number;
  /** Cap displayed credits at needed for acquired/consolidate (never 12/3). */
  displayCount: number;
  slots: Array<'filled' | 'pending' | 'waiting'>;
  nextIndependentEligibleAtIso: string | null;
  eligibleNow: boolean;
  waitingForGap: boolean;
  /** SRS next due — orthogonal, may be null. */
  nextSrsDueAtIso: string | null;
};

export function buildLineValidationProgress(input: {
  pedagogy: PedagogicalLineState | null;
  nowMs?: number;
  nextSrsDueAtIso?: string | null;
}): LineValidationProgress | null {
  const ped = input.pedagogy;
  if (!ped) return null;
  const nowMs = input.nowMs ?? Date.now();
  const needed = ped.independentRcaNeeded || PEDAGOGY_ACQUIRED_RCA_REQUIRED;
  const rawCount = ped.independentRcaCount;
  const displayCount =
    ped.state === 'acquired' || ped.state === 'consolidate'
      ? needed
      : Math.min(rawCount, needed);

  const lastIndependent = [...ped.presentations]
    .reverse()
    .find((p) => p.countsAsIndependentRca);
  const nextAtMs = lastIndependent
    ? lastIndependent.atMs + PEDAGOGY_INDEPENDENT_GAP_MS
    : null;
  const eligibleNow =
    ped.state !== 'learning' || nextAtMs == null || nowMs >= nextAtMs;
  const waitingForGap =
    ped.state === 'learning' &&
    rawCount === needed - 1 &&
    nextAtMs != null &&
    nowMs < nextAtMs;

  const slots: LineValidationProgress['slots'] = [];
  for (let i = 0; i < needed; i += 1) {
    if (i < displayCount) slots.push('filled');
    else if (waitingForGap && i === displayCount) slots.push('waiting');
    else slots.push('pending');
  }

  return {
    state: ped.state,
    independentRcaCount: rawCount,
    independentRcaNeeded: needed,
    displayCount,
    slots,
    nextIndependentEligibleAtIso:
      waitingForGap && nextAtMs != null
        ? new Date(nextAtMs).toISOString()
        : ped.state === 'learning' && nextAtMs != null && nowMs < nextAtMs
          ? new Date(nextAtMs).toISOString()
          : null,
    eligibleNow,
    waitingForGap,
    nextSrsDueAtIso: input.nextSrsDueAtIso ?? null,
  };
}
