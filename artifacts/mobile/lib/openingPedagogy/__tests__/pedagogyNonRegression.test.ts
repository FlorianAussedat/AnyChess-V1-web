/**
 * Final non-regression checks for PR #175 delivery review.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { PEDAGOGY_INDEPENDENT_GAP_MS } from '../config.ts';
import {
  derivePedagogicalStates,
  foldPedagogicalState,
  markIndependentRca,
} from '../derivePedagogicalState.ts';
import { classifyLinePresentation } from '../qualifyPresentation.ts';
import { buildPedagogyPerformance } from '../performanceRates.ts';
import { buildOpeningStatsDashboard } from '../../openingStatsDashboard/buildDashboard.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';
import type { PedagogicalPresentation } from '../types.ts';

const GAP = PEDAGOGY_INDEPENDENT_GAP_MS;
const T0 = Date.parse('2024-01-01T12:00:00.000Z');
const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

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

function stateOf(sessions: OpeningTrainingSession[], events: OpeningMoveAttemptEvent[] = []) {
  return derivePedagogicalStates({
    sessions,
    events,
    lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 0 }],
  }).get('file_a:path_a')!;
}

function evt(
  partial: Partial<OpeningMoveAttemptEvent> & {
    id: string;
    sessionId: string;
    plyIndex: number;
    outcome: OpeningMoveAttemptEvent['outcome'];
  },
): OpeningMoveAttemptEvent {
  return {
    atIso: partial.atIso ?? '2024-01-01T12:00:00.000Z',
    atMs: partial.atMs ?? Date.parse(partial.atIso ?? '2024-01-01T12:00:00.000Z'),
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    line: {
      fileId: 'file_a',
      pathId: 'path_a',
      contentRevision: partial.line?.contentRevision ?? 0,
      chessFingerprint: null,
      side: 'white',
    },
    expectedSan: 'e5',
    fenBefore: 'fen',
    proposedSan: null,
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: false,
    autonomousSuccess: false,
    assisted: false,
    hintUsed: false,
    revealed: false,
    responseTimeMs: null,
    ...partial,
  };
}

describe('§1 first acquisition resets difficulty window', () => {
  it('learning-phase errors do not flip to consolidate on the 3rd RCA', () => {
    const s = stateOf([
      aweAt('e1', T0),
      aweAt('e2', T0 + 60_000),
      rcaAt('s1', T0 + GAP),
      rcaAt('s2', T0 + 2 * GAP),
      rcaAt('s3', T0 + 3 * GAP),
    ]);
    assert.equal(s.state, 'acquired');
    assert.notEqual(s.state, 'consolidate');
  });
});

describe('§2 multi-line session uses per-line events', () => {
  it('does not broadcast session wrongLegal onto a clean sibling line', () => {
    const multi = session({
      id: 'multi',
      lineIds: ['path_a', 'path_b'],
      fileIds: ['file_a', 'file_a'],
      // One user move per line — session expected must match the sum of
      // presented plies so a clean sibling can still qualify as RCA.
      expectedUserMoves: 2,
      presentedUserMoves: 2,
      resolvedUserMoves: 1,
      firstTryCorrect: 1,
      autonomousCorrect: 1,
      wrongLegal: 2,
      revealedCount: 1,
      endedAtIso: iso(T0),
    });
    const events: OpeningMoveAttemptEvent[] = [
      evt({
        id: 'a1',
        sessionId: 'multi',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
        line: {
          fileId: 'file_a',
          pathId: 'path_a',
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
      evt({
        id: 'b1',
        sessionId: 'multi',
        plyIndex: 0,
        outcome: 'wrong-legal',
        line: {
          fileId: 'file_a',
          pathId: 'path_b',
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
    ];
    const map = derivePedagogicalStates({
      sessions: [multi],
      events,
      lines: [
        { fileId: 'file_a', pathId: 'path_a', contentRevision: 0 },
        { fileId: 'file_a', pathId: 'path_b', contentRevision: 0 },
      ],
    });
    const a = map.get('file_a:path_a')!;
    const b = map.get('file_a:path_b')!;
    assert.equal(a.presentations[0]!.kind, 'rca');
    assert.equal(b.presentations[0]!.kind, 'difficult');
  });
});

describe('§3 contentRevision filtering', () => {
  it('skips event-less sessions when current revision > 0', () => {
    const s = session({ id: 'old', endedAtIso: iso(T0) });
    const map = derivePedagogicalStates({
      sessions: [s],
      events: [],
      lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 2 }],
    });
    assert.equal(map.get('file_a:path_a')!.state, 'unworked');
  });

  it('keeps only matching-revision events in a mixed session', () => {
    const s = session({
      id: 'mix',
      endedAtIso: iso(T0),
      expectedUserMoves: 1,
      presentedUserMoves: 1,
      resolvedUserMoves: 1,
      firstTryCorrect: 1,
      autonomousCorrect: 1,
      wrongLegal: 0,
    });
    const events = [
      evt({
        id: 'old',
        sessionId: 'mix',
        plyIndex: 0,
        outcome: 'wrong-legal',
        line: {
          fileId: 'file_a',
          pathId: 'path_a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
      }),
      evt({
        id: 'cur',
        sessionId: 'mix',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
        line: {
          fileId: 'file_a',
          pathId: 'path_a',
          contentRevision: 2,
          chessFingerprint: null,
          side: 'white',
        },
      }),
    ];
    const map = derivePedagogicalStates({
      sessions: [s],
      events,
      lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 2 }],
    });
    const st = map.get('file_a:path_a')!;
    assert.equal(st.presentations.length, 1);
    assert.equal(st.presentations[0]!.kind, 'rca');
    assert.equal(st.presentations[0]!.wrongLegal, false);
  });
});

describe('§4 Learn ledger wiring', () => {
  it('study launches play/recite which persist opening stats', () => {
    const study = read('app/openings/study.tsx');
    assert.match(study, /\/openings\/play/);
    assert.match(study, /\/openings\/continue/);
    assert.match(read('app/openings/play.tsx'), /persistPlayOpeningStats/);
    assert.match(read('app/openings/continue.tsx'), /persistReciteOpeningStats/);
    assert.match(read('lib/repertoire/recordOpeningRevision.ts'), /OPENING_BINARY_MASTERY_WRITES_ENABLED/);
  });
});

describe('§5 limited historical Learning data', () => {
  it('marks learning + limited without inventing RCA', () => {
    const legacy = new Map<string, readonly unknown[]>([
      ['file_a:path_a', ['success', 'success', 'success', 'success']],
    ]);
    const st = derivePedagogicalStates({
      sessions: [],
      events: [],
      lines: [{ fileId: 'file_a', pathId: 'path_a', contentRevision: 0 }],
      legacyBinaryHistoryByLine: legacy,
    }).get('file_a:path_a')!;
    assert.equal(st.state, 'learning');
    assert.equal(st.limitedHistoricalData, true);
    assert.equal(st.independentRcaCount, 0);
  });
});

describe('§6 voluntary interrupts', () => {
  it('empty interrupt → ignored; correct-only → neutral; errors → difficult', () => {
    const empty = classifyLinePresentation({
      session: session({
        id: 'i0',
        status: 'interrupted',
        presentedUserMoves: 0,
        resolvedUserMoves: 0,
        expectedUserMoves: 5,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
      }),
      events: [],
    });
    assert.equal(empty.kind, 'ignored');

    const correctOnly = classifyLinePresentation({
      session: session({
        id: 'i1',
        status: 'interrupted',
        presentedUserMoves: 3,
        resolvedUserMoves: 3,
        expectedUserMoves: 5,
        firstTryCorrect: 3,
        autonomousCorrect: 3,
        wrongLegal: 0,
      }),
      events: [],
    });
    assert.equal(correctOnly.kind, 'neutral');

    const withErr = classifyLinePresentation({
      session: session({
        id: 'i2',
        status: 'interrupted',
        presentedUserMoves: 3,
        resolvedUserMoves: 2,
        wrongLegal: 1,
      }),
      events: [],
    });
    assert.equal(withErr.kind, 'difficult');
  });

  it('interrupted sessions stay out of completed evaluable denominator', () => {
    const snap = buildPedagogyPerformance({
      sessions: [
        session({ id: 'ok', status: 'completed' }),
        session({
          id: 'cut',
          status: 'interrupted',
          presentedUserMoves: 2,
          resolvedUserMoves: 2,
        }),
      ],
      events: [],
    });
    assert.equal(snap.completedEvaluableAttempts, 1);
    assert.equal(snap.interruptedSessions, 1);
  });
});

describe('§7 deterministic first-try ply counting', () => {
  it('same ply counted once regardless of event load order', () => {
    const base = [
      evt({
        id: 'z-late',
        sessionId: 's1',
        plyIndex: 2,
        outcome: 'correct-after-error',
        firstTrySuccess: false,
        atIso: '2024-01-01T12:00:02.000Z',
        atMs: Date.parse('2024-01-01T12:00:02.000Z'),
      }),
      evt({
        id: 'a-first',
        sessionId: 's1',
        plyIndex: 2,
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        atIso: '2024-01-01T12:00:01.000Z',
        atMs: Date.parse('2024-01-01T12:00:01.000Z'),
      }),
    ];
    const forward = buildPedagogyPerformance({
      sessions: [session({ id: 's1' })],
      events: base,
    });
    const reverse = buildPedagogyPerformance({
      sessions: [session({ id: 's1' })],
      events: [...base].reverse(),
    });
    assert.equal(forward.firstTryRate.denominator, 1);
    assert.equal(reverse.firstTryRate.denominator, 1);
    assert.equal(forward.firstTryRate.numerator, reverse.firstTryRate.numerator);
  });
});

describe('§10 volume with dense history', () => {
  it('dashboard-scale derive stays sub-quadratic on 10k lines × dense events', () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => ({
      fileId: `f${i % 200}`,
      pathId: `p${i}`,
      contentRevision: 0,
    }));
    const sessions: OpeningTrainingSession[] = [];
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 2_000; i += 1) {
      const fileId = `f${i % 200}`;
      const pathId = `p${i}`;
      const id = `s${i}`;
      sessions.push(
        session({
          id,
          fileIds: [fileId],
          lineIds: [pathId],
          endedAtIso: iso(T0 + i * 3_600_000),
          startedAtIso: iso(T0 + i * 3_600_000 - 60_000),
        }),
      );
      for (let ply = 0; ply < 4; ply += 1) {
        events.push(
          evt({
            id: `${id}-ply${ply}`,
            sessionId: id,
            plyIndex: ply,
            outcome: 'correct-first-try',
            firstTrySuccess: true,
            autonomousSuccess: true,
            atIso: iso(T0 + i * 3_600_000 + ply * 1000),
            atMs: T0 + i * 3_600_000 + ply * 1000,
            line: {
              fileId,
              pathId,
              contentRevision: 0,
              chessFingerprint: null,
              side: 'white',
            },
          }),
        );
      }
    }
    const t0 = Date.now();
    const map = derivePedagogicalStates({ sessions, events, lines });
    const perf = buildPedagogyPerformance({ sessions, events });
    const ms = Date.now() - t0;
    assert.equal(map.size, 10_000);
    assert.ok(perf.firstTryRate.denominator > 0);
    assert.ok(ms < 20_000, `expected <20s, got ${ms}ms`);
    console.log(
      'PEDAGOGY_VOLUME',
      JSON.stringify({
        ms,
        lines: map.size,
        sessions: sessions.length,
        events: events.length,
        firstTryDen: perf.firstTryRate.denominator,
      }),
    );
  });
});

describe('§11 stack independence guards', () => {
  it('does not import soft-shard body keys from #174', () => {
    const pedagogyIdx = read('lib/openingPedagogy/index.ts');
    assert.doesNotMatch(pedagogyIdx, /repertoire\.body/);
    assert.doesNotMatch(read('lib/openingStatsDashboard/buildDashboard.ts'), /repertoire\.body/);
  });

  it('keeps #171 permanent indicators present in tree/stats wiring', () => {
    // #171 removed the Afficher/Masquer toggle: mastery is always loaded/wired.
    const tree = read('app/openings/tree.tsx');
    assert.doesNotMatch(tree, /showMastery|treeShowMastery|treeHideMastery/);
    assert.match(tree, /pedagogicalStates=\{model\.pedagogicalStates\}/);
    assert.match(tree, /masteryStates=\{model\.masteryStates\}/);
    assert.match(read('components/openings/tree/OpeningTreeNodeSheet.tsx'), /pedagogy/);
    assert.doesNotMatch(read('lib/openingTree/buildModel.ts'), /showMastery === false/);
  });
});

void foldPedagogicalState;
void markIndependentRca;
void buildOpeningStatsDashboard;
void (null as unknown as PedagogicalPresentation);
