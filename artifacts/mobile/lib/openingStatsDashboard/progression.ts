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
import { computeOpeningStatsRates, isTechnicalOutcome } from '../openingStats/rates.ts';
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
  expandExerciseAttempts,
  firstEvaluablePlyEvents,
} from '../openingPedagogy/exerciseAttempts.ts';
import type { OpeningStatsPeriodPreset } from './filters.ts';

export type ProgressionBucketKind = 'day' | 'week' | 'month';

export type OpeningProgressionPoint = {
  /** Bucket start ISO. */
  bucketStartIso: string;
  /** Local-calendar label (YYYY-MM-DD / week start / YYYY-MM). */
  label: string;
  kind: ProgressionBucketKind;
  /** null when no evaluated moves in the bucket. */
  firstTryRate: number | null;
  firstTryNumerator: number;
  firstTryDenominator: number;
  autonomousRate: number | null;
  /**
   * Perfect completed evaluable attempts / completed evaluable attempts
   * in the bucket. null when denominator is empty (never fake 0%).
   */
  perfectAttemptRate: number | null;
  perfectAttempts: number;
  correctedAttempts: number;
  assistedAttempts: number;
  revealedAttempts: number;
  completedEvaluableAttempts: number;
  evaluatedMoves: number;
  completedSessions: number;
  /** Sessions with activity including interrupted-with-moves. */
  activitySessions: number;
  interruptedSessions: number;
  activeDurationMs: number;
  /** Mean adaptive score among evaluated lines at bucket end; null if none. */
  masteryAverage: number | null;
  masteryWithScore: number;
  /** True when the bucket had zero sessions and zero evaluated events. */
  empty: boolean;
};

function localDateParts(ms: number): { y: number; m: number; d: number } {
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
}

function localDayStart(ms: number): number {
  const { y, m, d } = localDateParts(ms);
  return new Date(y, m, d).getTime();
}

function addLocalDays(ms: number, days: number): number {
  const { y, m, d } = localDateParts(ms);
  return new Date(y, m, d + days).getTime();
}

function weekStartLocal(ms: number): number {
  const start = localDayStart(ms);
  const day = new Date(start).getDay(); // 0 Sun
  const diff = (day + 6) % 7; // Monday-based
  return addLocalDays(start, -diff);
}

function monthStartLocal(ms: number): number {
  const { y, m } = localDateParts(ms);
  return new Date(y, m, 1).getTime();
}

function bucketKindForPreset(preset: OpeningStatsPeriodPreset): ProgressionBucketKind {
  if (preset === '7d' || preset === '30d') return 'day';
  if (preset === '90d') return 'week';
  return 'month';
}

function labelFor(ms: number, kind: ProgressionBucketKind): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (kind === 'month') return `${y}-${m}`;
  if (kind === 'week') return `${y}-${m}-${day}`;
  return `${y}-${m}-${day}`;
}

function buildBucketStarts(
  period: StatsPeriod,
  kind: ProgressionBucketKind,
  nowMs: number,
  earliestMs: number,
): number[] {
  let fromMs: number;
  let toMs = nowMs;
  if (period.kind === 'all') {
    fromMs = earliestMs;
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
      ? localDayStart(fromMs)
      : kind === 'week'
        ? weekStartLocal(fromMs)
        : monthStartLocal(fromMs);
  const end = toMs;
  while (cursor <= end) {
    starts.push(cursor);
    if (kind === 'day') cursor = addLocalDays(cursor, 1);
    else if (kind === 'week') cursor = addLocalDays(cursor, 7);
    else {
      const d = new Date(cursor);
      cursor = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    }
  }
  return starts;
}

function bucketEnd(startMs: number, kind: ProgressionBucketKind): number {
  if (kind === 'day') return addLocalDays(startMs, 1) - 1;
  if (kind === 'week') return addLocalDays(startMs, 7) - 1;
  const d = new Date(startMs);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1;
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

  let earliest = nowMs;
  for (const session of scopedSessions) {
    const at = Date.parse(session.endedAtIso || session.startedAtIso);
    if (Number.isFinite(at)) earliest = Math.min(earliest, at);
  }
  for (const event of scopedEvents) earliest = Math.min(earliest, event.atMs);
  const starts = buildBucketStarts(input.period, kind, nowMs, earliest);
  const firstEvents = firstEvaluablePlyEvents(scopedEvents);
  const attempts = expandExerciseAttempts({
    sessions: scopedSessions,
    events: scopedEvents,
    modes: input.modes,
    lineKeySet: input.lineKeySet,
  });
  const points: OpeningProgressionPoint[] = [];
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i]!;
    const end = Math.min(bucketEnd(start, kind), nowMs);
    const startIso = new Date(start).toISOString();
    const endIso = new Date(end).toISOString();

    const bucketEvents = scopedEvents.filter((e) => e.atMs >= start && e.atMs <= end);
    const bucketFirstEvents = firstEvents.filter((event) => event.atMs >= start && event.atMs <= end);
    const firstTry = {
      numerator: bucketFirstEvents.reduce((count, event) => count + Number(event.firstTrySuccess), 0),
      denominator: bucketFirstEvents.length,
    };
    let autonomous = 0;
    let assisted = 0;
    let revealed = 0;
    const seenAuto = new Set<string>();
    for (const e of bucketEvents) {
      if (isTechnicalOutcome(e.outcome)) continue;
      if (e.assisted) assisted += 1;
      if (e.revealed) revealed += 1;
      const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
      if (e.autonomousSuccess && !seenAuto.has(plyKey)) {
        seenAuto.add(plyKey);
        autonomous += 1;
      }
    }
    const evaluated = firstTry.denominator;
    let completedSessions = 0;
    let activitySessions = 0;
    let interruptedSessions = 0;
    let activeDurationMs = 0;
    const eventsBySession = new Map<string, number>();
    for (const e of bucketEvents) {
      eventsBySession.set(e.sessionId, (eventsBySession.get(e.sessionId) ?? 0) + 1);
    }
    for (const s of scopedSessions) {
      const at = Date.parse(s.endedAtIso || s.startedAtIso);
      if (!Number.isFinite(at) || at < start || at > end) continue;
      activeDurationMs += Math.max(0, s.activeDurationMs);
      const hasPly = (eventsBySession.get(s.id) ?? 0) > 0;
      const hasActivity =
        s.status === 'completed' ||
        s.presentedUserMoves > 0 ||
        s.resolvedUserMoves > 0 ||
        s.wrongLegal > 0 ||
        hasPly;
      if (hasActivity) activitySessions += 1;
      if (s.status === 'completed') completedSessions += 1;
      if (s.status === 'interrupted') interruptedSessions += 1;
    }

    const bucketAttempts = attempts.filter((attempt) => {
      const at = Date.parse(attempt.atIso);
      return at >= start && at <= end;
    });
    let completedEvaluableAttempts = 0;
    let perfectAttempts = 0;
    let correctedAttempts = 0;
    let assistedAttempts = 0;
    let revealedAttempts = 0;
    for (const a of bucketAttempts) {
      if (!a.evaluableCompleted || !a.resultCategory) continue;
      completedEvaluableAttempts += 1;
      if (a.resultCategory === 'perfect') perfectAttempts += 1;
      else if (a.resultCategory === 'corrected') correctedAttempts += 1;
      else if (a.resultCategory === 'assisted') assistedAttempts += 1;
      else if (a.resultCategory === 'revealed') revealedAttempts += 1;
    }

    const rates = computeOpeningStatsRates({
      evaluatedMoves: evaluated,
      firstTryCorrect: firstTry.numerator,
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
      activitySessions === 0 &&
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
      firstTryNumerator: firstTry.numerator,
      firstTryDenominator: firstTry.denominator,
      autonomousRate: empty ? null : rates.autonomousRate,
      perfectAttemptRate: empty ? null : perfectAttemptRate,
      perfectAttempts,
      correctedAttempts,
      assistedAttempts,
      revealedAttempts,
      completedEvaluableAttempts,
      evaluatedMoves: evaluated,
      completedSessions,
      activitySessions,
      interruptedSessions,
      activeDurationMs,
      masteryAverage,
      masteryWithScore,
      empty,
    });
  }
  return points;
}
