/**
 * Detailed per-line stats card data (PR07) — mastery by mode, weak plies, recent sessions.
 */
import { resultsByMode } from '../openingStats/queries.ts';
import { aggregatePlyStats, type StatsPeriod } from '../openingStats/aggregate.ts';
import type {
  OpeningExerciseModeId,
  OpeningLineModeStats,
  OpeningMoveAttemptEvent,
  OpeningPlyStats,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { getMasteryForLineMode, type OpeningMasteryLookup } from '../openingRevision/aggregates.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import { buildSessionHistory, type OpeningSessionHistoryRow } from './history.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { DashboardLineRef } from './scope.ts';

export type OpeningLineDetail = {
  line: DashboardLineRef;
  masteryByMode: Partial<Record<OpeningExerciseModeId, OpeningMasteryLookup | null>>;
  statsByMode: OpeningLineModeStats[];
  weakPlies: OpeningPlyStats[];
  recentSessions: OpeningSessionHistoryRow[];
};

export function buildOpeningLineDetail(input: {
  line: DashboardLineRef;
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  period: StatsPeriod;
  modes?: readonly OpeningExerciseModeId[];
}): OpeningLineDetail {
  const modes = input.modes ?? (['recite-line', 'review', 'play'] as OpeningExerciseModeId[]);
  const masteryByMode: OpeningLineDetail['masteryByMode'] = {};
  for (const mode of modes) {
    masteryByMode[mode] = getMasteryForLineMode(
      input.masteryStates,
      input.line.fileId,
      input.line.pathId,
      mode,
      input.line.contentRevision,
    );
  }
  const statsByMode = resultsByMode(
    {
      events: input.events,
      sessions: input.sessions,
      period: input.period,
    },
    input.line.fileId,
    input.line.pathId,
  ).filter((s) => modes.includes(s.exerciseMode));

  const weakPlies = aggregatePlyStats(input.events, {
    fileId: input.line.fileId,
    pathId: input.line.pathId,
    period: input.period,
  })
    .filter((p) => modes.includes(p.exerciseMode) && (p.wrongLegal > 0 || p.revealedCount > 0))
    .sort(
      (a, b) =>
        b.wrongLegal + b.revealedCount - (a.wrongLegal + a.revealedCount) ||
        a.plyIndex - b.plyIndex,
    );

  const key = openingStatsLineKey(input.line.fileId, input.line.pathId);
  const recentSessions = buildSessionHistory({
    sessions: input.sessions,
    period: input.period,
    modes,
    lineKeySet: new Set([key]),
    limit: 20,
  }).rows;

  return {
    line: input.line,
    masteryByMode,
    statsByMode,
    weakPlies,
    recentSessions,
  };
}
