/**
 * Period performance rates for the pedagogical dashboard (Q6=B, Q7=A).
 * Never invents 0% when the denominator is empty.
 */
import { qualifyOpeningSession } from '../openingRevision/qualify.ts';
import {
  isEvaluatedMoveOutcome,
  isTechnicalOutcome,
} from '../openingStats/rates.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';

export type RateWithCounts = {
  rate: number | null;
  numerator: number;
  denominator: number;
};

export type PedagogyPerformanceSnapshot = {
  /** Distinct lines touched by an activity session in period. */
  distinctLinesWorked: number;
  /** Completed sessions that are evaluable (not insufficient-data / empty). */
  completedEvaluableAttempts: number;
  /** Perfect RCA sessions among completed evaluable. */
  perfectAttempts: number;
  /** Q6=B perfect / completed evaluable. */
  perfectAttemptRate: RateWithCounts;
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

/** @deprecated use isEvaluableCompletedSession */
const isEvaluableCompleted = isEvaluableCompletedSession;
/** @deprecated use isPerfectCompletedSession */
const isPerfectSession = isPerfectCompletedSession;

export function buildPedagogyPerformance(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  modes?: readonly OpeningExerciseModeId[];
}): PedagogyPerformanceSnapshot {
  const modeSet = input.modes ? new Set(input.modes) : null;
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of input.events) {
    if (modeSet && !modeSet.has(e.exerciseMode)) continue;
    const list = eventsBySession.get(e.sessionId) ?? [];
    list.push(e);
    eventsBySession.set(e.sessionId, list);
  }

  const lineKeys = new Set<string>();
  let completedEvaluable = 0;
  let perfect = 0;
  let interrupted = 0;
  let abandoned = 0;
  let activeDurationMs = 0;

  for (const s of input.sessions) {
    if (modeSet && !modeSet.has(s.exerciseMode)) continue;
    activeDurationMs += Math.max(0, s.activeDurationMs);
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) lineKeys.add(openingStatsLineKey(fileId, pathId));
    }
    if (s.status === 'interrupted') interrupted += 1;
    if (s.status === 'abandoned') abandoned += 1;
    const hasPly = (eventsBySession.get(s.id) ?? []).length > 0;
    if (isEvaluableCompleted(s, hasPly)) {
      completedEvaluable += 1;
      if (isPerfectSession(s, hasPly)) perfect += 1;
    }
  }

  let firstTryNum = 0;
  let firstTryDen = 0;
  // One evaluated ply presentation per session+ply. Sort deterministically so
  // ledger load / sync order cannot change the rate; keep the earliest event.
  const orderedEvents = [...input.events].sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    if (a.atMs !== b.atMs) return a.atMs - b.atMs;
    return a.id.localeCompare(b.id);
  });
  const seenPly = new Set<string>();
  for (const e of orderedEvents) {
    if (modeSet && !modeSet.has(e.exerciseMode)) continue;
    if (isTechnicalOutcome(e.outcome)) continue;
    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
    if (seenPly.has(plyKey)) continue;
    seenPly.add(plyKey);
    firstTryDen += 1;
    if (e.firstTrySuccess) firstTryNum += 1;
  }

  const perfectAttemptRate: RateWithCounts = {
    numerator: perfect,
    denominator: completedEvaluable,
    rate: completedEvaluable > 0 ? perfect / completedEvaluable : null,
  };
  const firstTryRate: RateWithCounts = {
    numerator: firstTryNum,
    denominator: firstTryDen,
    rate: firstTryDen > 0 ? firstTryNum / firstTryDen : null,
  };

  return {
    distinctLinesWorked: lineKeys.size,
    completedEvaluableAttempts: completedEvaluable,
    perfectAttempts: perfect,
    perfectAttemptRate,
    firstTryRate,
    interruptedSessions: interrupted,
    abandonedSessions: abandoned,
    activeDurationMs,
  };
}
