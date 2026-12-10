/**
 * Lot 13C ter — autonomous first-try error rate (Difficultés) + filtered perimeter.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';
import { emptyOpeningReviewLineActivation } from '../../repertoire/openingReviewLineActivation.ts';
import {
  buildForestMovePerformance,
  buildOpeningTree,
  colorFromFirstTryErrorRate,
  difficultyVisualFromPerformance,
  filterForestByPedagogicalPerimeter,
  firstTryErrorRate,
  TREE_FIRST_TRY_ERROR_COLORS,
  TREE_FREQUENT_ERROR_MIN_PRESENTATIONS,
  type OpeningTreeLineRef,
} from '../index.ts';

function line(
  partial: Partial<OpeningTreeLineRef> &
    Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'folder',
    displayName: partial.pathId,
    folderName: 'F',
    side: 'white',
    contentRevision: 0,
    startFen: DEFAULT_FEN,
    favorite: false,
    tags: [],
    ...partial,
  };
}

function ped(
  fileId: string,
  pathId: string,
  state: PedagogicalLineState['state'],
): PedagogicalLineState {
  return {
    fileId,
    pathId,
    contentRevision: 0,
    state,
    independentRcaCount: 0,
    everAcquired: state === 'acquired',
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: 0,
  };
}

function baseEvent(
  partial: Partial<OpeningMoveAttemptEvent> &
    Pick<OpeningMoveAttemptEvent, 'id' | 'sessionId' | 'plyIndex' | 'outcome'>,
): OpeningMoveAttemptEvent {
  return {
    line: {
      fileId: 'f',
      pathId: 'p',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    fenBefore: null,
    expectedSan: null,
    proposedSan: null,
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: false,
    autonomousSuccess: false,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    atMs: 0,
    atIso: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

function success(sessionId: string, plyIndex = 0, at = '2026-01-01T00:00:00.000Z') {
  return baseEvent({
    id: `${sessionId}-ok`,
    sessionId,
    plyIndex,
    outcome: 'correct-first-try',
    firstTrySuccess: true,
    autonomousSuccess: true,
    atIso: at,
  });
}

function hintOnly(sessionId: string, plyIndex = 0) {
  return baseEvent({
    id: `${sessionId}-hint`,
    sessionId,
    plyIndex,
    outcome: 'correct-assisted',
    assisted: true,
    hintUsed: true,
    firstTrySuccess: false,
    autonomousSuccess: false,
  });
}

function revealOnly(sessionId: string, plyIndex = 0) {
  return baseEvent({
    id: `${sessionId}-rev`,
    sessionId,
    plyIndex,
    outcome: 'revealed',
    revealed: true,
    firstTrySuccess: false,
    autonomousSuccess: false,
  });
}

function wrong(sessionId: string, plyIndex = 0) {
  return baseEvent({
    id: `${sessionId}-wrong`,
    sessionId,
    plyIndex,
    outcome: 'wrong-legal',
    wrongCountOnPly: 1,
    firstTrySuccess: false,
    autonomousSuccess: false,
  });
}

describe('Lot 13C ter autonomous first-try error rate', () => {
  it('8 successes + 2 hints without error → 0/8 errors, 0%', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 8; i += 1) {
      events.push(success(`s${i}`, 0, `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`));
    }
    events.push(hintOnly('h0'), hintOnly('h1'));
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.firstTryCorrect, 8);
    assert.equal(perf.firstTryAutonomousErrors, 0);
    assert.equal(perf.firstTryDenominator, 8);
    assert.equal(perf.presentationsHelpBeforeAttempt, 2);
    assert.equal(perf.presentationsWithAssist, 2);
    assert.equal(firstTryErrorRate(perf), 0);
    assert.equal(
      difficultyVisualFromPerformance(perf).color,
      TREE_FIRST_TRY_ERROR_COLORS.none,
    );
  });

  it('8 successes + 2 errors → 2/10 errors, 20%', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 8; i += 1) events.push(success(`ok${i}`));
    events.push(wrong('w0'), wrong('w1'));
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.firstTryDenominator, 10);
    assert.equal(perf.firstTryAutonomousErrors, 2);
    assert.equal(firstTryErrorRate(perf), 0.2);
    assert.equal(
      difficultyVisualFromPerformance(perf).color,
      TREE_FIRST_TRY_ERROR_COLORS.low,
    );
    assert.equal(
      colorFromFirstTryErrorRate(firstTryErrorRate(perf)),
      TREE_FIRST_TRY_ERROR_COLORS.low,
    );
  });

  it('2 reveals only → unevaluated grey (no invented rate)', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events = [revealOnly('r0'), revealOnly('r1')];
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.firstTryDenominator, 0);
    assert.equal(perf.presentationsWithReveal, 2);
    assert.equal(perf.presentationsHelpBeforeAttempt, 2);
    assert.equal(firstTryErrorRate(perf), null);
    assert.equal(
      difficultyVisualFromPerformance(perf).color,
      TREE_FIRST_TRY_ERROR_COLORS.unknown,
    );
  });

  it('error then correction then hint → first attempt is an error', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events = [
      wrong('s1'),
      baseEvent({
        id: 's1-fix',
        sessionId: 's1',
        plyIndex: 0,
        outcome: 'correct-after-error',
        wrongCountOnPly: 1,
        firstTrySuccess: false,
        autonomousSuccess: false,
        atIso: '2026-01-01T00:00:01.000Z',
      }),
      baseEvent({
        id: 's1-hint',
        sessionId: 's1',
        plyIndex: 0,
        outcome: 'correct-assisted',
        assisted: true,
        hintUsed: true,
        wrongCountOnPly: 1,
        firstTrySuccess: false,
        atIso: '2026-01-01T00:00:02.000Z',
      }),
    ];
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.firstTryAutonomousErrors, 1);
    assert.equal(perf.firstTryDenominator, 1);
    assert.equal(perf.presentationsWithAssist, 1);
    assert.equal(perf.presentationsHelpBeforeAttempt, 0);
    assert.equal(firstTryErrorRate(perf), 1);
  });

  it('ambiguous historical firstTrySuccess=false alone invents no error', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events = [
      baseEvent({
        id: 'amb',
        sessionId: 'amb',
        plyIndex: 0,
        outcome: 'completed',
        firstTrySuccess: false,
        autonomousSuccess: false,
        wrongCountOnPly: 0,
      }),
      baseEvent({
        id: 'tech',
        sessionId: 'tech',
        plyIndex: 0,
        outcome: 'technical-error',
        firstTrySuccess: false,
      }),
    ];
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.firstTryAutonomousErrors, 0);
    assert.equal(perf.firstTryDenominator, 0);
    assert.equal(firstTryErrorRate(perf), null);
  });

  it('error on tenth ply does not contaminate the first nine user plies', () => {
    const sans = [
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bb5',
      'a6',
      'Ba4',
      'Nf6',
      'O-O',
      'Be7',
    ];
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: sans, side: 'white' })],
    });
    // White user plies: 0,2,4,6,8 — opponent automatic black plies have no events.
    const events: OpeningMoveAttemptEvent[] = [];
    for (const ply of [0, 2, 4, 6]) {
      events.push(success(`ok-${ply}`, ply));
    }
    events.push(wrong('bad-8', 8));
    const map = buildForestMovePerformance({ forest, events });
    for (const san of ['e4', 'Nf3', 'Bb5', 'Ba4']) {
      const node = [...forest.nodes.values()].find((n) => n.san === san)!;
      const perf = map.get(node.id)!;
      assert.equal(perf.firstTryAutonomousErrors, 0, san);
      assert.equal(firstTryErrorRate(perf), 0, san);
    }
    const o0 = [...forest.nodes.values()].find((n) => n.san === 'O-O')!;
    assert.equal(map.get(o0.id)!.firstTryAutonomousErrors, 1);
    // Opponent nodes stay unevaluated (no user events).
    for (const san of ['e5', 'Nc6', 'a6', 'Nf6']) {
      const node = [...forest.nodes.values()].find((n) => n.san === san)!;
      assert.equal(map.get(node.id)!.firstTryDenominator, 0, san);
      assert.equal(firstTryErrorRate(map.get(node.id)!), null, san);
    }
  });

  it('preserves ≥3 distinct presentations for frequent-error band', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const events = Array.from({ length: TREE_FREQUENT_ERROR_MIN_PRESENTATIONS }, (_, i) =>
      wrong(`fe${i}`, 0),
    );
    const map = buildForestMovePerformance({ forest, events });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = map.get(e4.id)!;
    assert.equal(perf.isFrequentError, true);
    assert.ok(perf.presentationsWithError >= TREE_FREQUENT_ERROR_MIN_PRESENTATIONS);
  });
});

describe('Lot 13C ter filtered perimeter move performance', () => {
  it('Activées filter shows only line A performance on shared e4', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'a', pathId: 'open', pathSans: ['e4', 'e5'], side: 'white' }),
        line({ fileId: 'b', pathId: 'sic', pathSans: ['e4', 'c5'], side: 'white' }),
      ],
    });
    const events: OpeningMoveAttemptEvent[] = [
      // Line A: clean successes on e4
      success('a0'),
      success('a1'),
      success('a2'),
      // Line B: many errors on e4
      ...Array.from({ length: 4 }, (_, i) =>
        baseEvent({
          id: `b-w${i}`,
          sessionId: `b${i}`,
          plyIndex: 0,
          outcome: 'wrong-legal',
          wrongCountOnPly: 1,
          line: {
            fileId: 'b',
            pathId: 'sic',
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
        }),
      ),
    ];
    // Patch line identity on A successes
    for (const e of events.slice(0, 3)) {
      e.line = {
        fileId: 'a',
        pathId: 'open',
        contentRevision: 0,
        chessFingerprint: null,
        side: 'white',
      };
    }

    const global = buildForestMovePerformance({ forest, events });
    const e4Global = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    assert.ok((global.get(e4Global.id)!.firstTryAutonomousErrors ?? 0) >= 4);

    const aKey = openingStatsLineKey('a', 'open');
    const bKey = openingStatsLineKey('b', 'sic');
    const activationSnap = {
      ...emptyOpeningReviewLineActivation(),
      migratedAt: '2026-01-01T00:00:00.000Z',
      lines: {
        [aKey]: { activated: true, updatedAt: '2026-01-01T00:00:00.000Z' },
        [bKey]: { activated: false, updatedAt: '2026-01-01T00:00:00.000Z' },
      },
    };

    const filtered = filterForestByPedagogicalPerimeter({
      source: forest,
      perimeter: 'activated-review',
      ctx: {
        pedagogicalStates: new Map([
          [aKey, ped('a', 'open', 'acquired')],
          [bKey, ped('b', 'sic', 'acquired')],
        ]),
        activationSnap,
        masteryStates: new Map(),
        masteryMode: 'review',
        frequentErrorLineKeys: new Set(),
      },
    });
    assert.equal(filtered.lines.length, 1);
    assert.equal(filtered.lines[0]!.pathId, 'open');

    const displayPerf = buildForestMovePerformance({
      forest: filtered,
      events,
    });
    const e4Display = [...filtered.nodes.values()].find((n) => n.san === 'e4')!;
    const perf = displayPerf.get(e4Display.id)!;
    assert.equal(perf.firstTryAutonomousErrors, 0);
    assert.equal(perf.firstTryDenominator, 3);
    assert.equal(firstTryErrorRate(perf), 0);
    // Node ids remain stable relative to reconstruction (e4 still present).
    assert.ok(filtered.nodes.has(e4Display.id));
  });
});
