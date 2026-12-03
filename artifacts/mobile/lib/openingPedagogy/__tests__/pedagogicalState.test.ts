/**
 * Pedagogical mastery engine — product rules PR #175.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PEDAGOGY_INDEPENDENT_GAP_MS } from '../config.ts';
import {
  derivePedagogicalStates,
  foldPedagogicalState,
  markIndependentRca,
} from '../derivePedagogicalState.ts';
import { classifyLinePresentation } from '../qualifyPresentation.ts';
import { buildPedagogyPerformance } from '../performanceRates.ts';
import type { PedagogicalPresentation } from '../types.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';

const GAP = PEDAGOGY_INDEPENDENT_GAP_MS;
const T0 = Date.parse('2024-01-01T12:00:00.000Z');

function iso(ms: number) {
  return new Date(ms).toISOString();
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

function rcaAt(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 60_000),
  });
}

function aweAt(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 60_000),
    wrongLegal: 1,
    firstTryCorrect: 4,
    autonomousCorrect: 4,
  });
}

function revealAt(id: string, atMs: number): OpeningTrainingSession {
  return session({
    id,
    endedAtIso: iso(atMs),
    startedAtIso: iso(atMs - 60_000),
    revealedCount: 1,
    resolvedUserMoves: 5,
  });
}

function interruptClean(id: string, atMs: number): OpeningTrainingSession {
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

function stateOf(sessions: OpeningTrainingSession[]) {
  const map = derivePedagogicalStates({
    sessions,
    events: [],
    lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 0 }],
  });
  return map.get('file_a:path_a')!;
}

describe('pedagogical states — acquisition', () => {
  it('unworked when never trained', () => {
    assert.equal(stateOf([]).state, 'unworked');
  });

  it('learning after one or two independent RCA', () => {
    assert.equal(stateOf([rcaAt('s1', T0)]).state, 'learning');
    assert.equal(stateOf([rcaAt('s1', T0)]).independentRcaCount, 1);
    const two = stateOf([rcaAt('s1', T0), rcaAt('s2', T0 + GAP)]);
    assert.equal(two.state, 'learning');
    assert.equal(two.independentRcaCount, 2);
  });

  it('acquired after three RCA spaced ≥18h', () => {
    const s = stateOf([
      rcaAt('s1', T0),
      rcaAt('s2', T0 + GAP),
      rcaAt('s3', T0 + 2 * GAP),
    ]);
    assert.equal(s.state, 'acquired');
    assert.equal(s.independentRcaCount, 3);
    assert.equal(s.everAcquired, true);
  });

  it('same-day RCA grind counts as one independent credit', () => {
    const s = stateOf([
      rcaAt('s1', T0),
      rcaAt('s2', T0 + 60 * 60 * 1000),
      rcaAt('s3', T0 + 2 * 60 * 60 * 1000),
    ]);
    assert.equal(s.independentRcaCount, 1);
    assert.equal(s.state, 'learning');
  });

  it('RCA within 18h after reveal does not credit acquisition', () => {
    const s = stateOf([
      revealAt('r1', T0),
      rcaAt('s1', T0 + 60 * 60 * 1000),
      rcaAt('s2', T0 + GAP + 60 * 60 * 1000),
      rcaAt('s3', T0 + 2 * GAP + 60 * 60 * 1000),
    ]);
    // First RCA suppressed; only 2 independent → learning
    assert.ok(s.independentRcaCount <= 2);
    assert.equal(s.state, 'learning');
  });
});

describe('pedagogical states — consolidate / reconsolidate', () => {
  function acquiredBase() {
    return [
      rcaAt('s1', T0),
      rcaAt('s2', T0 + GAP),
      rcaAt('s3', T0 + 2 * GAP),
    ];
  }

  it('isolated AWE keeps Acquired', () => {
    const s = stateOf([...acquiredBase(), aweAt('e1', T0 + 3 * GAP)]);
    assert.equal(s.state, 'acquired');
  });

  it('two difficult among last five → consolidate only if ever acquired', () => {
    const s = stateOf([
      ...acquiredBase(),
      aweAt('e1', T0 + 3 * GAP),
      aweAt('e2', T0 + 3 * GAP + 60_000),
    ]);
    assert.equal(s.state, 'consolidate');
    assert.equal(s.everAcquired, true);
  });

  it('never-acquired line with difficulties stays learning', () => {
    const s = stateOf([
      aweAt('e1', T0),
      aweAt('e2', T0 + 60_000),
      rcaAt('s1', T0 + GAP),
    ]);
    assert.equal(s.everAcquired, false);
    assert.equal(s.state, 'learning');
  });

  it('voluntary interrupt is ignored (not difficult)', () => {
    const s = stateOf([
      ...acquiredBase(),
      interruptClean('i1', T0 + 3 * GAP),
      interruptClean('i2', T0 + 3 * GAP + 1000),
    ]);
    assert.equal(s.state, 'acquired');
    const kinds = s.presentations.map((p) => p.kind);
    assert.ok(kinds.includes('ignored'));
  });

  it('reconsolidate with one independent RCA without oscillation', () => {
    const s = stateOf([
      ...acquiredBase(),
      aweAt('e1', T0 + 3 * GAP),
      aweAt('e2', T0 + 3 * GAP + 60_000),
      // now consolidate
      rcaAt('fix', T0 + 3 * GAP + GAP),
    ]);
    assert.equal(s.state, 'acquired', 'reconsolidation must restore Acquired');
    // Old difficulties must not immediately flip back.
    assert.notEqual(s.state, 'consolidate');
  });

  it('SRS overdue is orthogonal — still acquired without new difficulties', () => {
    // Engine does not look at nextDueAtIso; acquired stands.
    const s = stateOf(acquiredBase());
    assert.equal(s.state, 'acquired');
  });
});

describe('Q6=B perfect attempt rate', () => {
  it('1 perfect among 10 completed evaluable → 10%', () => {
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 9; i += 1) {
      sessions.push(
        session({
          id: `w${i}`,
          endedAtIso: iso(T0 + i * 1000),
          wrongLegal: 1,
          firstTryCorrect: 3,
        }),
      );
    }
    sessions.push(rcaAt('ok', T0 + 20_000));
    const perf = buildPedagogyPerformance({ sessions, events: [] });
    assert.equal(perf.perfectAttemptRate.numerator, 1);
    assert.equal(perf.perfectAttemptRate.denominator, 10);
    assert.equal(perf.perfectAttemptRate.rate, 0.1);
  });

  it('empty denominator → null rate', () => {
    const perf = buildPedagogyPerformance({ sessions: [], events: [] });
    assert.equal(perf.perfectAttemptRate.rate, null);
    assert.equal(perf.firstTryRate.rate, null);
  });
});

describe('presentation classification helpers', () => {
  it('marks independent RCA with 18h gap', () => {
    const raw: PedagogicalPresentation[] = [
      {
        sessionId: 'a',
        atIso: iso(T0),
        atMs: T0,
        kind: 'rca',
        countsAsIndependentRca: false,
        revealed: false,
        assisted: false,
        wrongLegal: false,
        completed: true,
        voluntaryInterrupt: false,
        insufficientData: false,
      },
      {
        sessionId: 'b',
        atIso: iso(T0 + 1000),
        atMs: T0 + 1000,
        kind: 'rca',
        countsAsIndependentRca: false,
        revealed: false,
        assisted: false,
        wrongLegal: false,
        completed: true,
        voluntaryInterrupt: false,
        insufficientData: false,
      },
      {
        sessionId: 'c',
        atIso: iso(T0 + GAP),
        atMs: T0 + GAP,
        kind: 'rca',
        countsAsIndependentRca: false,
        revealed: false,
        assisted: false,
        wrongLegal: false,
        completed: true,
        voluntaryInterrupt: false,
        insufficientData: false,
      },
    ];
    const marked = markIndependentRca(raw);
    assert.equal(marked.filter((p) => p.countsAsIndependentRca).length, 2);
  });

  it('classify perfect vs awe', () => {
    const p = classifyLinePresentation({ session: rcaAt('x', T0), events: [] });
    assert.equal(p.kind, 'rca');
    const d = classifyLinePresentation({ session: aweAt('y', T0), events: [] });
    assert.equal(d.kind, 'difficult');
  });
});

describe('content revision isolation', () => {
  it('sessions for another revision do not count', () => {
    const events: OpeningMoveAttemptEvent[] = [
      {
        id: 'e1',
        sessionId: 's1',
        line: {
          fileId: 'file_a',
          pathId: 'path_a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        plyIndex: 0,
        fenBefore: null,
        expectedSan: 'e4',
        proposedSan: 'e4',
        attemptsOnPly: 1,
        wrongCountOnPly: 0,
        firstTrySuccess: true,
        autonomousSuccess: true,
        assisted: false,
        revealed: false,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'correct-first-try',
        atMs: T0,
        atIso: iso(T0),
      },
    ];
    const map = derivePedagogicalStates({
      sessions: [rcaAt('s1', T0)],
      events,
      lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 2 }],
    });
    assert.equal(map.get('file_a:path_a')!.state, 'unworked');
  });
});

describe('legacy binary without ledger', () => {
  it('flags limitedHistoricalData without inventing acquisition', () => {
    const map = derivePedagogicalStates({
      sessions: [],
      events: [],
      lines: [{ fileId: 'file_a', pathId: 'path_a' }],
      legacyBinaryHistoryByLine: new Map([
        ['file_a:path_a', ['success', 'success', 'success', 'success', 'success']],
      ]),
    });
    const s = map.get('file_a:path_a')!;
    assert.equal(s.state, 'learning');
    assert.equal(s.limitedHistoricalData, true);
    assert.equal(s.everAcquired, false);
    assert.equal(s.independentRcaCount, 0);
  });
});

describe('foldPedagogicalState unit', () => {
  it('exports fold for chart replay', () => {
    const presentations = markIndependentRca(
      [0, 1, 2].map((i) => ({
        sessionId: `s${i}`,
        atIso: iso(T0 + i * GAP),
        atMs: T0 + i * GAP,
        kind: 'rca' as const,
        countsAsIndependentRca: false,
        revealed: false,
        assisted: false,
        wrongLegal: false,
        completed: true,
        voluntaryInterrupt: false,
        insufficientData: false,
      })),
    );
    const folded = foldPedagogicalState({
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      presentations,
    });
    assert.equal(folded.state, 'acquired');
  });
});
