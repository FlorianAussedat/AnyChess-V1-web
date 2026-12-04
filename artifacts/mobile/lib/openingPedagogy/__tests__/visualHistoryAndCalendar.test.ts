/**
 * Visual exercise history, repertoire insights, period comparison,
 * activity calendar, and UX thresholds.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PEDAGOGY_ACQUIRED_RCA_REQUIRED, PEDAGOGY_INDEPENDENT_GAP_MS } from '../config.ts';
import { buildVisualExerciseHistory } from '../visualExerciseHistory.ts';
import {
  buildRepertoireDiscovery,
  buildSoonAcquiredInsight,
} from '../repertoireInsights.ts';
import { buildPeriodComparison } from '../periodComparison.ts';
import { buildActivityMonth, buildActivityYear } from '../activityCalendar.ts';
import {
  ACTIVITY_INTENSITY_THRESHOLDS,
  activityIntensityForCount,
  isLowSampleFirstTry,
  isLowSamplePerfectAttempts,
  PEDAGOGY_UX_LOW_FIRST_TRY_PLIES,
  PEDAGOGY_UX_LOW_PERFECT_ATTEMPTS,
} from '../uxThresholds.ts';
import { buildPedagogyPerformance } from '../performanceRates.ts';
import type { PedagogicalLineState, PedagogicalPresentation } from '../types.ts';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';

const GAP = PEDAGOGY_INDEPENDENT_GAP_MS;
const T0 = Date.parse('2024-01-15T12:00:00.000Z');
const TZ = 'UTC';

function iso(ms: number) {
  return new Date(ms).toISOString();
}

function session(
  partial: Partial<OpeningTrainingSession> & { id: string },
): OpeningTrainingSession {
  return {
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: partial.endedAtIso ?? '2024-01-15T12:00:00.000Z',
    endedAtIso: '2024-01-15T12:00:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['path_a'],
    fileIds: ['file_a'],
    expectedUserMoves: 5,
    presentedUserMoves: 5,
    resolvedUserMoves: 5,
    firstTryCorrect: 5,
    autonomousCorrect: 5,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function perfectAt(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 60_000),
  });
}

function imperfectAt(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 60_000),
    wrongLegal: 1,
    firstTryCorrect: 4,
    autonomousCorrect: 4,
  });
}

function interruptVoluntary(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    status: 'interrupted',
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 10_000),
    presentedUserMoves: 0,
    resolvedUserMoves: 0,
    expectedUserMoves: 5,
    firstTryCorrect: 0,
    autonomousCorrect: 0,
  });
}

function interruptWithActivity(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    status: 'interrupted',
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 30_000),
    presentedUserMoves: 2,
    resolvedUserMoves: 2,
    firstTryCorrect: 1,
    autonomousCorrect: 1,
    wrongLegal: 1,
  });
}

function emptyLineMeta() {
  return new Map<
    string,
    { displayName: string; folderName: string; side: 'white' | 'black' | null }
  >();
}

function presentation(
  partial: Partial<PedagogicalPresentation> & {
    sessionId: string;
    atMs: number;
    kind: PedagogicalPresentation['kind'];
  },
): PedagogicalPresentation {
  return {
    atIso: iso(partial.atMs),
    countsAsIndependentRca: false,
    revealed: false,
    assisted: false,
    wrongLegal: false,
    completed: true,
    voluntaryInterrupt: false,
    insufficientData: false,
    ...partial,
  };
}

function lineState(
  partial: Partial<PedagogicalLineState> & {
    fileId: string;
    pathId: string;
    state: PedagogicalLineState['state'];
  },
): PedagogicalLineState {
  return {
    contentRevision: 0,
    independentRcaCount: 0,
    everAcquired: false,
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: PEDAGOGY_ACQUIRED_RCA_REQUIRED,
    ...partial,
  };
}

describe('visual exercise history', () => {
  it('fewer than 20 exercises shows only available cells (no padding)', () => {
    const sessions = Array.from({ length: 7 }, (_, i) =>
      perfectAt(`p${i}`, T0 + i * 60_000),
    );
    const hist = buildVisualExerciseHistory({
      sessions,
      events: [],
      lineMeta: emptyLineMeta(),
      limit: 20,
    });
    assert.equal(hist.total, 7);
    assert.equal(hist.cells.length, 7);
    assert.ok(hist.cells.every((c) => c.sessionId && c.outcome));
  });

  it('1 perfect of 10 completed evaluable = 10%', () => {
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 9; i += 1) {
      sessions.push(imperfectAt(`w${i}`, T0 + i * 1000));
    }
    sessions.push(perfectAt('ok', T0 + 20_000));
    const hist = buildVisualExerciseHistory({
      sessions,
      events: [],
      lineMeta: emptyLineMeta(),
    });
    assert.equal(hist.perfectCount, 1);
    assert.equal(hist.total, 10);
    assert.equal(hist.perfectRate, 0.1);
  });

  it('voluntary interrupt / non-evaluable NOT shown as failure (excluded from strip)', () => {
    const sessions = [
      perfectAt('ok1', T0),
      interruptVoluntary('int1', T0 + 1000),
      imperfectAt('bad1', T0 + 2000),
      // Truly empty / non-evaluable completed session
      session({
        id: 'empty1',
        endedAtIso: iso(T0 + 3000),
        startedAtIso: iso(T0 + 2900),
        expectedUserMoves: 0,
        presentedUserMoves: 0,
        resolvedUserMoves: 0,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
      }),
      // Play without ply detail → insufficient-data (non-evaluable)
      session({
        id: 'play-no-ply',
        exerciseMode: 'play',
        endedAtIso: iso(T0 + 4000),
        startedAtIso: iso(T0 + 3900),
      }),
    ];
    const hist = buildVisualExerciseHistory({
      sessions,
      events: [],
      lineMeta: emptyLineMeta(),
    });
    assert.equal(hist.total, 2);
    assert.deepEqual(
      hist.cells.map((c) => c.sessionId),
      ['ok1', 'bad1'],
    );
    assert.ok(!hist.cells.some((c) => c.sessionId === 'int1'));
    assert.ok(!hist.cells.some((c) => c.sessionId === 'empty1'));
    assert.ok(!hist.cells.some((c) => c.sessionId === 'play-no-ply'));
    assert.ok(hist.cells.every((c) => ['perfect','corrected','assisted','revealed'].includes(c.outcome)));
  });

  it('perfect rate uses same helpers as performance (Q6=B)', () => {
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 9; i += 1) {
      sessions.push(imperfectAt(`w${i}`, T0 + i * 1000));
    }
    sessions.push(perfectAt('ok', T0 + 20_000));
    sessions.push(interruptVoluntary('skip', T0 + 30_000));

    const hist = buildVisualExerciseHistory({
      sessions,
      events: [],
      lineMeta: emptyLineMeta(),
    });
    const perf = buildPedagogyPerformance({ sessions, events: [] });

    assert.equal(hist.perfectCount, perf.perfectAttempts);
    assert.equal(hist.total, perf.completedEvaluableAttempts);
    assert.equal(hist.perfectRate, perf.perfectAttemptRate.rate);
    assert.equal(hist.perfectRate, 0.1);
  });

  it('keeps only the most recent limit cells', () => {
    const sessions = Array.from({ length: 25 }, (_, i) =>
      perfectAt(`s${String(i).padStart(2, '0')}`, T0 + i * 60_000),
    );
    const hist = buildVisualExerciseHistory({
      sessions,
      events: [],
      lineMeta: emptyLineMeta(),
      limit: 20,
    });
    assert.equal(hist.cells.length, 20);
    assert.equal(hist.cells[0]!.sessionId, 's05');
    assert.equal(hist.cells[19]!.sessionId, 's24');
  });
});

describe('repertoire discovery', () => {
  it('unworked imported lines are not discovered', () => {
    const states = [
      lineState({
        fileId: 'f1',
        pathId: 'imported',
        state: 'unworked',
        presentations: [],
      }),
      lineState({
        fileId: 'f2',
        pathId: 'ignored-only',
        state: 'unworked',
        presentations: [
          presentation({
            sessionId: 'i1',
            atMs: T0,
            kind: 'ignored',
            voluntaryInterrupt: true,
            completed: false,
          }),
        ],
      }),
    ];
    const d = buildRepertoireDiscovery(states);
    assert.equal(d.total, 2);
    assert.equal(d.discovered, 0);
    assert.equal(d.discoveredPercent, 0);
  });

  it('line with exploitable presentation is discovered', () => {
    const states = [
      lineState({
        fileId: 'f1',
        pathId: 'worked',
        state: 'unworked',
        presentations: [
          presentation({
            sessionId: 'n1',
            atMs: T0,
            kind: 'neutral',
          }),
        ],
      }),
    ];
    const d = buildRepertoireDiscovery(states);
    assert.equal(d.discovered, 1);
    assert.equal(d.discoveredPercent, 100);
  });

  it('limitedHistoricalData counts as discovered', () => {
    const states = [
      lineState({
        fileId: 'f1',
        pathId: 'legacy',
        state: 'unworked',
        limitedHistoricalData: true,
        presentations: [],
      }),
      lineState({
        fileId: 'f2',
        pathId: 'learning-legacy',
        state: 'learning',
        limitedHistoricalData: true,
        presentations: [],
      }),
    ];
    const d = buildRepertoireDiscovery(states);
    assert.equal(d.discovered, 2);
    assert.equal(d.acquired, 0);
  });
});

describe('soon-acquired insight', () => {
  it('learning with exactly 2/3 independent RCAs; waiting gap vs eligibleNow', () => {
    const lastRcaMs = T0;
    const nowWaiting = lastRcaMs + GAP - 60_000;
    const nowEligible = lastRcaMs + GAP + 60_000;

    const learningAlmost = lineState({
      fileId: 'f1',
      pathId: 'almost',
      state: 'learning',
      independentRcaCount: PEDAGOGY_ACQUIRED_RCA_REQUIRED - 1,
      independentRcaNeeded: PEDAGOGY_ACQUIRED_RCA_REQUIRED,
      presentations: [
        presentation({
          sessionId: 'r1',
          atMs: lastRcaMs - GAP,
          kind: 'rca',
          countsAsIndependentRca: true,
        }),
        presentation({
          sessionId: 'r2',
          atMs: lastRcaMs,
          kind: 'rca',
          countsAsIndependentRca: true,
        }),
      ],
    });

    const waiting = buildSoonAcquiredInsight([learningAlmost], nowWaiting);
    assert.equal(waiting.total, 1);
    assert.equal(waiting.waitingGap, 1);
    assert.equal(waiting.eligibleNow, 0);
    assert.equal(waiting.lines[0]!.eligibleNow, false);
    assert.ok(waiting.lines[0]!.nextIndependentEligibleAtIso);

    const eligible = buildSoonAcquiredInsight([learningAlmost], nowEligible);
    assert.equal(eligible.total, 1);
    assert.equal(eligible.eligibleNow, 1);
    assert.equal(eligible.waitingGap, 0);
    assert.equal(eligible.lines[0]!.eligibleNow, true);
  });

  it('consolidate lines are NOT counted as soon-acquired', () => {
    const consolidate = lineState({
      fileId: 'f1',
      pathId: 'cons',
      state: 'consolidate',
      everAcquired: true,
      independentRcaCount: 2,
      presentations: [
        presentation({
          sessionId: 'r2',
          atMs: T0,
          kind: 'rca',
          countsAsIndependentRca: true,
        }),
      ],
    });
    const insight = buildSoonAcquiredInsight([consolidate], T0 + GAP * 2);
    assert.equal(insight.total, 0);
    assert.equal(insight.lines.length, 0);
  });

  it('acquired line should NOT show soon-acquired', () => {
    const acquired = lineState({
      fileId: 'f1',
      pathId: 'acq',
      state: 'acquired',
      everAcquired: true,
      independentRcaCount: 3,
      presentations: [
        presentation({
          sessionId: 'r3',
          atMs: T0,
          kind: 'rca',
          countsAsIndependentRca: true,
        }),
      ],
    });
    const learningOne = lineState({
      fileId: 'f2',
      pathId: 'one',
      state: 'learning',
      independentRcaCount: 1,
      presentations: [
        presentation({
          sessionId: 'r1',
          atMs: T0,
          kind: 'rca',
          countsAsIndependentRca: true,
        }),
      ],
    });
    const insight = buildSoonAcquiredInsight([acquired, learningOne], T0 + GAP * 2);
    assert.equal(insight.total, 0);
  });
});

describe('period comparison', () => {
  it('7d vs previous 7d with absolute percentage-point deltas (50%→60% = +10)', () => {
    const nowMs = Date.parse('2024-03-20T12:00:00.000Z');
    const day = 86_400_000;

    // Previous 7d window: [now-14d, now-7d] — 2 perfect of 4 = 50%
    const previousSessions = [
      perfectAt('p1', nowMs - 13 * day),
      imperfectAt('i1', nowMs - 12 * day),
      perfectAt('p2', nowMs - 11 * day),
      imperfectAt('i2', nowMs - 10 * day),
    ];
    // Current 7d: [now-7d, now] — 3 perfect of 5 = 60%
    const currentSessions = [
      perfectAt('c1', nowMs - 6 * day),
      perfectAt('c2', nowMs - 5 * day),
      perfectAt('c3', nowMs - 4 * day),
      imperfectAt('c4', nowMs - 3 * day),
      imperfectAt('c5', nowMs - 2 * day),
    ];

    const cmp = buildPeriodComparison({
      sessions: [...previousSessions, ...currentSessions],
      events: [],
      period: { kind: 'lastDays', days: 7, nowMs },
    });

    assert.equal(cmp.comparable, true);
    assert.equal(cmp.reason, 'ok');
    assert.ok(cmp.previous);
    assert.equal(cmp.previous!.perfectAttemptRate.rate, 0.5);
    assert.equal(cmp.current.perfectAttemptRate.rate, 0.6);
    assert.equal(cmp.perfectDeltaPoints, 10);
    assert.equal(cmp.completedDelta, 1);
  });

  it('all-time has no comparison', () => {
    const cmp = buildPeriodComparison({
      sessions: [perfectAt('a', T0)],
      events: [],
      period: { kind: 'all' },
    });
    assert.equal(cmp.comparable, false);
    assert.equal(cmp.reason, 'all-time');
    assert.equal(cmp.previous, null);
    assert.equal(cmp.perfectDeltaPoints, null);
  });

  it('zero previous data → insufficient', () => {
    const nowMs = Date.parse('2024-03-20T12:00:00.000Z');
    const day = 86_400_000;
    const cmp = buildPeriodComparison({
      sessions: [
        perfectAt('only-current', nowMs - 2 * day),
        imperfectAt('also-current', nowMs - day),
      ],
      events: [],
      period: { kind: 'lastDays', days: 7, nowMs },
    });
    assert.equal(cmp.comparable, false);
    assert.equal(cmp.reason, 'insufficient-previous');
    assert.ok(cmp.previous);
    assert.equal(cmp.perfectDeltaPoints, null);
  });
});

describe('activity calendar month', () => {
  it('intensity by volume not success', () => {
    const nowMs = Date.parse('2024-06-15T12:00:00.000Z');
    // Day 1: one perfect session → low volume
    // Day 2: twelve imperfect sessions → high intensity despite no perfects
    const sessions: OpeningTrainingSession[] = [
      perfectAt('solo', Date.parse('2024-06-01T10:00:00.000Z')),
    ];
    for (let i = 0; i < 12; i += 1) {
      sessions.push(
        imperfectAt(`vol${i}`, Date.parse('2024-06-02T08:00:00.000Z') + i * 60_000),
      );
    }
    const month = buildActivityMonth({
      sessions,
      events: [],
      year: 2024,
      month: 6,
      nowMs,
      timeZone: TZ,
    });
    const d1 = month.days.find((d) => d.day === 1)!;
    const d2 = month.days.find((d) => d.day === 2)!;
    assert.equal(d1.activityCount, 1);
    assert.equal(d1.perfect, 1);
    assert.equal(d1.intensity, 'low');
    assert.equal(d2.activityCount, 12);
    assert.equal(d2.perfect, 0);
    assert.equal(d2.intensity, 'high');
    assert.ok(d2.intensity !== 'none');
    assert.notEqual(d1.intensity, d2.intensity);
  });

  it('future days are distinct', () => {
    const nowMs = Date.parse('2024-06-10T12:00:00.000Z');
    const month = buildActivityMonth({
      sessions: [],
      events: [],
      year: 2024,
      month: 6,
      nowMs,
      timeZone: TZ,
    });
    const past = month.days.find((d) => d.day === 9)!;
    const today = month.days.find((d) => d.day === 10)!;
    const future = month.days.find((d) => d.day === 11)!;
    assert.equal(past.future, false);
    assert.equal(today.future, false);
    assert.equal(future.future, true);
    assert.equal(future.intensity, 'future');
    assert.notEqual(past.intensity, 'future');
  });

  it('leap year February has 29 days', () => {
    const month = buildActivityMonth({
      sessions: [],
      events: [],
      year: 2024,
      month: 2,
      nowMs: Date.parse('2024-03-01T12:00:00.000Z'),
      timeZone: TZ,
    });
    assert.equal(month.days.length, 29);
    assert.equal(month.days[28]!.dateKey, '2024-02-29');
  });

  it('duplicate sessions are deduped', () => {
    const at = Date.parse('2024-06-05T10:00:00.000Z');
    const dup = perfectAt('same', at);
    const month = buildActivityMonth({
      sessions: [dup, { ...dup }, { ...dup }],
      events: [],
      year: 2024,
      month: 6,
      nowMs: Date.parse('2024-06-20T12:00:00.000Z'),
      timeZone: TZ,
    });
    const day = month.days.find((d) => d.day === 5)!;
    assert.equal(day.activityCount, 1);
    assert.equal(day.perfect, 1);
    assert.equal(month.totalActivity, 1);
  });

  it('interrupted-with-activity counts toward volume but not as perfect', () => {
    const at = Date.parse('2024-06-07T10:00:00.000Z');
    const month = buildActivityMonth({
      sessions: [
        interruptWithActivity('int-act', at),
        interruptVoluntary('int-empty', at + 60_000),
        perfectAt('ok', at + 120_000),
      ],
      events: [],
      year: 2024,
      month: 6,
      nowMs: Date.parse('2024-06-20T12:00:00.000Z'),
      timeZone: TZ,
    });
    const day = month.days.find((d) => d.day === 7)!;
    assert.equal(day.activityCount, 2); // interrupted-with-activity + perfect
    assert.equal(day.completedEvaluable, 1);
    assert.equal(day.perfect, 1);
    assert.ok(day.activityCount > day.perfect);
  });
});

describe('activity calendar year', () => {
  it('builds 365 days for a non-leap year', () => {
    const year = buildActivityYear({
      sessions: [],
      events: [],
      year: 2023,
      nowMs: Date.parse('2024-01-01T12:00:00.000Z'),
      timeZone: TZ,
    });
    assert.equal(year.days.length, 365);
  });

  it('builds 366 days for a leap year', () => {
    const year = buildActivityYear({
      sessions: [],
      events: [],
      year: 2024,
      nowMs: Date.parse('2025-01-01T12:00:00.000Z'),
      timeZone: TZ,
    });
    assert.equal(year.days.length, 366);
    assert.ok(year.days.some((d) => d.dateKey === '2024-02-29'));
  });
});

describe('UX thresholds', () => {
  it('low sample flags for <10 perfect denom and <30 first-try denom', () => {
    assert.equal(PEDAGOGY_UX_LOW_PERFECT_ATTEMPTS, 10);
    assert.equal(PEDAGOGY_UX_LOW_FIRST_TRY_PLIES, 30);

    assert.equal(isLowSamplePerfectAttempts(0), false);
    assert.equal(isLowSamplePerfectAttempts(1), true);
    assert.equal(isLowSamplePerfectAttempts(9), true);
    assert.equal(isLowSamplePerfectAttempts(10), false);
    assert.equal(isLowSamplePerfectAttempts(50), false);

    assert.equal(isLowSampleFirstTry(0), false);
    assert.equal(isLowSampleFirstTry(1), true);
    assert.equal(isLowSampleFirstTry(29), true);
    assert.equal(isLowSampleFirstTry(30), false);
    assert.equal(isLowSampleFirstTry(100), false);
  });

  it('activity intensity buckets are volume-based', () => {
    assert.equal(activityIntensityForCount(0), 'none');
    assert.equal(activityIntensityForCount(1), 'low');
    assert.equal(
      activityIntensityForCount(ACTIVITY_INTENSITY_THRESHOLDS.mid - 1),
      'low',
    );
    assert.equal(activityIntensityForCount(ACTIVITY_INTENSITY_THRESHOLDS.mid), 'mid');
    assert.equal(activityIntensityForCount(ACTIVITY_INTENSITY_THRESHOLDS.high), 'high');
    assert.equal(activityIntensityForCount(ACTIVITY_INTENSITY_THRESHOLDS.max), 'max');
    assert.equal(activityIntensityForCount(0, { future: true }), 'future');
    assert.equal(activityIntensityForCount(99, { future: true }), 'future');
  });
});
