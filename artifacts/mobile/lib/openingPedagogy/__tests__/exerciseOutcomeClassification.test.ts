/**
 * Four-way exercise result classification + unaided / perfect rates.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OpeningTrainingSession } from '../../openingStats/types.ts';
import {
  buildExerciseResultDistribution,
  buildUnaidedAttemptRate,
  classifyExerciseResult,
  mapOutcomeKindToResultCategory,
} from '../exerciseOutcome.ts';
import { buildPedagogyPerformance } from '../performanceRates.ts';
import { buildVisualExerciseHistory } from '../visualExerciseHistory.ts';
import { expandExerciseAttempts } from '../exerciseAttempts.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';

function session(
  partial: Partial<OpeningTrainingSession> & Pick<OpeningTrainingSession, 'id'>,
): OpeningTrainingSession {
  return {
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-03T10:00:00.000Z',
    endedAtIso: '2026-12-03T10:05:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['path-a'],
    fileIds: ['file-a'],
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

function classify(s: OpeningTrainingSession) {
  return classifyExerciseResult({ session: s, requirePlyDetail: false, hasPlyEvents: true });
}

describe('exercise outcome classification', () => {
  it('maps perfect / corrected / assisted / revealed with exclusive priority', () => {
    assert.equal(classify(session({ id: 'p' })).category, 'perfect');
    assert.equal(
      classify(session({ id: 'c', wrongLegal: 2, firstTryCorrect: 8 })).category,
      'corrected',
    );
    assert.equal(
      classify(
        session({ id: 'a', wrongLegal: 1, hintsUsed: 1, firstTryCorrect: 8 }),
      ).category,
      'assisted',
    );
    assert.equal(
      classify(
        session({
          id: 'r',
          wrongLegal: 1,
          hintsUsed: 2,
          revealedCount: 1,
          firstTryCorrect: 7,
        }),
      ).category,
      'revealed',
    );
    assert.equal(mapOutcomeKindToResultCategory('autonomous-with-errors'), 'corrected');
  });

  it('keeps interruptions out of evaluable results', () => {
    const r = classify(session({ id: 'i', status: 'interrupted', wrongLegal: 1 }));
    assert.equal(r.evaluableCompleted, false);
    assert.equal(r.category, null);
  });

  it('marks play without ply detail as insufficient-data when no failure signals', () => {
    const r = classifyExerciseResult({
      session: session({ id: 'x', exerciseMode: 'play' }),
      requirePlyDetail: true,
      hasPlyEvents: false,
    });
    assert.equal(r.category, 'insufficient-data');
    assert.equal(r.evaluableCompleted, false);
  });

  it('10 exercises → 60% unaided, 30% perfect, strip distribution 3+3+2+2', () => {
    const sessions: OpeningTrainingSession[] = [
      ...Array.from({ length: 3 }, (_, i) => session({ id: `p${i}` })),
      ...Array.from({ length: 3 }, (_, i) =>
        session({ id: `c${i}`, wrongLegal: 1, firstTryCorrect: 9 }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        session({ id: `a${i}`, hintsUsed: 1, assistedCorrect: 1, firstTryCorrect: 9 }),
      ),
      ...Array.from({ length: 2 }, (_, i) =>
        session({ id: `r${i}`, revealedCount: 1, firstTryCorrect: 8 }),
      ),
    ];
    const events: OpeningMoveAttemptEvent[] = [];
    const attempts = expandExerciseAttempts({ sessions, events });
    const categories = attempts
      .filter((a) => a.evaluableCompleted && a.resultCategory)
      .map((a) => a.resultCategory!);
    assert.equal(categories.length, 10);
    const unaided = buildUnaidedAttemptRate({ categories });
    assert.equal(unaided.numerator, 6);
    assert.equal(unaided.denominator, 10);
    assert.equal(unaided.rate, 0.6);

    const perf = buildPedagogyPerformance({ sessions, events });
    assert.equal(perf.unaidedAttemptRate.numerator, 6);
    assert.equal(perf.perfectAttemptRate.numerator, 3);
    assert.equal(Math.round((perf.unaidedAttemptRate.rate ?? 0) * 100), 60);
    assert.equal(Math.round((perf.perfectAttemptRate.rate ?? 0) * 100), 30);

    const hist = buildVisualExerciseHistory({
      sessions,
      events,
      lineMeta: new Map([
        ['file-a:path-a', { displayName: 'Line', folderName: 'F', side: 'white' }],
      ]),
      limit: 20,
    });
    assert.equal(hist.total, 10);
    assert.deepEqual(
      {
        perfect: hist.distribution.perfect,
        corrected: hist.distribution.corrected,
        assisted: hist.distribution.assisted,
        revealed: hist.distribution.revealed,
      },
      { perfect: 3, corrected: 3, assisted: 2, revealed: 2 },
    );
    assert.equal(buildExerciseResultDistribution(categories).totalEvaluable, 10);
  });
});
