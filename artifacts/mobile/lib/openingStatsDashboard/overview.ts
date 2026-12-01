/**
 * Overview metrics for the openings stats dashboard (PR07).
 * Mastery counts are mode-scoped; rates use weighted event totals.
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
import {
  countMasteryStatuses,
  type OpeningMasteryStatusCounts,
} from '../openingRevision/aggregates.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type { DashboardLineRef } from './scope.ts';

export type OpeningStatsOverview = {
  linesRegistered: number;
  linesWorked: number;
  linesNeverEvaluated: number;
  mastery: OpeningMasteryStatusCounts;
  /** Due is orthogonal to exclusive mastery buckets. */
  linesDue: number;
  completedSessions: number;
  abandonedSessions: number;
  interruptedSessions: number;
  evaluatedMoves: number;
  activeDurationMs: number;
  firstTryRate: number | null;
  autonomousRate: number | null;
  /** Modes included in mastery/rate calculations. */
  masteryModes: OpeningExerciseModeId[];
};

function sessionTouchesScope(
  session: OpeningTrainingSession,
  lineKeySet: ReadonlySet<string>,
): boolean {
  for (let i = 0; i < session.lineIds.length; i += 1) {
    const fileId = session.fileIds[i] ?? session.fileIds[0];
    const pathId = session.lineIds[i]!;
    if (fileId && lineKeySet.has(openingStatsLineKey(fileId, pathId))) return true;
  }
  return false;
}

export function buildOpeningStatsOverview(input: {
  lines: readonly DashboardLineRef[];
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  masteryStates: readonly OpeningAdaptiveMasteryState[];
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
}): OpeningStatsOverview {
  const lineKeySet = new Set(
    input.lines.map((l) => openingStatsLineKey(l.fileId, l.pathId)),
  );
  const modeSet = new Set(input.modes);

  const sessions = filterSessionsByPeriod(input.sessions, input.period).filter(
    (s) => modeSet.has(s.exerciseMode) && sessionTouchesScope(s, lineKeySet),
  );
  const events = filterEventsByPeriod(input.events, input.period).filter(
    (e) =>
      modeSet.has(e.exerciseMode) &&
      lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );

  const worked = new Set<string>();
  for (const s of sessions) {
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) {
        const key = openingStatsLineKey(fileId, pathId);
        if (lineKeySet.has(key)) worked.add(key);
      }
    }
  }

  const masteryInScope = input.masteryStates.filter((s) => {
    if (!modeSet.has(s.exerciseMode)) return false;
    return lineKeySet.has(openingStatsLineKey(s.fileId, s.pathId));
  });

  // One representative state per line for exclusive mastery distribution:
  // prefer due/fragile/lowest score among selected modes.
  const byLine = new Map<string, OpeningAdaptiveMasteryState[]>();
  for (const s of masteryInScope) {
    const key = openingStatsLineKey(s.fileId, s.pathId);
    const list = byLine.get(key) ?? [];
    list.push(s);
    byLine.set(key, list);
  }
  const exclusive: OpeningAdaptiveMasteryState[] = [];
  let linesDue = 0;
  const lineByKey = new Map(
    input.lines.map((l) => [openingStatsLineKey(l.fileId, l.pathId), l] as const),
  );
  for (const key of lineKeySet) {
    const rows = byLine.get(key) ?? [];
    if (rows.some((r) => r.status === 'due')) linesDue += 1;
    if (rows.length === 0) {
      const line = lineByKey.get(key);
      exclusive.push({
        fileId: line?.fileId ?? key.split(':')[0]!,
        pathId: line?.pathId ?? key.slice(key.indexOf(':') + 1),
        contentRevision: line?.contentRevision ?? 0,
        exerciseMode: input.modes[0] ?? 'recite-line',
        trainingSide: line?.side ?? null,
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
        algorithmVersion: 0,
      });
      continue;
    }
    const rank = (s: OpeningAdaptiveMasteryState) => {
      if (s.status === 'fragile') return 0;
      if (s.status === 'learning') return 1;
      if (s.status === 'mastered' || s.status === 'due') return 2;
      return 3;
    };
    const pick = [...rows].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return (a.scorePercent ?? 101) - (b.scorePercent ?? 101);
    })[0]!;
    // For exclusive pie, map due → underlying mastery without double counting.
    const exclusiveStatus =
      pick.status === 'due'
        ? pick.scorePercent != null && pick.scorePercent >= 70
          ? 'mastered'
          : pick.outcomeHistory.some((o) => o === 'revealed')
            ? 'fragile'
            : 'learning'
        : pick.status;
    exclusive.push({ ...pick, status: exclusiveStatus });
  }

  const mastery = countMasteryStatuses(exclusive);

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
  let abandonedSessions = 0;
  let interruptedSessions = 0;
  let activeDurationMs = 0;
  for (const s of sessions) {
    activeDurationMs += Math.max(0, s.activeDurationMs);
    if (s.status === 'completed') completedSessions += 1;
    else if (s.status === 'abandoned') abandonedSessions += 1;
    else interruptedSessions += 1;
  }

  return {
    linesRegistered: lineKeySet.size,
    linesWorked: worked.size,
    linesNeverEvaluated: Math.max(0, lineKeySet.size - worked.size),
    mastery,
    linesDue,
    completedSessions,
    abandonedSessions,
    interruptedSessions,
    evaluatedMoves: evaluated,
    activeDurationMs,
    firstTryRate: rates.firstTryRate,
    autonomousRate: rates.autonomousRate,
    masteryModes: [...input.modes],
  };
}
