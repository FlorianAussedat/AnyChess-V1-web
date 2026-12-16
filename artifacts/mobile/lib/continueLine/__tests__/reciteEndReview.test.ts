/**
 * Post-end board review model for Récite la ligne — display only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { buildRepertoire } from '../../repertoire/repertoireTree.ts';
import { ContinueLineSession } from '../ContinueLineSession.ts';
import {
  buildReciteEndReview,
  expectedMoveHighlight,
  firstErrorPlyIndex,
} from '../reciteEndReview.ts';
import type { ReciteAttemptEvent } from '../reciteTelemetry.ts';
import { RECITE_LINE_MODE_ID } from '../reciteTelemetry.ts';

const START =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function fixedPath(sans: string[]): import('../types.ts').ContinueLinePath {
  const board = new Chess();
  const fensBefore: string[] = [];
  for (const san of sans) {
    fensBefore.push(board.fen());
    board.move(san);
  }
  return {
    id: sans.join(' '),
    sans,
    fensBefore,
    choices: sans.map(() => ({
      san: '',
      uci: '',
      from: '',
      to: '',
      nags: [],
      weight: 1,
      tags: [],
      fenAfter: '',
    })),
  };
}

function playSan(session: ContinueLineSession, san: string) {
  const fen = session.snapshot().currentFen;
  const g = new Chess(fen);
  const m = g.move(san);
  assert.ok(m, san);
  return m;
}

function baseEvent(
  partial: Partial<ReciteAttemptEvent> & Pick<ReciteAttemptEvent, 'outcome' | 'plyIndex'>,
): ReciteAttemptEvent {
  return {
    lineId: 'line',
    exerciseMode: RECITE_LINE_MODE_ID,
    trainingSide: 'white',
    expectedSan: null,
    attemptsOnPly: 0,
    hadErrorOnPly: false,
    revealedOnPly: false,
    firstTrySuccess: false,
    responseTimeMs: null,
    atMs: 0,
    ...partial,
  };
}

describe('buildReciteEndReview', () => {
  it('opens on the final ply after a perfect white line', () => {
    const model = buildReciteEndReview({
      startFen: START,
      theorySans: ['e4', 'e5', 'Nf3'],
      events: [],
      totalErrors: 0,
    });
    assert.equal(model.perfect, true);
    assert.equal(model.firstErrorPlyIndex, null);
    assert.equal(model.initialPlyIndex, 3);
    assert.equal(model.frames.length, 4);
    assert.equal(model.frames[3]!.lastMove?.san, 'Nf3');
  });

  it('opens on the first error ply after a miss (black orientation path)', () => {
    const events = [
      baseEvent({
        outcome: 'wrong-legal',
        plyIndex: 1,
        expectedSan: 'e5',
        playedSan: 'c5',
        trainingSide: 'black',
      }),
      baseEvent({
        outcome: 'correct-after-error',
        plyIndex: 1,
        expectedSan: 'e5',
        trainingSide: 'black',
      }),
    ];
    const model = buildReciteEndReview({
      startFen: START,
      theorySans: ['e4', 'e5', 'Nf3'],
      events,
      totalErrors: 1,
    });
    assert.equal(model.perfect, false);
    assert.equal(model.firstErrorPlyIndex, 1);
    assert.equal(model.initialPlyIndex, 1);
    assert.equal(model.frames[1]!.isErrorPly, true);
    assert.equal(model.frames[1]!.expectedSan, 'e5');
    assert.equal(model.frames[1]!.incorrectSan, 'c5');
  });

  it('highlights the expected move from a fen without mutating stats inputs', () => {
    const fen = new Chess().fen();
    const hl = expectedMoveHighlight(fen, 'e4');
    assert.deepEqual(hl, { from: 'e2', to: 'e4', san: 'e4' });
    assert.equal(firstErrorPlyIndex([]), null);
  });

  it('does not invent events when building from a live completed session', () => {
    const rep = buildRepertoire('1. e4 e5 2. Nf3 *');
    const session = new ContinueLineSession();
    session.start(rep, 'Italien', {
      path: fixedPath(['e4', 'e5', 'Nf3']),
      trainingSide: 'white',
    });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'd4')); // wrong
    session.applyChessMove(playSan(session, 'e4'));
    // opponent e5 auto, then Nf3 user
    session.applyChessMove(playSan(session, 'Nf3'));
    assert.equal(session.snapshot().phase, 'completed');
    const summary = session.getSummary();
    const before = summary.events.length;
    const model = buildReciteEndReview({
      startFen: session.snapshot().startFen,
      theorySans: session.getPath()!.sans,
      events: summary.events,
      totalErrors: summary.totalErrors,
    });
    assert.equal(session.getSummary().events.length, before);
    assert.equal(model.perfect, false);
    assert.equal(model.firstErrorPlyIndex, 0);
    assert.ok(model.frames.length >= 2);
  });
});
