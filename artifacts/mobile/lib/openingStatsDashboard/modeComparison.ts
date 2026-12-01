/**
 * Side-by-side mode rates for the overview (PR07).
 * Never averages Play/Recite into one mastery score.
 */
import {
  filterEventsByPeriod,
  filterSessionsByPeriod,
  type StatsPeriod,
} from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  computeOpeningStatsRates,
  isEvaluatedMoveOutcome,
  isTechnicalOutcome,
} from '../openingStats/rates.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';

export type OpeningModeComparisonRow = {
  exerciseMode: OpeningExerciseModeId;
  evaluatedMoves: number;
  completedSessions: number;
  firstTryRate: number | null;
  autonomousRate: number | null;
  activeDurationMs: number;
};

export function buildOpeningModeComparison(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
}): OpeningModeComparisonRow[] {
  const rows: OpeningModeComparisonRow[] = [];
  for (const mode of input.modes) {
    const sessions = filterSessionsByPeriod(input.sessions, input.period).filter((s) => {
      if (s.exerciseMode !== mode) return false;
      return s.lineIds.some((pathId, i) => {
        const fileId = s.fileIds[i] ?? s.fileIds[0];
        return fileId ? input.lineKeySet.has(openingStatsLineKey(fileId, pathId)) : false;
      });
    });
    const events = filterEventsByPeriod(input.events, input.period).filter(
      (e) =>
        e.exerciseMode === mode &&
        input.lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
    );

    let evaluated = 0;
    let firstTry = 0;
    let autonomous = 0;
    let assisted = 0;
    let revealed = 0;
    for (const e of events) {
      if (isTechnicalOutcome(e.outcome)) continue;
      if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
      evaluated += 1;
      if (e.firstTrySuccess) firstTry += 1;
      if (e.autonomousSuccess) autonomous += 1;
      if (e.assisted) assisted += 1;
      if (e.revealed) revealed += 1;
    }
    const rates = computeOpeningStatsRates({
      evaluatedMoves: evaluated,
      firstTryCorrect: firstTry,
      autonomousCorrect: autonomous,
      assistedCorrect: assisted,
      revealedCount: revealed,
    });
    let completedSessions = 0;
    let activeDurationMs = 0;
    for (const s of sessions) {
      activeDurationMs += Math.max(0, s.activeDurationMs);
      if (s.status === 'completed') completedSessions += 1;
    }
    rows.push({
      exerciseMode: mode,
      evaluatedMoves: evaluated,
      completedSessions,
      firstTryRate: rates.firstTryRate,
      autonomousRate: rates.autonomousRate,
      activeDurationMs,
    });
  }
  return rows;
}
