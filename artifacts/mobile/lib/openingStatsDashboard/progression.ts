/**
 * Time-series progression for the openings dashboard (PR07).
 *
 * - Days/buckets with no training → `null` rates (not 0%).
 * - Mastery curve: reconstruct from sessions/events up to each bucket end.
 * - No interpolation between empty buckets.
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
import { reconstructAdaptiveMastery } from '../openingRevision/reconstruct.ts';
import { fixedOpeningRevisionClock } from '../openingRevision/clock.ts';
import { countMasteryStatuses } from '../openingRevision/aggregates.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import {
  isEvaluableCompletedSession,
  isPerfectCompletedSession,
} from '../openingPedagogy/performanceRates.ts';
import type { OpeningStatsPeriodPreset } from './filters.ts';

export type ProgressionBucketKind = 'day' | 'week' | 'month';

export type OpeningProgressionPoint = {
  /** Bucket start ISO (UTC midnight or week/month start). */
  bucketStartIso: string;
  label: string;
  kind: ProgressionBucketKind;
  /** null when no evaluated moves in the bucket. */
  firstTryRate: number | null;
  autonomousRate: number | null;
  /**
   * Q6=B: perfect completed evaluable attempts / completed evaluable attempts
   * in the bucket. null when denominator is empty (never fake 0%).
   */
  perfectAttemptRate: number | null;
  perfectAttempts: number;
  completedEvaluableAttempts: number;
  evaluatedMoves: number;
  completedSessions: number;
  activeDurationMs: number;
  /** Mean adaptive score among evaluated lines at bucket end; null if none. */
  masteryAverage: number | null;
  masteryWithScore: number;
  /** True when the bucket had zero sessions and zero evaluated events. */
  empty: boolean;
};

function utcDayStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function addUtcDays(ms: number, days: number): number {
  return ms + days * 86_400_000;
}

function weekStartUtc(ms: number): number {
  const d = new Date(utcDayStart(ms));
  const day = d.getUTCDay(); // 0 Sun
  const diff = (day + 6) % 7; // Monday-based
  return addUtcDays(d.getTime(), -diff);
}

function monthStartUtc(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

function bucketKindForPreset(preset: OpeningStatsPeriodPreset): ProgressionBucketKind {
  if (preset === '7d' || preset === '30d') return 'day';
  if (preset === '90d') return 'week';
  return 'month';
}

function labelFor(ms: number, kind: ProgressionBucketKind): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  if (kind === 'month') return `${y}-${m}`;
  if (kind === 'week') return `${y}-${m}-${day}`;
  return `${y}-${m}-${day}`;
}

function buildBucketStarts(
  period: StatsPeriod,
  kind: ProgressionBucketKind,
  nowMs: number,
): number[] {
  let fromMs: number;
  let toMs = nowMs;
  if (period.kind === 'all') {
    fromMs = nowMs - 365 * 86_400_000;
  } else if (period.kind === 'lastDays') {
    fromMs = (period.nowMs ?? nowMs) - period.days * 86_400_000;
    toMs = period.nowMs ?? nowMs;
  } else {
    fromMs = Date.parse(period.fromIso);
    toMs = Date.parse(period.toIso);
  }
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs > toMs) return [];

  const starts: number[] = [];
  let cursor =
    kind === 'day'
      ? utcDayStart(fromMs)
      : kind === 'week'
        ? weekStartUtc(fromMs)
        : monthStartUtc(fromMs);
  const end = toMs;
  while (cursor <= end) {
    starts.push(cursor);
    if (kind === 'day') cursor = addUtcDays(cursor, 1);
    else if (kind === 'week') cursor = addUtcDays(cursor, 7);
    else {
      const d = new Date(cursor);
      cursor = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    }
  }
  return starts;
}

function bucketEnd(startMs: number, kind: ProgressionBucketKind): number {
  if (kind === 'day') return addUtcDays(startMs, 1) - 1;
  if (kind === 'week') return addUtcDays(startMs, 7) - 1;
  const d = new Date(startMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 1;
}

export function buildOpeningProgression(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  periodPreset: OpeningStatsPeriodPreset;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
  nowMs?: number;
  /** Cap mastery reconstruction samples for large histories (default every bucket). */
  masterySampleEvery?: number;
}): OpeningProgressionPoint[] {
  const nowMs = input.nowMs ?? Date.now();
  const kind = bucketKindForPreset(input.periodPreset);
  const modeSet = new Set(input.modes);
  const starts = buildBucketStarts(input.period, kind, nowMs);
  const sampleEvery = Math.max(1, input.masterySampleEvery ?? 1);

  const scopedSessions = filterSessionsByPeriod(input.sessions, input.period).filter((s) => {
    if (!modeSet.has(s.exerciseMode)) return false;
    return s.lineIds.some((pathId, i) => {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      return fileId ? input.lineKeySet.has(openingStatsLineKey(fileId, pathId)) : false;
    });
  });
  const scopedEvents = filterEventsByPeriod(input.events, input.period).filter(
    (e) =>
      modeSet.has(e.exerciseMode) &&
      input.lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );

  const points: OpeningProgressionPoint[] = [];
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i]!;
    const end = Math.min(bucketEnd(start, kind), nowMs);
    const startIso = new Date(start).toISOString();
    const endIso = new Date(end).toISOString();

    let evaluated = 0;
    let firstTry = 0;
    let autonomous = 0;
    let assisted = 0;
    let revealed = 0;
    for (const e of scopedEvents) {
      if (e.atMs < start || e.atMs > end) continue;
      if (isTechnicalOutcome(e.outcome)) continue;
      if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
      evaluated += 1;
      if (e.firstTrySuccess) firstTry += 1;
      if (e.autonomousSuccess) autonomous += 1;
      if (e.assisted) assisted += 1;
      if (e.revealed) revealed += 1;
    }
    let completedSessions = 0;
    let activeDurationMs = 0;
    let completedEvaluableAttempts = 0;
    let perfectAttempts = 0;
    const eventsBySession = new Map<string, number>();
    for (const e of scopedEvents) {
      if (e.atMs < start || e.atMs > end) continue;
      eventsBySession.set(e.sessionId, (eventsBySession.get(e.sessionId) ?? 0) + 1);
    }
    for (const s of scopedSessions) {
      const at = Date.parse(s.endedAtIso || s.startedAtIso);
      if (!Number.isFinite(at) || at < start || at > end) continue;
      activeDurationMs += Math.max(0, s.activeDurationMs);
      if (s.status === 'completed') completedSessions += 1;
      const hasPly = (eventsBySession.get(s.id) ?? 0) > 0;
      if (isEvaluableCompletedSession(s, hasPly)) {
        completedEvaluableAttempts += 1;
        if (isPerfectCompletedSession(s, hasPly)) perfectAttempts += 1;
      }
    }

    const rates = computeOpeningStatsRates({
      evaluatedMoves: evaluated,
      firstTryCorrect: firstTry,
      autonomousCorrect: autonomous,
      assistedCorrect: assisted,
      revealedCount: revealed,
    });
    const perfectAttemptRate =
      completedEvaluableAttempts > 0
        ? perfectAttempts / completedEvaluableAttempts
        : null;
    const empty =
      evaluated === 0 &&
      completedSessions === 0 &&
      activeDurationMs === 0 &&
      completedEvaluableAttempts === 0;

    let masteryAverage: number | null = null;
    let masteryWithScore = 0;
    if (!empty && i % sampleEvery === 0) {
      const upToSessions = input.sessions.filter((s) => {
        if (!modeSet.has(s.exerciseMode)) return false;
        const at = Date.parse(s.endedAtIso || s.startedAtIso);
        return Number.isFinite(at) && at <= end;
      });
      const upToEvents = input.events.filter(
        (e) => modeSet.has(e.exerciseMode) && e.atMs <= end,
      );
      const clock = fixedOpeningRevisionClock(endIso);
      const map = reconstructAdaptiveMastery({
        sessions: upToSessions,
        events: upToEvents,
        clock,
        modes: [...input.modes],
      });
      // Unified mastery: one displayed state per line (prefer fragile / low score),
      // never average Play/Recite/Review percentages into a fake third score.
      const byLine = new Map<string, OpeningAdaptiveMasteryState[]>();
      for (const state of map.values()) {
        const lk = openingStatsLineKey(state.fileId, state.pathId);
        if (!input.lineKeySet.has(lk)) continue;
        const list = byLine.get(lk) ?? [];
        list.push(state);
        byLine.set(lk, list);
      }
      const pickRank = (s: OpeningAdaptiveMasteryState) => {
        if (s.status === 'fragile') return 0;
        if (s.status === 'learning') return 1;
        if (s.status === 'mastered' || s.status === 'due') return 2;
        return 3;
      };
      const states: OpeningAdaptiveMasteryState[] = [];
      for (const rows of byLine.values()) {
        const byRev = new Map<number, OpeningAdaptiveMasteryState[]>();
        for (const r of rows) {
          const list = byRev.get(r.contentRevision) ?? [];
          list.push(r);
          byRev.set(r.contentRevision, list);
        }
        const maxRev = Math.max(...byRev.keys());
        const candidates = byRev.get(maxRev) ?? rows;
        const pick = [...candidates].sort((a, b) => {
          const ra = pickRank(a);
          const rb = pickRank(b);
          if (ra !== rb) return ra - rb;
          return (a.scorePercent ?? 101) - (b.scorePercent ?? 101);
        })[0]!;
        states.push(pick);
      }
      const counts = countMasteryStatuses(states);
      masteryWithScore = counts.withScore;
      if (counts.withScore > 0) {
        let sum = 0;
        for (const s of states) {
          if (s.scorePercent != null) sum += s.scorePercent;
        }
        masteryAverage = Math.round(sum / counts.withScore);
      }
    }

    points.push({
      bucketStartIso: startIso,
      label: labelFor(start, kind),
      kind,
      firstTryRate: empty ? null : rates.firstTryRate,
      autonomousRate: empty ? null : rates.autonomousRate,
      perfectAttemptRate: empty ? null : perfectAttemptRate,
      perfectAttempts,
      completedEvaluableAttempts,
      evaluatedMoves: evaluated,
      completedSessions,
      activeDurationMs,
      masteryAverage,
      masteryWithScore,
      empty,
    });
  }
  return points;
}
