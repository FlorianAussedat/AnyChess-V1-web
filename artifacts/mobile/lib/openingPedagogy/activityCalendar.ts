/**
 * Activity calendar — intensity = exercise volume, not success rate.
 */
import { expandExerciseAttempts } from './exerciseAttempts.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  activityIntensityForCount,
  type ActivityIntensity,
} from './uxThresholds.ts';
import {
  isEvaluableCompletedSession,
} from './performanceRates.ts';

export type ActivityDayCell = {
  /** Local calendar date YYYY-MM-DD */
  dateKey: string;
  year: number;
  month: number; // 1-12
  day: number;
  intensity: ActivityIntensity;
  /** Sessions with real exploitable activity (incl. interrupted with moves). */
  activityCount: number;
  /** Finished evaluable attempts, counted per line. */
  attempts: number;
  completedEvaluable: number;
  interrupted: number;
  perfect: number;
  distinctLines: number;
  activeDurationMs: number;
  future: boolean;
};

export type ActivityMonthSummary = {
  year: number;
  month: number;
  activeDays: number;
  /** Days elapsed in month (excludes future for current month). */
  elapsedDays: number;
  totalActivity: number;
  distinctLines: number;
  days: ActivityDayCell[];
};

function parseDateKey(key: string): { year: number; month: number; day: number } {
  const [y, m, d] = key.split('-').map((x) => Number(x));
  return { year: y!, month: m!, day: d! };
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function sessionHasActivity(s: OpeningTrainingSession, hasPly: boolean): boolean {
  if (s.status === 'completed') {
    return (
      isEvaluableCompletedSession(s, hasPly) ||
      s.presentedUserMoves > 0 ||
      s.resolvedUserMoves > 0 ||
      hasPly
    );
  }
  // Interrupted with real work counts toward activity volume.
  return (
    s.presentedUserMoves > 0 ||
    s.resolvedUserMoves > 0 ||
    s.wrongLegal > 0 ||
    hasPly
  );
}

type ActivityInput = {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  year: number;
  nowMs?: number;
  timeZone?: string;
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
};

function buildActivityDays(input: ActivityInput, firstMonth: number, lastMonth: number) {
  const nowMs = input.nowMs ?? Date.now();
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: input.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const localDateKey = (ms: number) => {
    const parts = format.formatToParts(new Date(ms));
    return ['year', 'month', 'day'].map((part) => parts.find((item) => item.type === part)?.value).join('-');
  };
  const todayKey = localDateKey(nowMs);
  const modeSet = input.modes ? new Set(input.modes) : null;
  const eventsBySession = new Map<string, number>();
  for (const e of input.events) {
    if (modeSet && !modeSet.has(e.exerciseMode)) continue;
    if (
      input.lineKeySet &&
      !input.lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId))
    ) {
      continue;
    }
    eventsBySession.set(e.sessionId, (eventsBySession.get(e.sessionId) ?? 0) + 1);
  }

  const byDay = new Map<
    string,
    {
      activityCount: number;
      attempts: number;
      completedEvaluable: number;
      interrupted: number;
      perfect: number;
      lines: Set<string>;
      activeDurationMs: number;
      sessionIds: Set<string>;
    }
  >();

  const daySessions: OpeningTrainingSession[] = [];
  for (const s of input.sessions) {
    if (modeSet && !modeSet.has(s.exerciseMode)) continue;
    if (input.lineKeySet) {
      let touch = false;
      for (let i = 0; i < s.lineIds.length; i += 1) {
        const fileId = s.fileIds[i] ?? s.fileIds[0];
        const pathId = s.lineIds[i]!;
        if (fileId && input.lineKeySet.has(openingStatsLineKey(fileId, pathId))) {
          touch = true;
          break;
        }
      }
      if (!touch) continue;
    }
    const at = Date.parse(s.endedAtIso || s.startedAtIso);
    if (!Number.isFinite(at)) continue;
    const key = localDateKey(at);
    const { year, month } = parseDateKey(key);
    if (year !== input.year || month < firstMonth || month > lastMonth) continue;
    const hasPly = (eventsBySession.get(s.id) ?? 0) > 0;
    if (!sessionHasActivity(s, hasPly)) continue;

    let row = byDay.get(key);
    if (!row) {
      row = {
        activityCount: 0,
        attempts: 0,
        completedEvaluable: 0,
        interrupted: 0,
        perfect: 0,
        lines: new Set(),
        activeDurationMs: 0,
        sessionIds: new Set(),
      };
      byDay.set(key, row);
    }
    if (row.sessionIds.has(s.id)) continue; // dedupe
    row.sessionIds.add(s.id);
    row.activityCount += 1;
    row.activeDurationMs += Math.max(0, s.activeDurationMs);
    daySessions.push(s);
  }

  for (const attempt of expandExerciseAttempts({ ...input, sessions: daySessions })) {
    const row = byDay.get(localDateKey(Date.parse(attempt.atIso)));
    if (!row) continue;
    row.attempts += 1;
    if (attempt.status === 'interrupted' || attempt.status === 'abandoned') row.interrupted += 1;
    if (attempt.evaluableCompleted) row.completedEvaluable += 1;
    if (attempt.perfect) row.perfect += 1;
    if (attempt.firstTryDenominator > 0 || attempt.wrongLegal > 0 || attempt.revealedCount > 0) {
      row.lines.add(openingStatsLineKey(attempt.fileId, attempt.pathId));
    }
  }

  const days: ActivityDayCell[] = [];
  let activeDays = 0;
  let elapsedDays = 0;
  let totalActivity = 0;
  const allLines = new Set<string>();

  for (let month = firstMonth; month <= lastMonth; month += 1) {
    const dim = daysInMonth(input.year, month);
    for (let day = 1; day <= dim; day += 1) {
      const dateKey = `${input.year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const future = dateKey > todayKey;
      const row = byDay.get(dateKey);
      const activityCount = row?.activityCount ?? 0;
      if (!future) elapsedDays += 1;
      if (!future && activityCount > 0) activeDays += 1;
      totalActivity += activityCount;
      if (row) for (const k of row.lines) allLines.add(k);
      days.push({
        dateKey,
        year: input.year,
        month,
        day,
        intensity: activityIntensityForCount(activityCount, { future }),
        activityCount,
        attempts: row?.attempts ?? 0,
        completedEvaluable: row?.completedEvaluable ?? 0,
        interrupted: row?.interrupted ?? 0,
        perfect: row?.perfect ?? 0,
        distinctLines: row?.lines.size ?? 0,
        activeDurationMs: row?.activeDurationMs ?? 0,
        future,
      });
    }
  }

  return {
    year: input.year,
    activeDays,
    elapsedDays,
    totalActivity,
    distinctLines: allLines.size,
    days,
  };
}

export type ActivityYearSummary = {
  year: number;
  days: ActivityDayCell[];
  activeDays: number;
  totalActivity: number;
};

export function buildActivityMonth(input: ActivityInput & { month: number }): ActivityMonthSummary {
  return { ...buildActivityDays(input, input.month, input.month), month: input.month };
}

export function buildActivityYear(input: ActivityInput): ActivityYearSummary {
  const { year, days, activeDays, totalActivity } = buildActivityDays(input, 1, 12);
  return { year, days, activeDays, totalActivity };
}
