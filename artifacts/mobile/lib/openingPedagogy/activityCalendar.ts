/**
 * Activity calendar — intensity = exercise volume, not success rate.
 */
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
  isPerfectCompletedSession,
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
  /** Finished evaluable exercises (session-level; may differ from per-line attempts). */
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

function localDateKey(ms: number, timeZone?: string): string {
  // Use Intl so local calendar days stay stable across DST.
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? undefined,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date(ms));
}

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

export function buildActivityMonth(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  year: number;
  month: number; // 1-12
  nowMs?: number;
  timeZone?: string;
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
}): ActivityMonthSummary {
  const nowMs = input.nowMs ?? Date.now();
  const todayKey = localDateKey(nowMs, input.timeZone);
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
      completedEvaluable: number;
      interrupted: number;
      perfect: number;
      lines: Set<string>;
      activeDurationMs: number;
      sessionIds: Set<string>;
    }
  >();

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
    const key = localDateKey(at, input.timeZone);
    const { year, month } = parseDateKey(key);
    if (year !== input.year || month !== input.month) continue;
    const hasPly = (eventsBySession.get(s.id) ?? 0) > 0;
    if (!sessionHasActivity(s, hasPly)) continue;

    let row = byDay.get(key);
    if (!row) {
      row = {
        activityCount: 0,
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
    if (s.status === 'interrupted') row.interrupted += 1;
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) row.lines.add(openingStatsLineKey(fileId, pathId));
    }
    if (isEvaluableCompletedSession(s, hasPly)) {
      row.completedEvaluable += 1;
      if (isPerfectCompletedSession(s, hasPly)) row.perfect += 1;
    }
  }

  const dim = daysInMonth(input.year, input.month);
  const days: ActivityDayCell[] = [];
  let activeDays = 0;
  let elapsedDays = 0;
  let totalActivity = 0;
  const allLines = new Set<string>();

  for (let day = 1; day <= dim; day += 1) {
    const dateKey = `${input.year}-${String(input.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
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
      month: input.month,
      day,
      intensity: activityIntensityForCount(activityCount, { future }),
      activityCount,
      completedEvaluable: row?.completedEvaluable ?? 0,
      interrupted: row?.interrupted ?? 0,
      perfect: row?.perfect ?? 0,
      distinctLines: row?.lines.size ?? 0,
      activeDurationMs: row?.activeDurationMs ?? 0,
      future,
    });
  }

  return {
    year: input.year,
    month: input.month,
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

/**
 * Single-pass year build (avoids 12× full session scans).
 * Uses the same intensity scale as the monthly view.
 */
export function buildActivityYear(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  year: number;
  nowMs?: number;
  timeZone?: string;
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
}): ActivityYearSummary {
  const nowMs = input.nowMs ?? Date.now();
  const todayKey = localDateKey(nowMs, input.timeZone);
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
      completedEvaluable: number;
      interrupted: number;
      perfect: number;
      lines: Set<string>;
      activeDurationMs: number;
      sessionIds: Set<string>;
    }
  >();

  const yearPrefix = `${input.year}-`;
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
    const key = localDateKey(at, input.timeZone);
    if (!key.startsWith(yearPrefix)) continue;
    const hasPly = (eventsBySession.get(s.id) ?? 0) > 0;
    if (!sessionHasActivity(s, hasPly)) continue;

    let row = byDay.get(key);
    if (!row) {
      row = {
        activityCount: 0,
        completedEvaluable: 0,
        interrupted: 0,
        perfect: 0,
        lines: new Set(),
        activeDurationMs: 0,
        sessionIds: new Set(),
      };
      byDay.set(key, row);
    }
    if (row.sessionIds.has(s.id)) continue;
    row.sessionIds.add(s.id);
    row.activityCount += 1;
    row.activeDurationMs += Math.max(0, s.activeDurationMs);
    if (s.status === 'interrupted') row.interrupted += 1;
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) row.lines.add(openingStatsLineKey(fileId, pathId));
    }
    if (isEvaluableCompletedSession(s, hasPly)) {
      row.completedEvaluable += 1;
      if (isPerfectCompletedSession(s, hasPly)) row.perfect += 1;
    }
  }

  const days: ActivityDayCell[] = [];
  let activeDays = 0;
  let totalActivity = 0;
  const leap = daysInMonth(input.year, 2) === 29;
  const monthLengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  for (let month = 1; month <= 12; month += 1) {
    const dim = monthLengths[month - 1]!;
    for (let day = 1; day <= dim; day += 1) {
      const dateKey = `${input.year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const future = dateKey > todayKey;
      const row = byDay.get(dateKey);
      const activityCount = row?.activityCount ?? 0;
      if (!future && activityCount > 0) activeDays += 1;
      totalActivity += activityCount;
      days.push({
        dateKey,
        year: input.year,
        month,
        day,
        intensity: activityIntensityForCount(activityCount, { future }),
        activityCount,
        completedEvaluable: row?.completedEvaluable ?? 0,
        interrupted: row?.interrupted ?? 0,
        perfect: row?.perfect ?? 0,
        distinctLines: row?.lines.size ?? 0,
        activeDurationMs: row?.activeDurationMs ?? 0,
        future,
      });
    }
  }
  return { year: input.year, days, activeDays, totalActivity };
}
