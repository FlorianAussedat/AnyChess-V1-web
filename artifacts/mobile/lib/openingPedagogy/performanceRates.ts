/**
 * Period performance rates for the pedagogical dashboard (Q6=B, Q7=A).
 * Never invents 0% when the denominator is empty.
 *
 * Integral success counts use per-line exercise attempts so a multi-line
 * revision session contributes one attempt per finished line.
 */
import { qualifyOpeningSession } from '../openingRevision/qualify.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  expandExerciseAttempts,
  firstTryCountsFromEvents,
} from './exerciseAttempts.ts';

export type RateWithCounts = {
  rate: number | null;
  numerator: number;
  denominator: number;
};

export type PedagogyPerformanceSnapshot = {
  /** Distinct lines touched by an activity session in period. */
  distinctLinesWorked: number;
  /** Completed evaluable exercises (per line, not per multi-line session). */
  completedEvaluableAttempts: number;
  /** Perfect RCA exercises among completed evaluable. */
  perfectAttempts: number;
  /** Perfect / completed evaluable. */
  perfectAttemptRate: RateWithCounts;
  /**
   * Exercises finished without help or reveal (perfect + corrected) /
   * completed evaluable. Whole-exercise rate — not the old ply autonomousRate.
   */
  unaidedAttemptRate: RateWithCounts;
  /** First-try correct plies / evaluated plies (one count per ply presentation). */
  firstTryRate: RateWithCounts;
  interruptedSessions: number;
  abandonedSessions: number;
  activeDurationMs: number;
};

export function isEvaluableCompletedSession(
  session: OpeningTrainingSession,
  hasPly: boolean,
): boolean {
  if (session.status !== 'completed') return false;
  const outcome = qualifyOpeningSession({
    session,
    requirePlyDetail: session.exerciseMode === 'play',
    hasPlyEvents: hasPly,
  });
  return outcome !== 'insufficient-data' && outcome !== 'empty';
}

export function isPerfectCompletedSession(
  session: OpeningTrainingSession,
  hasPly: boolean,
): boolean {
  if (session.status !== 'completed') return false;
  return (
    qualifyOpeningSession({
      session,
      requirePlyDetail: session.exerciseMode === 'play',
      hasPlyEvents: hasPly,
    }) === 'perfect'
  );
}

export function buildPedagogyPerformance(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
}): PedagogyPerformanceSnapshot {
  const modeSet = input.modes ? new Set(input.modes) : null;
  const attempts = expandExerciseAttempts({
    sessions: input.sessions,
    events: input.events,
    modes: input.modes,
    lineKeySet: input.lineKeySet,
  });

  const lineKeys = new Set<string>();
  let interrupted = 0;
  let abandoned = 0;
  let activeDurationMs = 0;

  for (const s of input.sessions) {
    if (modeSet && !modeSet.has(s.exerciseMode)) continue;
    activeDurationMs += Math.max(0, s.activeDurationMs);
    if (s.status === 'interrupted') interrupted += 1;
    if (s.status === 'abandoned') abandoned += 1;
  }

  let completedEvaluable = 0;
  let perfect = 0;
  let unaided = 0;
  for (const a of attempts) {
    if (a.firstTryDenominator > 0 || a.wrongLegal > 0 || a.revealedCount > 0) {
      lineKeys.add(openingStatsLineKey(a.fileId, a.pathId));
    }
    if (a.evaluableCompleted) {
      completedEvaluable += 1;
      if (a.perfect) perfect += 1;
      if (a.unaided) unaided += 1;
    }
  }

  const firstTry = firstTryCountsFromEvents(
    input.events.filter((e) => !modeSet || modeSet.has(e.exerciseMode)),
  );

  const perfectAttemptRate: RateWithCounts = {
    numerator: perfect,
    denominator: completedEvaluable,
    rate: completedEvaluable > 0 ? perfect / completedEvaluable : null,
  };
  const unaidedAttemptRate: RateWithCounts = {
    numerator: unaided,
    denominator: completedEvaluable,
    rate: completedEvaluable > 0 ? unaided / completedEvaluable : null,
  };
  const firstTryRate: RateWithCounts = {
    numerator: firstTry.numerator,
    denominator: firstTry.denominator,
    rate:
      firstTry.denominator > 0 ? firstTry.numerator / firstTry.denominator : null,
  };

  return {
    distinctLinesWorked: lineKeys.size,
    completedEvaluableAttempts: completedEvaluable,
    perfectAttempts: perfect,
    perfectAttemptRate,
    unaidedAttemptRate,
    firstTryRate,
    interruptedSessions: interrupted,
    abandonedSessions: abandoned,
    activeDurationMs,
  };
}
