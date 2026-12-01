/**
 * Domain queries for PR06 (spaced revision) and PR07/08 consumers.
 * Pure over loaded events/sessions — no SRS algorithm here.
 */
import {
  aggregateLineModeStats,
  aggregatePlyStats,
  consecutiveFirstTrySuccesses,
  neverWorkedPathIds,
  type StatsPeriod,
} from './aggregate.ts';
import { openingStatsLineKey } from './identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from './types.ts';

export type OpeningStatsQueryInput = {
  events: readonly OpeningMoveAttemptEvent[];
  sessions: readonly OpeningTrainingSession[];
  /** All `${fileId}:${pathId}` keys in the repertoire scope. */
  allLineKeys?: readonly string[];
  currentRevisionByLine?: ReadonlyMap<string, number> | null;
  period?: StatsPeriod;
};

export function linesNeverWorked(input: OpeningStatsQueryInput, exerciseMode?: OpeningExerciseModeId) {
  return neverWorkedPathIds(input.allLineKeys ?? [], input.sessions, exerciseMode);
}

export function recentResultsForLine(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
  exerciseMode?: OpeningExerciseModeId,
  limit = 20,
): OpeningMoveAttemptEvent[] {
  return [...input.events]
    .filter(
      (e) =>
        e.line.fileId === fileId &&
        e.line.pathId === pathId &&
        (!exerciseMode || e.exerciseMode === exerciseMode),
    )
    .sort((a, b) => b.atMs - a.atMs)
    .slice(0, limit);
}

export function resultsByMode(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
) {
  return aggregateLineModeStats(input.sessions, input.events, {
    fileId,
    pathId,
    period: input.period,
    currentRevisionByLine: input.currentRevisionByLine,
  });
}

export function forgottenPlies(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
  exerciseMode: OpeningExerciseModeId,
  minWrong = 2,
) {
  return aggregatePlyStats(input.events, {
    fileId,
    pathId,
    exerciseMode,
    period: input.period,
  }).filter((p) => p.wrongLegal >= minWrong);
}

export function consecutiveSuccessesForLine(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
  exerciseMode: OpeningExerciseModeId,
): number {
  return consecutiveFirstTrySuccesses(input.events, fileId, pathId, exerciseMode);
}

export function lastTrainedAt(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
  exerciseMode?: OpeningExerciseModeId,
): string | null {
  const rows = aggregateLineModeStats(input.sessions, input.events, {
    fileId,
    pathId,
    exerciseMode,
    period: input.period,
  });
  let latest: string | null = null;
  for (const row of rows) {
    if (row.lastTrainedAtIso && (!latest || row.lastTrainedAtIso > latest)) {
      latest = row.lastTrainedAtIso;
    }
  }
  return latest;
}

export function recentHintsAndReveals(
  input: OpeningStatsQueryInput,
  fileId: string,
  pathId: string,
  withinMs = 30 * 86_400_000,
  nowMs = Date.now(),
) {
  const events = input.events.filter(
    (e) =>
      e.line.fileId === fileId &&
      e.line.pathId === pathId &&
      e.atMs >= nowMs - withinMs &&
      (e.hintUsed || e.revealed),
  );
  return {
    hints: events.filter((e) => e.hintUsed).length,
    reveals: events.filter((e) => e.revealed).length,
    events,
  };
}

/** PR08 helper: group events that share a SAN prefix without merging mastery. */
export function eventsSharingSanPrefix(
  events: readonly OpeningMoveAttemptEvent[],
  prefixSans: readonly string[],
): OpeningMoveAttemptEvent[] {
  if (!prefixSans.length) return [];
  const needle = prefixSans.join(' ');
  return events.filter((e) => {
    const pathSans = e.line.pathId.includes('|')
      ? e.line.pathId.split('|').slice(1).join('|')
      : e.line.pathId;
    return pathSans === needle || pathSans.startsWith(`${needle} `);
  });
}

export function lineKey(fileId: string, pathId: string): string {
  return openingStatsLineKey(fileId, pathId);
}
