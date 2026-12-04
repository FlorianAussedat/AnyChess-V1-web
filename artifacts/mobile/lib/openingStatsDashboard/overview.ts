/**
 * Overview metrics for the openings stats dashboard (PR07 + unified 0.0.8).
 * One mastery cell per line; rates use weighted event totals (never % averages).
 */
import {
  filterEventsByPeriod,
  filterSessionsByPeriod,
  type StatsPeriod,
} from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { computeOpeningStatsRates } from '../openingStats/rates.ts';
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
import { firstTryCountsFromEvents } from '../openingPedagogy/exerciseAttempts.ts';
import type { DashboardLineRef } from './scope.ts';
import {
  UNIFIED_ACTIVITY_MODES,
  UNIFIED_MASTERY_MODES,
  UNIFIED_RATE_MODES,
} from './unifiedModes.ts';

export type OpeningStatsOverview = {
  linesRegistered: number;
  /** Lines touched by at least one activity session in the selected period. */
  linesWorked: number;
  /**
   * Lines with no adaptive mastery score yet (current repertoire state —
   * independent of the period filter). Alias of “never evaluated”.
   */
  linesNeverEvaluated: number;
  /** Lines that currently expose a non-null adaptive mastery score. */
  linesEvaluated: number;
  mastery: OpeningMasteryStatusCounts;
  /** Mean adaptive score among lines with a score (one state per line). */
  masteryScoreAverage: number | null;
  /** Due is orthogonal to exclusive mastery buckets. */
  linesDue: number;
  completedSessions: number;
  abandonedSessions: number;
  interruptedSessions: number;
  evaluatedMoves: number;
  activeDurationMs: number;
  firstTryRate: number | null;
  autonomousRate: number | null;
  /**
   * Absolute percentage-point change of first-try between the earliest and
   * latest non-empty progression buckets in the period (null if unreliable).
   */
  periodFirstTryDeltaPoints: number | null;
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
  modes?: readonly OpeningExerciseModeId[];
  /** Optional progression tip for period first-try delta (already unified). */
  periodFirstTrySeries?: readonly (number | null)[];
}): OpeningStatsOverview {
  const lineKeySet = new Set(
    input.lines.map((l) => openingStatsLineKey(l.fileId, l.pathId)),
  );
  const activityModes = new Set(input.modes ?? UNIFIED_ACTIVITY_MODES);
  const rateModes = new Set(
    (input.modes ?? UNIFIED_RATE_MODES).filter((m) =>
      (UNIFIED_RATE_MODES as readonly string[]).includes(m),
    ),
  );
  const masteryModes = new Set(input.modes ?? UNIFIED_MASTERY_MODES);

  const sessions = filterSessionsByPeriod(input.sessions, input.period).filter(
    (s) => activityModes.has(s.exerciseMode) && sessionTouchesScope(s, lineKeySet),
  );
  const events = filterEventsByPeriod(input.events, input.period).filter(
    (e) =>
      rateModes.has(e.exerciseMode) &&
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
    if (!masteryModes.has(s.exerciseMode)) return false;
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
        exerciseMode: (input.modes ?? UNIFIED_MASTERY_MODES)[0] ?? 'recite-line',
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
  let masteryScoreSum = 0;
  let masteryScoreN = 0;
  for (const s of exclusive) {
    if (s.scorePercent != null) {
      masteryScoreSum += s.scorePercent;
      masteryScoreN += 1;
    }
  }
  const masteryScoreAverage =
    masteryScoreN > 0 ? Math.round(masteryScoreSum / masteryScoreN) : null;
  const linesEvaluated = masteryScoreN;
  // “Jamais évaluées” = no mastery score yet (not “not worked in this period”).
  const linesNeverEvaluated = Math.max(0, lineKeySet.size - linesEvaluated);

  const firstTry = firstTryCountsFromEvents(events);
  let revealed = 0;
  let assisted = 0;
  let autonomous = 0;
  const seenAuto = new Set<string>();
  for (const e of events) {
    if (e.revealed) revealed += 1;
    if (e.assisted) assisted += 1;
    const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
    if (e.autonomousSuccess && !seenAuto.has(plyKey)) {
      seenAuto.add(plyKey);
      autonomous += 1;
    }
  }
  const rates = computeOpeningStatsRates({
    evaluatedMoves: firstTry.denominator,
    firstTryCorrect: firstTry.numerator,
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

  let periodFirstTryDeltaPoints: number | null = null;
  const series = input.periodFirstTrySeries ?? [];
  const samples = series.filter((v): v is number => v != null);
  if (samples.length >= 2) {
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    periodFirstTryDeltaPoints = Math.round((last - first) * 100);
  }

  return {
    linesRegistered: lineKeySet.size,
    linesWorked: worked.size,
    linesNeverEvaluated,
    linesEvaluated,
    mastery,
    masteryScoreAverage,
    linesDue,
    completedSessions,
    abandonedSessions,
    interruptedSessions,
    evaluatedMoves: firstTry.denominator,
    activeDurationMs,
    firstTryRate: rates.firstTryRate,
    autonomousRate: rates.autonomousRate,
    periodFirstTryDeltaPoints,
    masteryModes: [...(input.modes ?? UNIFIED_MASTERY_MODES)],
  };
}
