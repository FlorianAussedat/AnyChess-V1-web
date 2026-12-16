/**
 * Learning migration (Q5=C), frequent errors, rates, volume, SRS non-regression hooks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import {
  OPENING_BINARY_MASTERY_WRITES_ENABLED,
  buildAcquisitionProgression,
  buildModalityPerformance,
  buildPedagogyPerformance,
  derivePedagogicalStates,
  foldPedagogicalState,
} from '../index.ts';
import { buildFrequentErrorCandidates as buildFreq } from '../../openingStatsDashboard/frequentErrorCandidates.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function session(partial: Partial<OpeningTrainingSession> & { id: string }): OpeningTrainingSession {
  return {
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: partial.endedAtIso ?? '2024-01-01T12:00:00.000Z',
    endedAtIso: '2024-01-01T12:00:00.000Z',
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

describe('Learning migration Q5=C', () => {
  it('disables redundant binary mastery writes', () => {
    assert.equal(OPENING_BINARY_MASTERY_WRITES_ENABLED, false);
    const src = read('lib/repertoire/recordOpeningRevision.ts');
    assert.match(src, /OPENING_BINARY_MASTERY_WRITES_ENABLED/);
    assert.match(src, /if \(!OPENING_BINARY_MASTERY_WRITES_ENABLED\)/);
  });

  it('does not invent RCA credits from legacy Learning history alone', () => {
    const legacy = new Map<string, readonly unknown[]>([
      ['file_a:path_a', ['success', 'success', 'success', 'success']],
    ]);
    const map = derivePedagogicalStates({
      sessions: [],
      events: [],
      lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 0 }],
      legacyBinaryHistoryByLine: legacy,
    });
    const st = map.get('file_a:path_a')!;
    assert.equal(st.state, 'learning');
    assert.equal(st.independentRcaCount, 0);
    assert.equal(st.limitedHistoricalData, true);
  });

  it('fold without presentations stays unworked', () => {
    const st = foldPedagogicalState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      presentations: [],
    });
    assert.equal(st.state, 'unworked');
  });
});

describe('Perfect attempt rate Q6=B', () => {
  it('1 perfect among 10 completed evaluable = 10%', () => {
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 10; i += 1) {
      sessions.push(
        session({
          id: `s${i}`,
          endedAtIso: `2024-01-0${(i % 9) + 1}T12:00:00.000Z`,
          wrongLegal: i === 0 ? 0 : 1,
          firstTryCorrect: i === 0 ? 5 : 4,
          autonomousCorrect: i === 0 ? 5 : 4,
        }),
      );
    }
    const snap = buildPedagogyPerformance({ sessions, events: [] });
    assert.equal(snap.perfectAttempts, 1);
    assert.equal(snap.completedEvaluableAttempts, 10);
    assert.equal(snap.perfectAttemptRate.rate, 0.1);
  });

  it('empty denominator yields null — never fake 0%', () => {
    const snap = buildPedagogyPerformance({ sessions: [], events: [] });
    assert.equal(snap.perfectAttemptRate.rate, null);
    assert.equal(snap.firstTryRate.rate, null);
  });
});

describe('Frequent errors', () => {
  function evt(
    partial: Partial<OpeningMoveAttemptEvent> & {
      sessionId: string;
      plyIndex: number;
      outcome: OpeningMoveAttemptEvent['outcome'];
    },
  ): OpeningMoveAttemptEvent {
    return {
      id: `${partial.sessionId}-${partial.plyIndex}-${partial.outcome}`,
      atIso: partial.atIso ?? '2024-01-01T12:00:00.000Z',
      exerciseMode: 'recite-line',
      trainingSide: 'white',
      line: {
        fileId: 'file_a',
        pathId: 'path_a',
        contentRevision: 1,
        chessFingerprint: null,
        side: 'white',
      },
      expectedSan: 'Qb6',
      proposedSan: null,
      fenBefore: 'fen-a',
      attemptsOnPly: 1,
      wrongCountOnPly: 1,
      firstTrySuccess: false,
      autonomousSuccess: false,
      assisted: false,
      hintUsed: false,
      revealed: false,
      responseTimeMs: 400,
      atMs: Date.parse(partial.atIso ?? '2024-01-01T12:00:00.000Z'),
      ...partial,
    };
  }

  it('three errors in one presentation count as one occurrence', () => {
    const events = [
      evt({ sessionId: 's1', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-01T12:00:01.000Z' }),
      evt({ sessionId: 's1', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-01T12:00:02.000Z' }),
      evt({ sessionId: 's1', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-01T12:00:03.000Z' }),
    ];
    const rows = buildFreq({ events });
    assert.equal(rows.length, 0);
  });

  it('three distinct presentations qualify; current vs corrected', () => {
    const events = [
      evt({ sessionId: 's1', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-01T12:00:00.000Z' }),
      evt({ sessionId: 's2', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-02T12:00:00.000Z' }),
      evt({ sessionId: 's3', plyIndex: 12, outcome: 'wrong-legal', atIso: '2024-01-03T12:00:00.000Z' }),
      evt({
        sessionId: 's4',
        plyIndex: 12,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        atIso: '2024-01-04T12:00:00.000Z',
      }),
      evt({
        sessionId: 's5',
        plyIndex: 12,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        atIso: '2024-01-05T12:00:00.000Z',
      }),
    ];
    const rows = buildFreq({ events });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.presentationsWithError, 3);
    assert.equal(rows[0]!.status, 'corrected');
  });

  it('does not confuse two plies with the same expected SAN', () => {
    const events = [
      evt({ sessionId: 's1', plyIndex: 10, outcome: 'wrong-legal', atIso: '2024-01-01T12:00:00.000Z' }),
      evt({ sessionId: 's2', plyIndex: 10, outcome: 'wrong-legal', atIso: '2024-01-02T12:00:00.000Z' }),
      evt({ sessionId: 's3', plyIndex: 10, outcome: 'wrong-legal', atIso: '2024-01-03T12:00:00.000Z' }),
      evt({ sessionId: 's1', plyIndex: 14, outcome: 'wrong-legal', fenBefore: 'fen-b', atIso: '2024-01-01T12:01:00.000Z' }),
      evt({ sessionId: 's2', plyIndex: 14, outcome: 'wrong-legal', fenBefore: 'fen-b', atIso: '2024-01-02T12:01:00.000Z' }),
      evt({ sessionId: 's3', plyIndex: 14, outcome: 'wrong-legal', fenBefore: 'fen-b', atIso: '2024-01-03T12:01:00.000Z' }),
    ];
    const rows = buildFreq({ events });
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => r.expectedSan === 'Qb6'));
    assert.notEqual(rows[0]!.plyIndex, rows[1]!.plyIndex);
  });
});

describe('Modality + acquisition replay', () => {
  it('keeps unclassified review sessions out of board modalities', () => {
    const sessions = [
      session({ id: 'p', exerciseMode: 'play', endedAtIso: '2024-01-01T12:00:00.000Z' }),
      session({ id: 'r', exerciseMode: 'recite-line', endedAtIso: '2024-01-02T12:00:00.000Z' }),
      session({ id: 'legacy', exerciseMode: 'review', endedAtIso: '2024-01-03T12:00:00.000Z' }),
    ];
    const mod = buildModalityPerformance({ sessions, events: [] });
    // Play without ply events is not evaluable; recite is. Legacy review stays unclassified.
    assert.equal(mod.withBoard.distinctLinesWorked, 1);
    assert.equal(mod.withoutBoard.completedEvaluableAttempts, 1);
    assert.equal(mod.unclassifiedSessions, 1);
  });

  it('replays acquisitions chronologically without inventing prior data', () => {
    const gap = 20 * 3600_000;
    const t0 = Date.parse('2024-01-01T12:00:00.000Z');
    const sessions = [0, 1, 2].map((i) =>
      session({
        id: `rca${i}`,
        endedAtIso: new Date(t0 + i * gap).toISOString(),
        startedAtIso: new Date(t0 + i * gap - 60_000).toISOString(),
      }),
    );
    const prog = buildAcquisitionProgression({
      sessions,
      lines: [{ fileId: 'file_a', pathId: 'path_a' }],
    });
    assert.ok(prog.points.length >= 1);
    assert.equal(prog.points[0]!.acquired, 0);
    assert.equal(prog.points[prog.points.length - 1]!.acquired, 1);
    assert.ok(prog.limitations.length >= 1);
  });
});

describe('Volume smoke 10k lines', () => {
  it('derives pedagogical states for 10_000 lines under a budget', () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => ({
      fileId: `f${i % 100}`,
      pathId: `p${i}`,
      contentRevision: 0,
    }));
    const sessions = Array.from({ length: 200 }, (_, i) =>
      session({
        id: `s${i}`,
        fileIds: [`f${i % 100}`],
        lineIds: [`p${i}`],
        endedAtIso: new Date(Date.parse('2024-01-01T12:00:00.000Z') + i * 86_400_000).toISOString(),
      }),
    );
    const t0 = Date.now();
    const map = derivePedagogicalStates({ sessions, events: [], lines });
    const ms = Date.now() - t0;
    assert.equal(map.size, 10_000);
    assert.ok(ms < 15_000, `expected <15s, got ${ms}ms`);
  });
});

describe('SRS non-regression source guard', () => {
  it('pedagogy config reuses SRS gap without rewriting SRS intervals', () => {
    const cfg = read('lib/openingPedagogy/config.ts');
    assert.match(cfg, /OPENING_SRS_INDEPENDENT_GAP_MS/);
    const srs = read('lib/openingRevision/config.ts');
    assert.match(srs, /OPENING_SRS_INDEPENDENT_GAP_MS/);
    assert.doesNotMatch(read('lib/openingPedagogy/derivePedagogicalState.ts'), /intervalDays\s*=/);
  });
});

