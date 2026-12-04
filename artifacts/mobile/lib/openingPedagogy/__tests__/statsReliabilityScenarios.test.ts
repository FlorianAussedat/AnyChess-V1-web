/**
 * Reproducible collection scenarios from the vc17 Pixel recipe brief (Phase 3).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { translate } from '../../i18n/messages.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';
import { buildOpeningLineProgressModel } from '../../openingStatsDashboard/lineProgress.ts';
import {
  buildPedagogyPerformance,
  buildVisualExerciseHistory,
  expandExerciseAttempts,
  firstTryCountsFromEvents,
} from '../index.ts';
import { buildFrequentErrorCandidates } from '../../openingStatsDashboard/frequentErrorCandidates.ts';

function session(
  partial: Partial<OpeningTrainingSession> & Pick<OpeningTrainingSession, 'id'>,
): OpeningTrainingSession {
  return {
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-03T10:00:00.000Z',
    endedAtIso: '2026-12-03T10:05:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['path-a'],
    fileIds: ['file-a'],
    expectedUserMoves: 11,
    presentedUserMoves: 11,
    resolvedUserMoves: 11,
    firstTryCorrect: 10,
    autonomousCorrect: 10,
    assistedCorrect: 0,
    wrongLegal: 1,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function event(
  partial: Partial<OpeningMoveAttemptEvent> &
    Pick<OpeningMoveAttemptEvent, 'id' | 'sessionId' | 'plyIndex'>,
): OpeningMoveAttemptEvent {
  return {
    line: {
      fileId: 'file-a',
      pathId: 'path-a',
      contentRevision: 1,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'play',
    trainingSide: 'white',
    fenBefore: null,
    expectedSan: 'e5',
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
    atMs: Date.parse('2026-12-03T10:00:00.000Z'),
    atIso: '2026-12-03T10:00:00.000Z',
    ...partial,
  };
}

function elevenPlyEvents(sessionId: string, wrongPly: number): OpeningMoveAttemptEvent[] {
  const out: OpeningMoveAttemptEvent[] = [];
  for (let ply = 0; ply < 22; ply += 2) {
    const userPly = ply;
    const wrong = userPly === wrongPly;
    out.push(
      event({
        id: `e-${sessionId}-${userPly}`,
        sessionId,
        plyIndex: userPly,
        firstTrySuccess: !wrong,
        autonomousSuccess: !wrong,
        outcome: wrong ? 'wrong-legal' : 'correct-first-try',
        wrongCountOnPly: wrong ? 1 : 0,
      }),
    );
  }
  return out;
}

describe('stats reliability scenarios (vc17 brief)', () => {
  it('A: 10/11 first-try → 91%, 0/1 perfect, one corrected cell, no frequent error', () => {
    const s = session({ id: 's1' });
    const events = elevenPlyEvents('s1', 20);
    const first = firstTryCountsFromEvents(events);
    assert.equal(first.numerator, 10);
    assert.equal(first.denominator, 11);
    assert.equal(Math.round((100 * first.numerator) / first.denominator), 91);

    const perf = buildPedagogyPerformance({ sessions: [s], events });
    assert.equal(perf.perfectAttempts, 0);
    assert.equal(perf.completedEvaluableAttempts, 1);
    assert.equal(Math.round((perf.firstTryRate.rate ?? 0) * 100), 91);

    const hist = buildVisualExerciseHistory({
      sessions: [s],
      events,
      lineMeta: new Map([
        [
          'file-a:path-a',
          { displayName: 'A-D 6..Qd4', folderName: 'Italian', side: 'black' },
        ],
      ]),
    });
    assert.equal(hist.total, 1);
    assert.equal(hist.cells[0]!.outcome, 'corrected');
  });

  it('B: seven distinct finished lines, three perfect → 43% integral, seven cells', () => {
    const sessions: OpeningTrainingSession[] = [];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 7; i += 1) {
      const id = `s${i}`;
      const perfect = i < 3;
      sessions.push(
        session({
          id,
          lineIds: [`path-${i}`],
          fileIds: [`file-${i}`],
          wrongLegal: perfect ? 0 : 1,
          firstTryCorrect: perfect ? 11 : 10,
          revealedCount: 0,
          hintsUsed: 0,
          assistedCorrect: 0,
        }),
      );
      for (let ply = 0; ply < 22; ply += 2) {
        const wrong = !perfect && ply === 20;
        events.push(
          event({
            id: `e-${id}-${ply}`,
            sessionId: id,
            plyIndex: ply,
            line: {
              fileId: `file-${i}`,
              pathId: `path-${i}`,
              contentRevision: 1,
              chessFingerprint: null,
              side: 'white',
            },
            firstTrySuccess: !wrong,
            autonomousSuccess: !wrong,
            outcome: wrong ? 'wrong-legal' : 'correct-first-try',
          }),
        );
      }
    }
    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.distinctLinesWorked, 7);
    assert.equal(perf.completedEvaluableAttempts, 7);
    assert.equal(perf.perfectAttempts, 3);
    assert.equal(Math.round((perf.perfectAttemptRate.rate ?? 0) * 100), 43);
    const hist = buildVisualExerciseHistory({
      sessions,
      events,
      lineMeta: new Map(),
      limit: 20,
    });
    assert.equal(hist.total, 7);
  });

  it('C: same line ten times, one perfect → 1 distinct, 10% integral, ten cells', () => {
    const sessions: OpeningTrainingSession[] = [];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      const id = `r${i}`;
      const perfect = i === 0;
      sessions.push(
        session({
          id,
          wrongLegal: perfect ? 0 : 1,
          firstTryCorrect: perfect ? 11 : 10,
        }),
      );
      events.push(...elevenPlyEvents(id, perfect ? -1 : 20).map((e) => ({
        ...e,
        firstTrySuccess: perfect || e.plyIndex !== 20,
        autonomousSuccess: perfect || e.plyIndex !== 20,
        outcome:
          !perfect && e.plyIndex === 20 ? ('wrong-legal' as const) : e.outcome,
      })));
    }
    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.distinctLinesWorked, 1);
    assert.equal(perf.completedEvaluableAttempts, 10);
    assert.equal(perf.perfectAttempts, 1);
    assert.equal(Math.round((perf.perfectAttemptRate.rate ?? 0) * 100), 10);
    assert.equal(
      buildVisualExerciseHistory({ sessions, events, lineMeta: new Map() }).total,
      10,
    );
  });

  it('D: three completed + two interrupted → integral denom 3; strip shows grey interrupts', () => {
    const sessions = [
      session({ id: 'ok1', wrongLegal: 0, firstTryCorrect: 11 }),
      session({ id: 'ok2', wrongLegal: 1, firstTryCorrect: 10 }),
      session({ id: 'ok3', wrongLegal: 0, firstTryCorrect: 11 }),
      session({
        id: 'int1',
        status: 'interrupted',
        presentedUserMoves: 3,
        resolvedUserMoves: 3,
        firstTryCorrect: 3,
        wrongLegal: 0,
      }),
      session({
        id: 'int2',
        status: 'interrupted',
        presentedUserMoves: 2,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        wrongLegal: 1,
      }),
    ];
    const events = [
      ...elevenPlyEvents('ok1', -1),
      ...elevenPlyEvents('ok2', 20),
      ...elevenPlyEvents('ok3', -1),
    ];
    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.completedEvaluableAttempts, 3);
    assert.equal(perf.interruptedSessions, 2);
    // Interruptions with work appear as grey cells, not finished categories.
    assert.equal(
      buildVisualExerciseHistory({ sessions, events, lineMeta: new Map() }).total,
      5,
    );
    assert.equal(perf.unaidedAttemptRate.denominator, 3);
  });

  it('E: multi-line revision session expands to one attempt per finished line', () => {
    const s = session({
      id: 'rev',
      exerciseMode: 'recite-line',
      lineIds: ['path-a', 'path-b', 'path-c'],
      fileIds: ['file-a', 'file-b', 'file-c'],
      wrongLegal: 0,
      firstTryCorrect: 6,
      presentedUserMoves: 6,
      resolvedUserMoves: 6,
      expectedUserMoves: 6,
    });
    const events: OpeningMoveAttemptEvent[] = [];
    for (const [fileId, pathId] of [
      ['file-a', 'path-a'],
      ['file-b', 'path-b'],
      ['file-c', 'path-c'],
    ] as const) {
      for (const ply of [0, 2]) {
        events.push(
          event({
            id: `e-${pathId}-${ply}`,
            sessionId: 'rev',
            plyIndex: ply,
            exerciseMode: 'recite-line',
            line: {
              fileId,
              pathId,
              contentRevision: 1,
              chessFingerprint: null,
              side: 'white',
            },
          }),
        );
      }
    }
    const attempts = expandExerciseAttempts({ sessions: [s], events });
    assert.equal(attempts.filter((a) => a.evaluableCompleted).length, 3);
    const hist = buildVisualExerciseHistory({
      sessions: [s],
      events,
      lineMeta: new Map(),
    });
    assert.equal(hist.total, 3);
    const perf = buildPedagogyPerformance({ sessions: [s], events });
    assert.equal(perf.completedEvaluableAttempts, 3);
    assert.equal(perf.distinctLinesWorked, 3);
  });

  it('F/G: three misses in one presentation ≠ frequent; three presentations = frequent', () => {
    const oneSession: OpeningMoveAttemptEvent[] = [0, 1, 2].map((i) =>
      event({
        id: `miss-${i}`,
        sessionId: 'one',
        plyIndex: 4,
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        wrongCountOnPly: 1,
      }),
    );
    assert.equal(buildFrequentErrorCandidates({ events: oneSession }).length, 0);

    const threeSessions: OpeningMoveAttemptEvent[] = ['a', 'b', 'c'].flatMap((sid) => [
      event({
        id: `m-${sid}`,
        sessionId: sid,
        plyIndex: 4,
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
      }),
    ]);
    const freq = buildFrequentErrorCandidates({ events: threeSessions });
    assert.equal(freq.length, 1);
    assert.equal(freq[0]!.presentationsWithError, 3);
  });

  it('line progress last/best first-try match headline (no 83/91 split)', () => {
    const s = session({
      id: 's1',
      expectedUserMoves: 12, // historical inflate that used to yield 83%
      presentedUserMoves: 11,
      resolvedUserMoves: 11,
      firstTryCorrect: 10,
      wrongLegal: 1,
    });
    const events = elevenPlyEvents('s1', 20);
    const model = buildOpeningLineProgressModel({
      line: {
        fileId: 'file-a',
        pathId: 'path-a',
        displayName: 'Line',
        folderName: 'Folder',
        folderId: 'f1',
        side: 'white',
        contentRevision: 1,
        pathSans: Array.from({ length: 22 }, (_, i) => (i % 2 === 0 ? 'e4' : 'e5')),
        tags: [],
        favorite: false,
      },
      sessions: [s],
      events,
      masteryStates: new Map(),
    });
    assert.equal(model.lastFirstTryRate, 91);
    assert.equal(model.bestFirstTryRate, 91);
    assert.equal(Math.round((model.firstTryRate ?? 0) * 100), 91);
  });

  it('i18n pedagogy placeholders interpolate in FR and EN', () => {
    for (const lang of ['fr', 'en'] as const) {
      const learning = translate(lang, 'openings.linePedagogyLearning', {
        count: 2,
        needed: 3,
      });
      assert.doesNotMatch(learning, /\{count\}|\{needed\}|\{\{/);
      assert.match(learning, /2/);
      assert.match(learning, /3/);
      const folder = translate(lang, 'openings.statsFolderPedagogyMeta', {
        acquired: 0,
        total: 108,
        percent: 0,
      });
      assert.doesNotMatch(folder, /\{acquired\}|\{total\}|\{percent\}/);
      assert.match(folder, /108/);
      const modality = translate(lang, 'openings.statsModalityUnclassifiedSessions', {
        count: 4,
      });
      assert.doesNotMatch(modality, /\{count\}/);
      assert.match(modality, /4/);
      const validation = translate(lang, 'openings.lineValidationProgress', {
        count: 2,
        needed: 3,
      });
      assert.doesNotMatch(validation, /\{count\}|\{needed\}|\{\{/);
      assert.match(validation, /2\/3|2/);
      const frequent = translate(lang, 'openings.lineFrequentMeta', {
        errors: 3,
        presentations: 5,
        when: '2026-12-03 10:00',
      });
      assert.doesNotMatch(frequent, /\{errors\}|\{presentations\}|\{when\}|\{\{/);
      assert.match(frequent, /3/);
      assert.match(frequent, /5/);
      const beginner = translate(lang, 'openings.statsBeginnerAcquisitionHint');
      assert.ok(beginner.length > 10);
      assert.doesNotMatch(beginner, /\{[a-z]+\}/);
    }
  });
});
