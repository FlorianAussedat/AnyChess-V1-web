/**
 * Paginated session history for the openings dashboard (PR07).
 * Abandoned sessions are listed with their status — not auto-failed lines.
 */
import { filterSessionsByPeriod, type StatsPeriod } from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningSessionStatus,
  OpeningTrainingSession,
  OpeningTrainingSide,
} from '../openingStats/types.ts';

export type OpeningSessionHistoryRow = {
  id: string;
  startedAtIso: string;
  endedAtIso: string;
  exerciseMode: OpeningExerciseModeId;
  trainingSide: OpeningTrainingSide | null;
  status: OpeningSessionStatus;
  activeDurationMs: number;
  lineIds: string[];
  fileIds: string[];
  wrongLegal: number;
  hintsUsed: number;
  revealedCount: number;
  firstTryCorrect: number;
  resolvedUserMoves: number;
  expectedUserMoves: number;
  presentedUserMoves: number;
};

export function buildSessionHistory(input: {
  sessions: readonly OpeningTrainingSession[];
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
  offset?: number;
  limit?: number;
}): { rows: OpeningSessionHistoryRow[]; total: number } {
  const modeSet = new Set(input.modes);
  const filtered = filterSessionsByPeriod(input.sessions, input.period)
    .filter((s) => {
      if (!modeSet.has(s.exerciseMode)) return false;
      return s.lineIds.some((pathId, i) => {
        const fileId = s.fileIds[i] ?? s.fileIds[0];
        return fileId ? input.lineKeySet.has(openingStatsLineKey(fileId, pathId)) : false;
      });
    })
    .sort((a, b) => {
      const at = a.endedAtIso || a.startedAtIso;
      const bt = b.endedAtIso || b.startedAtIso;
      return bt.localeCompare(at) || b.id.localeCompare(a.id);
    });

  const offset = Math.max(0, input.offset ?? 0);
  const limit = Math.max(1, input.limit ?? 30);
  const slice = filtered.slice(offset, offset + limit);
  return {
    total: filtered.length,
    rows: slice.map((s) => ({
      id: s.id,
      startedAtIso: s.startedAtIso,
      endedAtIso: s.endedAtIso,
      exerciseMode: s.exerciseMode,
      trainingSide: s.trainingSide,
      status: s.status,
      activeDurationMs: s.activeDurationMs,
      lineIds: [...s.lineIds],
      fileIds: [...s.fileIds],
      wrongLegal: s.wrongLegal,
      hintsUsed: s.hintsUsed,
      revealedCount: s.revealedCount,
      firstTryCorrect: s.firstTryCorrect,
      resolvedUserMoves: s.resolvedUserMoves,
      expectedUserMoves: s.expectedUserMoves,
      presentedUserMoves: s.presentedUserMoves,
    })),
  };
}
