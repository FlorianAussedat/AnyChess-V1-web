/**
 * Compare selected period vs previous window of equal duration (absolute pp deltas).
 */
import type { StatsPeriod } from '../openingStats/aggregate.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  buildPedagogyPerformance,
  type PedagogyPerformanceSnapshot,
  type RateWithCounts,
} from './performanceRates.ts';

export type PeriodComparison = {
  current: PedagogyPerformanceSnapshot;
  previous: PedagogyPerformanceSnapshot | null;
  /** Absolute percentage-point deltas (current − previous). */
  firstTryDeltaPoints: number | null;
  perfectDeltaPoints: number | null;
  completedDelta: number | null;
  linesWorkedDelta: number | null;
  comparable: boolean;
  reason?: 'all-time' | 'insufficient-previous' | 'ok';
};

function previousPeriod(period: StatsPeriod): StatsPeriod | null {
  if (period.kind === 'all') return null;
  if (period.kind === 'lastDays') {
    const now = period.nowMs ?? Date.now();
    const end = now - period.days * 86_400_000;
    const start = end - period.days * 86_400_000;
    return {
      kind: 'range',
      fromIso: new Date(start).toISOString(),
      toIso: new Date(end).toISOString(),
    };
  }
  const from = Date.parse(period.fromIso);
  const to = Date.parse(period.toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  const span = to - from;
  return {
    kind: 'range',
    fromIso: new Date(from - span).toISOString(),
    toIso: new Date(from).toISOString(),
  };
}

function filterSessions(
  sessions: readonly OpeningTrainingSession[],
  period: StatsPeriod,
): OpeningTrainingSession[] {
  if (period.kind === 'all') return [...sessions];
  if (period.kind === 'lastDays') {
    const now = period.nowMs ?? Date.now();
    const from = now - period.days * 86_400_000;
    return sessions.filter((s) => {
      const at = Date.parse(s.endedAtIso || s.startedAtIso);
      return Number.isFinite(at) && at >= from && at <= now;
    });
  }
  const from = Date.parse(period.fromIso);
  const to = Date.parse(period.toIso);
  return sessions.filter((s) => {
    const at = Date.parse(s.endedAtIso || s.startedAtIso);
    return Number.isFinite(at) && at >= from && at <= to;
  });
}

function filterEvents(
  events: readonly OpeningMoveAttemptEvent[],
  period: StatsPeriod,
): OpeningMoveAttemptEvent[] {
  if (period.kind === 'all') return [...events];
  if (period.kind === 'lastDays') {
    const now = period.nowMs ?? Date.now();
    const from = now - period.days * 86_400_000;
    return events.filter((e) => e.atMs >= from && e.atMs <= now);
  }
  const from = Date.parse(period.fromIso);
  const to = Date.parse(period.toIso);
  return events.filter((e) => e.atMs >= from && e.atMs <= to);
}

function ppDelta(cur: RateWithCounts, prev: RateWithCounts): number | null {
  if (cur.rate == null || prev.rate == null) return null;
  return Math.round((cur.rate - prev.rate) * 100);
}

export function buildPeriodComparison(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  modes?: readonly OpeningExerciseModeId[];
}): PeriodComparison {
  const current = buildPedagogyPerformance({
    sessions: filterSessions(input.sessions, input.period),
    events: filterEvents(input.events, input.period),
    modes: input.modes,
  });
  const prevPeriod = previousPeriod(input.period);
  if (!prevPeriod) {
    return {
      current,
      previous: null,
      firstTryDeltaPoints: null,
      perfectDeltaPoints: null,
      completedDelta: null,
      linesWorkedDelta: null,
      comparable: false,
      reason: 'all-time',
    };
  }
  const previous = buildPedagogyPerformance({
    sessions: filterSessions(input.sessions, prevPeriod),
    events: filterEvents(input.events, prevPeriod),
    modes: input.modes,
  });
  const hasPrev =
    previous.completedEvaluableAttempts > 0 ||
    previous.firstTryRate.denominator > 0 ||
    previous.distinctLinesWorked > 0;
  if (!hasPrev) {
    return {
      current,
      previous,
      firstTryDeltaPoints: null,
      perfectDeltaPoints: null,
      completedDelta: null,
      linesWorkedDelta: null,
      comparable: false,
      reason: 'insufficient-previous',
    };
  }
  return {
    current,
    previous,
    firstTryDeltaPoints: ppDelta(current.firstTryRate, previous.firstTryRate),
    perfectDeltaPoints: ppDelta(
      current.perfectAttemptRate,
      previous.perfectAttemptRate,
    ),
    completedDelta:
      current.completedEvaluableAttempts - previous.completedEvaluableAttempts,
    linesWorkedDelta: current.distinctLinesWorked - previous.distinctLinesWorked,
    comparable: true,
    reason: 'ok',
  };
}
