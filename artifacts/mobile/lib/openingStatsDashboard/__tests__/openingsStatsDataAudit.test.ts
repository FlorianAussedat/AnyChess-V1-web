/**
 * Audit regressions for openings stats data reliability (0.0.8).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyOpeningOutcome,
  emptyAdaptiveState,
  qualifyOpeningSession,
  computeMasteryScorePercent,
  fixedOpeningRevisionClock,
} from '../../openingRevision/index.ts';
import type { OpeningTrainingSession, OpeningMoveAttemptEvent } from '../../openingStats/types.ts';
import {
  boardPresenceForExerciseMode,
  exerciseModeForTrainingLaunch,
} from '../../openingStats/boardPresence.ts';
import { buildOpeningStatsOverview } from '../overview.ts';
import { buildBoardBlindComparison } from '../boardBlindComparison.ts';
import { buildFrequentErrorCandidates } from '../frequentErrorCandidates.ts';
import { computeOpeningStatsRates } from '../../openingStats/rates.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function session(partial: Partial<OpeningTrainingSession>): OpeningTrainingSession {
  return {
    id: 's1',
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2024-06-01T10:00:00.000Z',
    endedAtIso: '2024-06-01T10:05:00.000Z',
    activeDurationMs: 300_000,
    lineIds: ['p1'],
    fileIds: ['f1'],
    expectedUserMoves: 10,
    presentedUserMoves: 10,
    resolvedUserMoves: 10,
    firstTryCorrect: 10,
    autonomousCorrect: 10,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function event(partial: Partial<OpeningMoveAttemptEvent>): OpeningMoveAttemptEvent {
  return {
    id: 'e1',
    sessionId: 's1',
    line: {
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'play',
    trainingSide: 'white',
    plyIndex: 0,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: null,
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    outcome: 'correct-first-try',
    atMs: Date.parse('2024-06-01T10:01:00.000Z'),
    atIso: '2024-06-01T10:01:00.000Z',
    ...partial,
  };
}

const line = {
  fileId: 'f1',
  pathId: 'p1',
  folderId: 'fold',
  side: 'white' as const,
  displayName: 'Italian',
  folderName: 'F',
  pathSans: ['e4', 'e5'],
  contentRevision: 0,
  favorite: false,
  tags: [] as string[],
};

describe('board presence classification', () => {
  it('maps modalities independently of Review origin', () => {
    assert.equal(
      exerciseModeForTrainingLaunch({ modality: 'play', fromOrigin: 'review' }),
      'play',
    );
    assert.equal(
      exerciseModeForTrainingLaunch({ modality: 'recite-line', fromOrigin: 'review' }),
      'recite-line',
    );
    assert.equal(boardPresenceForExerciseMode('play'), 'with-board');
    assert.equal(boardPresenceForExerciseMode('recite-line'), 'without-board');
    assert.equal(boardPresenceForExerciseMode('review'), 'unclassified');
  });

  it('Play and Recite routes persist modality, not review', () => {
    const play = read('app/openings/play.tsx');
    const cont = read('app/openings/continue.tsx');
    const review = read('app/openings/review.tsx');
    assert.match(play, /exerciseMode: 'play'/);
    assert.doesNotMatch(play, /origin === 'review' \? 'review'/);
    assert.match(cont, /exerciseMode: 'recite-line'/);
    assert.doesNotMatch(cont, /fromOrigin === 'review' \? 'review'/);
    assert.match(review, /ensurePlan\('play'\)/);
    assert.match(review, /ensurePlan\('recite-line'\)/);
  });
});

describe('board/blind volumes vs sample gate', () => {
  it('keeps observed volumes when sample is insufficient', () => {
    const events = [
      ...Array.from({ length: 5 }, (_, i) =>
        event({ id: `p${i}`, exerciseMode: 'play', plyIndex: i, atMs: 1000 + i }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        event({
          id: `r${i}`,
          exerciseMode: 'recite-line',
          plyIndex: i,
          atMs: 2000 + i,
          atIso: new Date(2000 + i).toISOString(),
        }),
      ),
    ];
    const cmp = buildBoardBlindComparison({
      events,
      period: { kind: 'all' },
      lineKeySet: new Set(['f1:p1']),
    });
    assert.equal(cmp.withBoard.evaluatedMoves, 5);
    assert.equal(cmp.withoutBoard.evaluatedMoves, 3);
    assert.equal(cmp.sufficientSample, false);
    assert.equal(cmp.deltaPoints, null);
    assert.equal(cmp.sampleState, 'insufficient');
  });

  it('reports legacy review volume without inventing board sides', () => {
    const events = Array.from({ length: 12 }, (_, i) =>
      event({
        id: `rev${i}`,
        exerciseMode: 'review',
        plyIndex: i,
        atMs: 3000 + i,
        atIso: new Date(3000 + i).toISOString(),
      }),
    );
    const cmp = buildBoardBlindComparison({
      events,
      period: { kind: 'all' },
      lineKeySet: new Set(['f1:p1']),
    });
    assert.equal(cmp.withBoard.evaluatedMoves, 0);
    assert.equal(cmp.withoutBoard.evaluatedMoves, 0);
    assert.equal(cmp.unclassifiedReviewMoves, 12);
    assert.equal(cmp.sampleState, 'review-unclassified-only');
  });
});

describe('never-evaluated vs worked lines', () => {
  it('does not treat period-unworked lines as never evaluated when they have a score', () => {
    const scored = {
      ...emptyAdaptiveState({
        fileId: 'f1',
        pathId: 'p1',
        contentRevision: 0,
        exerciseMode: 'play' as const,
        trainingSide: 'white' as const,
      }),
      scorePercent: 30,
      status: 'learning' as const,
      outcomeHistory: ['perfect' as const],
      independentSuccessCount: 1,
      consecutiveIndependentPerfect: 1,
      intervalIndex: 0,
    };
    const overview = buildOpeningStatsOverview({
      lines: [
        line,
        { ...line, fileId: 'f2', pathId: 'p2', displayName: 'B' },
      ],
      sessions: [], // nothing in period
      events: [],
      masteryStates: [scored],
      period: { kind: 'lastDays', days: 7, nowMs: Date.parse('2025-01-01T00:00:00.000Z') },
    });
    assert.equal(overview.linesWorked, 0);
    assert.equal(overview.linesEvaluated, 1);
    assert.equal(overview.linesNeverEvaluated, 1);
    assert.equal(overview.masteryScoreAverage, 30);
  });

  it('reproduces 71 lines with 2 evaluated → ~8% mean of 0 and 16', () => {
    const lines = Array.from({ length: 71 }, (_, i) => ({
      ...line,
      fileId: `f${i}`,
      pathId: `p${i}`,
      displayName: `L${i}`,
    }));
    const states = [
      {
        ...emptyAdaptiveState({
          fileId: 'f0',
          pathId: 'p0',
          contentRevision: 0,
          exerciseMode: 'play' as const,
          trainingSide: 'white' as const,
        }),
        scorePercent: 0,
        status: 'learning' as const,
        outcomeHistory: ['autonomous-with-errors' as const],
      },
      {
        ...emptyAdaptiveState({
          fileId: 'f1',
          pathId: 'p1',
          contentRevision: 0,
          exerciseMode: 'play' as const,
          trainingSide: 'white' as const,
        }),
        scorePercent: 16,
        status: 'learning' as const,
        // Concrete ledger projection can yield mid-teens via base − penalties − freshness.
        outcomeHistory: ['perfect' as const, 'autonomous-with-errors' as const],
        independentSuccessCount: 1,
        consecutiveIndependentPerfect: 0,
        intervalIndex: 0,
      },
    ];
    const overview = buildOpeningStatsOverview({
      lines,
      sessions: [
        session({ id: 'a', fileIds: ['f0'], lineIds: ['p0'] }),
        session({ id: 'b', fileIds: ['f1'], lineIds: ['p1'] }),
        session({ id: 'c', fileIds: ['f2'], lineIds: ['p2'], status: 'interrupted' }),
        session({ id: 'd', fileIds: ['f3'], lineIds: ['p3'], status: 'abandoned' }),
      ],
      events: [],
      masteryStates: states,
      period: { kind: 'all' },
    });
    assert.equal(overview.linesRegistered, 71);
    assert.equal(overview.linesEvaluated, 2);
    assert.equal(overview.linesNeverEvaluated, 69);
    assert.equal(overview.linesWorked, 4);
    assert.equal(overview.masteryScoreAverage, 8);
    assert.equal(overview.mastery.learning, 2);
  });
});

describe('success-rate pedagogy (10 plies)', () => {
  it('yields 70% first-try and 90% autonomous for 7/2/1 mix', () => {
    const rates = computeOpeningStatsRates({
      evaluatedMoves: 10,
      firstTryCorrect: 7,
      autonomousCorrect: 9, // 7 first-try + 2 correct-after-error
      assistedCorrect: 0,
      revealedCount: 1,
    });
    assert.equal(rates.firstTryRate, 0.7);
    assert.equal(rates.autonomousRate, 0.9);
  });
});

describe('mastery score scenarios (real algorithm)', () => {
  const clock = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');

  it('perfect first session → 30 learning, not 100', () => {
    const empty = emptyAdaptiveState({
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    const outcome = qualifyOpeningSession({
      session: session({
        expectedUserMoves: 8,
        resolvedUserMoves: 8,
        wrongLegal: 0,
        revealedCount: 0,
        hintsUsed: 0,
        assistedCorrect: 0,
      }),
    });
    assert.equal(outcome, 'perfect');
    const next = applyOpeningOutcome(empty, outcome, '2024-01-01T12:00:00.000Z', clock);
    assert.equal(next.scorePercent, 30);
    assert.equal(next.status, 'learning');
    assert.equal(next.intervalIndex, 0);
  });

  it('first session with any wrongLegal → mastery 0 despite high first-try', () => {
    const empty = emptyAdaptiveState({
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    const outcome = qualifyOpeningSession({
      session: session({
        expectedUserMoves: 25,
        resolvedUserMoves: 25,
        firstTryCorrect: 24,
        autonomousCorrect: 24,
        wrongLegal: 1,
      }),
    });
    assert.equal(outcome, 'autonomous-with-errors');
    const next = applyOpeningOutcome(empty, outcome, '2024-01-01T12:00:00.000Z', clock);
    assert.equal(next.scorePercent, 0);
    assert.equal(next.status, 'learning');
  });

  it('same-day perfects do not climb the ladder', () => {
    let state = emptyAdaptiveState({
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    state = applyOpeningOutcome(state, 'perfect', '2024-01-01T12:00:00.000Z', clock);
    state = applyOpeningOutcome(state, 'perfect', '2024-01-01T13:00:00.000Z', clock);
    state = applyOpeningOutcome(state, 'perfect', '2024-01-01T14:00:00.000Z', clock);
    assert.equal(state.scorePercent, 30);
    assert.equal(state.intervalIndex, 0);
    assert.equal(state.independentSuccessCount, 1);
  });

  it('three spaced perfects reach mastered at 90', () => {
    let state = emptyAdaptiveState({
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    const c1 = fixedOpeningRevisionClock('2024-01-01T12:00:00.000Z');
    state = applyOpeningOutcome(state, 'perfect', '2024-01-01T12:00:00.000Z', c1);
    const due1 = state.nextDueAtIso!;
    const c2 = fixedOpeningRevisionClock(due1);
    state = applyOpeningOutcome(state, 'perfect', due1, c2);
    const due2 = state.nextDueAtIso!;
    const c3 = fixedOpeningRevisionClock(due2);
    state = applyOpeningOutcome(state, 'perfect', due2, c3);
    assert.equal(state.scorePercent, 90);
    assert.equal(state.status, 'mastered');
    assert.equal(state.intervalIndex, 2);
  });
});

describe('Stockfish exploration does not re-mark errors', () => {
  it('gates markError on theoryMsg', () => {
    const ctx = read('contexts/OpeningGameContext.tsx');
    assert.match(ctx, /theoryMsg && exit\?\.kind === 'player-deviation'/);
  });
});

describe('frequent-error candidate feasibility', () => {
  it('requires three distinct sessions, not three tries in one presentation', () => {
    const oneSessionSpam = [
      event({
        id: 'a1',
        sessionId: 's1',
        plyIndex: 4,
        expectedSan: 'Qb6',
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        wrongCountOnPly: 3,
      }),
      event({
        id: 'a2',
        sessionId: 's1',
        plyIndex: 4,
        expectedSan: 'Qb6',
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        wrongCountOnPly: 3,
        atMs: 2000,
        atIso: new Date(2000).toISOString(),
      }),
    ];
    assert.equal(buildFrequentErrorCandidates({ events: oneSessionSpam }).length, 0);

    const threeSessions = [1, 2, 3].map((n) =>
      event({
        id: `e${n}`,
        sessionId: `s${n}`,
        plyIndex: 4,
        expectedSan: 'Qb6',
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        atMs: 1000 * n,
        atIso: new Date(1000 * n).toISOString(),
      }),
    );
    const rows = buildFrequentErrorCandidates({ events: threeSessions });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.presentationsWithError, 3);
    assert.equal(rows[0]!.expectedSan, 'Qb6');
  });
});

describe('computeMasteryScorePercent formula anchors', () => {
  it('matches documented base + penalties', () => {
    assert.equal(
      computeMasteryScorePercent({
        independentSuccessCount: 1,
        consecutiveIndependentPerfect: 1,
        intervalIndex: 0,
        outcomeHistory: ['perfect'],
        nextDueAtIso: null,
        nowMs: 0,
      }),
      30,
    );
    // After perfect then incomplete: consec resets, incomplete −14 → 12+0+8−14 = 6.
    assert.equal(
      computeMasteryScorePercent({
        independentSuccessCount: 1,
        consecutiveIndependentPerfect: 0,
        intervalIndex: 0,
        outcomeHistory: ['perfect', 'incomplete'],
        nextDueAtIso: null,
        nowMs: 0,
      }),
      6,
    );
    // 16% example: perfect (+30 base) then AWE (−8) with consec still counting
    // only if AWE applied without clearing indep — real apply clears consec:
    // 12·1 + 10·0 + 8·1 − 8 = 12. A 16% Pixel reading can also be overdue freshness.
    assert.equal(
      computeMasteryScorePercent({
        independentSuccessCount: 1,
        consecutiveIndependentPerfect: 1,
        intervalIndex: 0,
        outcomeHistory: ['perfect'],
        nextDueAtIso: '2024-01-01T00:00:00.000Z',
        nowMs: Date.parse('2024-01-05T00:00:00.000Z'), // 4d overdue → −12 → 18
      }),
      18,
    );
    assert.equal(
      computeMasteryScorePercent({
        independentSuccessCount: 2,
        consecutiveIndependentPerfect: 0,
        intervalIndex: 0,
        outcomeHistory: ['perfect', 'perfect', 'autonomous-with-errors'],
        nextDueAtIso: null,
        nowMs: 0,
      }),
      24, // 12·2 + 0 + 8 − 8
    );
  });
});
