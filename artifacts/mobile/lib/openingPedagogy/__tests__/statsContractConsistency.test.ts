/**
 * Cross-screen statistical contract: same period + scope → same first-try.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';
import { aggregateLineModeStats } from '../../openingStats/aggregate.ts';
import { buildOpeningStatsOverview } from '../../openingStatsDashboard/overview.ts';
import { buildOpeningProgression } from '../../openingStatsDashboard/progression.ts';
import { firstTryCountsFromEvents } from '../exerciseAttempts.ts';
import { buildPedagogyPerformance } from '../performanceRates.ts';
import { buildModalityPerformance } from '../modalityPerformance.ts';
import { buildAttemptDetail } from '../attemptErrors.ts';
import { buildActivityMonth } from '../activityCalendar.ts';

function session(
  partial: Partial<OpeningTrainingSession> & Pick<OpeningTrainingSession, 'id'>,
): OpeningTrainingSession {
  return {
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-01T10:00:00.000Z',
    endedAtIso: '2026-12-01T10:05:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['path-a'],
    fileIds: ['file-a'],
    expectedUserMoves: 10,
    presentedUserMoves: 10,
    resolvedUserMoves: 10,
    firstTryCorrect: 9,
    autonomousCorrect: 9,
    assistedCorrect: 0,
    wrongLegal: 1,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function plyEvent(
  partial: Partial<OpeningMoveAttemptEvent> &
    Pick<OpeningMoveAttemptEvent, 'id' | 'sessionId' | 'plyIndex' | 'firstTrySuccess'>,
): OpeningMoveAttemptEvent {
  return {
    line: {
      fileId: 'file-a',
      pathId: 'path-a',
      contentRevision: 1,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    fenBefore: null,
    expectedSan: 'e5',
    proposedSan: partial.firstTrySuccess ? 'e5' : 'c5',
    attemptsOnPly: 1,
    wrongCountOnPly: partial.firstTrySuccess ? 0 : 1,
    autonomousSuccess: partial.firstTrySuccess,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    outcome: partial.firstTrySuccess ? 'correct-first-try' : 'wrong-legal',
    atMs: partial.plyIndex * 1000,
    atIso: `2026-12-01T10:0${Math.min(9, partial.plyIndex)}:00.000Z`,
    ...partial,
  };
}

describe('stats contract consistency', () => {
  it('reconciles known and historical moves when session dates fall outside the event period', () => {
    const play = plyEvent({ id: 'a', sessionId: 'outside', exerciseMode: 'play', plyIndex: 0, firstTrySuccess: false });
    const events = [play,
      { ...play, id: 'b', exerciseMode: 'review' as const, firstTrySuccess: true },
      plyEvent({ id: 'c', sessionId: 'older', exerciseMode: 'review', plyIndex: 0, firstTrySuccess: true }),
      plyEvent({ id: 'd', sessionId: 'recite', plyIndex: 0, firstTrySuccess: true }),
    ];
    const result = buildModalityPerformance({ sessions: [], events });
    assert.equal(result.withBoard.firstTryRate.numerator, 0);
    assert.equal(result.withBoard.firstTryRate.denominator, 1);
    assert.equal(result.withoutBoard.firstTryRate.denominator, 1);
    assert.equal(result.unclassifiedMoves, 1);
    assert.equal(firstTryCountsFromEvents(events).denominator, 3);
  });

  it('isolates a line within a multi-line session and counts both wrong moves on one position', () => {
    const row = session({ id: 'multi', lineIds: ['path-a', 'path-b'], fileIds: ['file-a'], wrongLegal: 6 });
    const wrong = plyEvent({ id: 'a', sessionId: 'multi', plyIndex: 0, firstTrySuccess: false });
    const events = [wrong, { ...wrong, id: 'b' }, {
      ...wrong, id: 'c', line: { ...wrong.line, pathId: 'path-b' }, outcome: 'revealed' as const, revealed: true,
    }];
    const detail = buildAttemptDetail({ session: row, events, fileId: 'file-a', pathId: 'path-a' });
    assert.equal(detail?.wrongLegal, 2);
    assert.equal(detail?.errors.length, 1);
    assert.equal(detail?.errors[0].wrongCountOnPly, 2);
    assert.equal(detail?.revealedCount, 0);
    assert.equal(detail?.firstTryDenominator, 1);
  });

  it('shows the full solution separately from revealed moves and classifies the exercise as revealed', () => {
    const input = session({ id: 'full-solution', exerciseMode: 'play', fullSolutionRequested: true, revealedCount: 1 });
    const wrong = plyEvent({ id: 'miss', sessionId: input.id, exerciseMode: 'play', plyIndex: 0, firstTrySuccess: false });
    const detail = buildAttemptDetail({ session: input, events: [wrong], fileId: 'file-a', pathId: 'path-a' });
    assert.equal(detail?.resultCategory, 'revealed');
    assert.equal(detail?.revealedCount, 0);
    assert.equal(detail?.fullSolutionRequested, true);
  });

  it('54/63 first-try matches across pedagogy, aggregate, overview', () => {
    // 63 unique plies, 54 first-try success; plus duplicate events on 10 plies
    // that must NOT inflate the denominator.
    const sessions = [session({ id: 's1', firstTryCorrect: 54, presentedUserMoves: 63 })];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 63; i += 1) {
      events.push(
        plyEvent({
          id: `e-${i}`,
          sessionId: 's1',
          plyIndex: i,
          firstTrySuccess: i < 54,
        }),
      );
    }
    // Duplicate wrong-then-retry events on early plies (Recite-style).
    for (let i = 0; i < 10; i += 1) {
      events.push(
        plyEvent({
          id: `dup-${i}`,
          sessionId: 's1',
          plyIndex: i,
          firstTrySuccess: false,
          atMs: i * 1000 + 50,
          atIso: `2026-12-01T10:0${i}:30.000Z`,
          outcome: 'correct-after-error',
        }),
      );
    }

    const sot = firstTryCountsFromEvents(events);
    assert.equal(sot.denominator, 63);
    assert.equal(sot.numerator, 54);

    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.firstTryRate.denominator, 63);
    assert.equal(perf.firstTryRate.numerator, 54);

    const agg = aggregateLineModeStats(sessions, events, {
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.equal(agg[0]!.movesWorked, 63);
    assert.equal(agg[0]!.firstTryCorrect, 54);

    const overview = buildOpeningStatsOverview({
      lines: [
        {
          fileId: 'file-a',
          pathId: 'path-a',
          displayName: 'A',
          folderId: 'f',
          folderName: 'F',
          side: 'white',
          contentRevision: 1,
          pathSans: [],
          favorite: false,
          tags: [],
        },
      ],
      sessions,
      events,
      masteryStates: [],
      period: { kind: 'all' },
    });
    assert.equal(overview.evaluatedMoves, 63);
    assert.equal(overview.firstTryRate, 54 / 63);
  });

  it('interrupted with plies do not inflate unaided/perfect denominators', () => {
    const sessions = [
      session({
        id: 'ok',
        wrongLegal: 0,
        firstTryCorrect: 5,
        presentedUserMoves: 5,
        resolvedUserMoves: 5,
        expectedUserMoves: 5,
        autonomousCorrect: 5,
      }),
      session({
        id: 'intr',
        status: 'interrupted',
        wrongLegal: 1,
        firstTryCorrect: 2,
        presentedUserMoves: 3,
        resolvedUserMoves: 2,
        expectedUserMoves: 5,
        endedAtIso: '2026-12-01T11:00:00.000Z',
      }),
    ];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 5; i += 1) {
      events.push(
        plyEvent({ id: `ok-${i}`, sessionId: 'ok', plyIndex: i, firstTrySuccess: true }),
      );
    }
    for (let i = 0; i < 3; i += 1) {
      events.push(
        plyEvent({
          id: `intr-${i}`,
          sessionId: 'intr',
          plyIndex: i,
          firstTrySuccess: i > 0,
          atIso: `2026-12-01T11:0${i}:00.000Z`,
          atMs: 10_000 + i,
        }),
      );
    }
    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.completedEvaluableAttempts, 1);
    assert.equal(perf.perfectAttempts, 1);
    assert.equal(perf.interruptedSessions, 1);
    assert.equal(perf.firstTryRate.denominator, 8);
  });

  it('counts one multi-line session and two completed attempts in the calendar', () => {
    // Each line is one user ply long — do not keep session expected=10 with a
    // single event (Lot 12D / 13C bis completeness guard → incomplete).
    const sessionRow = session({
      id: 'multi',
      lineIds: ['path-a', 'path-b'],
      fileIds: ['file-a', 'file-b'],
      expectedUserMoves: 2,
      presentedUserMoves: 2,
      resolvedUserMoves: 2,
      firstTryCorrect: 2,
      autonomousCorrect: 2,
      wrongLegal: 0,
    });
    const a = plyEvent({ id: 'a', sessionId: 'multi', plyIndex: 0, firstTrySuccess: true });
    const b = plyEvent({
      id: 'b', sessionId: 'multi', plyIndex: 0, firstTrySuccess: true,
      line: { ...a.line, fileId: 'file-b', pathId: 'path-b' },
    });
    const calendar = buildActivityMonth({
      sessions: [sessionRow], events: [a, b], year: 2026, month: 12,
      nowMs: Date.parse('2026-12-05T10:00:00Z'), timeZone: 'UTC',
    });
    assert.equal(calendar.days[0].activityCount, 1);
    assert.equal(calendar.days[0].attempts, 2);
    assert.equal(calendar.days[0].completedEvaluable, 2);
    assert.equal(calendar.days[0].distinctLines, 2);
    assert.equal(calendar.days[0].activeDurationMs, sessionRow.activeDurationMs);
  });

  it('assigns retries crossing midnight to the first presentation bucket', () => {
    const before = new Date(2026, 11, 1, 23, 59).getTime();
    const after = new Date(2026, 11, 2, 0, 1).getTime();
    const base = plyEvent({
      id: 'first', sessionId: 'cross', plyIndex: 0, firstTrySuccess: false,
      atMs: before, atIso: new Date(before).toISOString(),
    });
    const timeline = buildOpeningProgression({
      sessions: [], events: [base, {
        ...base, id: 'retry', outcome: 'correct-after-error', atMs: after, atIso: new Date(after).toISOString(),
      }],
      period: { kind: 'lastDays', days: 7, nowMs: after + 1000 },
      periodPreset: '7d', modes: ['recite-line'],
      lineKeySet: new Set(['file-a:path-a']), nowMs: after + 1000,
    });
    assert.equal(timeline.reduce((count, point) => count + point.firstTryDenominator, 0), 1);
    assert.equal(timeline.find((point) => point.label === '2026-12-01')?.firstTryRate, 0);
    assert.equal(timeline.find((point) => point.label === '2026-12-02')?.firstTryRate, null);
  });

  it('progression first-try uses ply dedupe in local buckets', () => {
    const nowMs = Date.now();
    // Stay strictly in the past relative to now (noon can be in the future).
    const baseMs = nowMs - 60 * 60_000;
    const atIso = new Date(baseMs).toISOString();
    const sessions = [
      session({
        id: 's1',
        startedAtIso: atIso,
        endedAtIso: atIso,
      }),
    ];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      events.push(
        plyEvent({
          id: `e-${i}`,
          sessionId: 's1',
          plyIndex: i,
          firstTrySuccess: i !== 3,
          atMs: baseMs + i * 1000,
          atIso: new Date(baseMs + i * 1000).toISOString(),
        }),
      );
      events.push(
        plyEvent({
          id: `dup-${i}`,
          sessionId: 's1',
          plyIndex: i,
          firstTrySuccess: false,
          atMs: baseMs + i * 1000 + 10,
          atIso: new Date(baseMs + i * 1000 + 10).toISOString(),
          outcome: 'correct-after-error',
        }),
      );
    }
    const points = buildOpeningProgression({
      sessions,
      events,
      period: { kind: 'lastDays', days: 7, nowMs },
      periodPreset: '7d',
      modes: ['recite-line'],
      lineKeySet: new Set(['file-a:path-a']),
      nowMs,
    });
    const active = points.filter((p) => !p.empty);
    assert.ok(active.length >= 1);
    const day = active.find((p) => p.firstTryDenominator > 0);
    assert.ok(day);
    assert.equal(day!.firstTryDenominator, 10);
    assert.equal(day!.firstTryNumerator, 9);
  });
});
