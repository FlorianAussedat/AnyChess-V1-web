/**
 * Récite la ligne — core session tests (no microphone).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import { buildRepertoire, movesForPosition } from '../../repertoire/repertoireTree.ts';
import {
  ContinueLineSession,
  fenAfterSans,
  isBookUci,
  pickStartPly,
  proposedContinuationSans,
  sampleRandomPath,
  voiceSpeedToRate,
  DEFAULT_VOICE_SPEED,
  RECITE_LINE_MODE_ID,
  LEGACY_CONTINUE_LINE_MODE_ID,
  firstTryRatePercent,
  formatElapsedMs,
  reciteBilanMessage,
} from '../index.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { ContinueLineRecentStorage } from '../ContinueLineRecentStorage.ts';

const ITALIAN = `
[Event "Italian"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *
`;

const TWO_BRANCHES = `
[Event "A"]
1. e4 e5 2. Nf3 Nc6 3. Bc4 *
[Event "B"]
1. e4 e5 2. Nf3 Nc6 3. Bb5 *
`;

const WITH_DUP = `
1. e4 e5 2. Nf3 *
1. e4 e5 2. Nf3 Nc6 *
`;

const SHORT_WHITE_ENDS = `
1. e4 e5 2. Nf3 *
`;

const SHORT_BLACK_ENDS = `
1. e4 e5 *
`;

function forceRng(sequence: number[]): () => number {
  let i = 0;
  return () => {
    const v = sequence[i] ?? 0;
    i += 1;
    return v;
  };
}

function fixedPath(sans: string[]) {
  const path = {
    id: `fixed|${sans.join(' ')}`,
    sans: [...sans],
    fensBefore: [] as string[],
    choices: [] as never[],
  };
  const tmp = new Chess();
  for (const san of path.sans) {
    path.fensBefore.push(tmp.fen());
    tmp.move(san);
  }
  return path;
}

function playSan(session: ContinueLineSession, san: string): Move {
  const probe = new Chess(session.snapshot().currentFen);
  const move = probe.move(san);
  assert.ok(move, `expected legal SAN ${san}`);
  return move;
}

describe('sampleRandomPath', () => {
  it('builds a path from a single PGN', () => {
    const rep = buildRepertoire(ITALIAN);
    const path = sampleRandomPath(rep, { rng: () => 0 });
    assert.ok(path);
    assert.ok(path!.sans.length >= 5);
    assert.equal(path!.sans[0], 'e4');
  });

  it('merges duplicate moves across PGNs', () => {
    const rep = buildRepertoire(WITH_DUP);
    const atStart = movesForPosition(rep, new Chess().fen());
    assert.equal(atStart.length, 1);
    assert.equal(atStart[0].san, 'e4');
  });
});

describe('multiple valid continuations', () => {
  it('lists both Bc4 and Bb5 after Nc6', () => {
    const rep = buildRepertoire(TWO_BRANCHES);
    const chess = new Chess();
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) chess.move(san);
    const moves = movesForPosition(rep, chess.fen()).map((m) => m.san).sort();
    assert.deepEqual(moves, ['Bb5', 'Bc4']);
  });

  it('accepts either branch as a book move', () => {
    const rep = buildRepertoire(TWO_BRANCHES);
    const chess = new Chess();
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) chess.move(san);
    const fen = chess.fen();
    const bc4 = chess.move('Bc4')!;
    assert.equal(isBookUci(rep, fen, bc4.from, bc4.to), true);
    chess.undo();
    const bb5 = chess.move('Bb5')!;
    assert.equal(isBookUci(rep, fen, bb5.from, bb5.to), true);
  });
});

describe('pickStartPly (legacy helper kept for other callers)', () => {
  it('returns 0 for short paths', () => {
    assert.equal(pickStartPly(2, { minTail: 3 }), 0);
  });

  it('can start mid-line when long enough', () => {
    const ply = pickStartPly(10, { minTail: 3, rng: () => 0.99 });
    assert.ok(ply >= 0);
    assert.ok(ply <= 7);
  });
});

describe('ContinueLineSession — White start', () => {
  it('user plays White from move one; Black replies from the fixed branch', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    session.start(rep, 'Italien', {
      path,
      startPly: 4, // ignored — recite always starts at 0
      trainingSide: 'white',
    });
    assert.equal(session.getStartPly(), 0);
    assert.equal(session.snapshot().exerciseMode, RECITE_LINE_MODE_ID);
    assert.equal(session.snapshot().expectedUserMoves, 3);

    const begun = session.beginRecitation();
    assert.deepEqual(begun.autoPlayedSans, []);
    assert.equal(session.snapshot().phase, 'reciting');
    assert.equal(session.snapshot().lastOpponentSan, null);

    let result = session.applyChessMove(playSan(session, 'e4'));
    assert.equal(result.kind, 'correct');
    assert.deepEqual(result.autoPlayedSans, ['e5']);
    assert.equal(session.snapshot().correctCount, 1);
    assert.equal(session.snapshot().firstTryCorrect, 1);
    assert.equal(session.snapshot().lastOpponentSan, 'e5');
    assert.deepEqual(session.snapshot().recitedSans, ['e4', 'e5']);

    result = session.applyChessMove(playSan(session, 'Nf3'));
    assert.equal(result.kind, 'correct');
    assert.deepEqual(result.autoPlayedSans, ['Nc6']);

    result = session.applyChessMove(playSan(session, 'Bc4'));
    assert.equal(result.kind, 'correct');
    assert.deepEqual(result.autoPlayedSans, ['Bc5']);
    assert.equal(session.snapshot().phase, 'completed');
    assert.equal(session.snapshot().lineCompleted, true);
    assert.equal(session.snapshot().correctCount, 3);
    assert.equal(session.snapshot().firstTryCorrect, 3);
    assert.equal(session.snapshot().recitedSans.length, 6);
  });
});

describe('ContinueLineSession — Black start', () => {
  it('auto-plays White first, then user recites Black', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']);
    session.start(rep, 'Italien', {
      path,
      trainingSide: 'black',
    });
    assert.equal(session.snapshot().expectedUserMoves, 3);
    const begun = session.beginRecitation();
    assert.deepEqual(begun.autoPlayedSans, ['e4']);
    assert.equal(session.snapshot().correctCount, 0);
    assert.equal(session.snapshot().lastOpponentSan, 'e4');
    assert.deepEqual(session.snapshot().recitedSans, ['e4']);

    const result = session.applyChessMove(playSan(session, 'e5'));
    assert.equal(result.kind, 'correct');
    assert.deepEqual(result.autoPlayedSans, ['Nf3']);
    assert.equal(session.snapshot().correctCount, 1);
    assert.deepEqual(session.snapshot().recitedSans, ['e4', 'e5', 'Nf3']);
  });
});

describe('ContinueLineSession — wrong move + retries + reveal', () => {
  it('keeps the board unchanged on a wrong legal move and allows retry', () => {
    const rep = buildRepertoire(TWO_BRANCHES);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    session.start(rep, 'Test', { path, trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'e4'));
    session.applyChessMove(playSan(session, 'Nf3'));
    // After auto Nc6, White to play Bc4
    assert.deepEqual(session.snapshot().recitedSans, ['e4', 'e5', 'Nf3', 'Nc6']);
    const fenBefore = session.snapshot().currentFen;
    const historyBefore = session.snapshot().recitedSans.slice();

    const wrong = playSan(session, 'a3');
    const result = session.applyChessMove(wrong);
    assert.equal(result.kind, 'wrong');
    assert.equal(session.snapshot().phase, 'reciting');
    assert.equal(session.snapshot().awaitingRetry, true);
    assert.equal(session.snapshot().incorrectSan, 'a3');
    assert.equal(session.snapshot().totalErrors, 1);
    assert.equal(session.snapshot().currentFen, fenBefore);
    assert.deepEqual(session.snapshot().recitedSans, historyBefore);
    assert.deepEqual(session.snapshot().validAlternatives, ['Bc4']);

    const ok = session.applyChessMove(playSan(session, 'Bc4'));
    assert.equal(ok.kind, 'correct');
    assert.equal(session.snapshot().awaitingRetry, false);
    assert.equal(session.snapshot().firstTryCorrect, 2); // e4 + Nf3 first-try; Bc4 after error
    assert.equal(session.snapshot().phase, 'completed');
  });

  it('rejects the other repertoire fork that is not on the selected branch', () => {
    const rep = buildRepertoire(TWO_BRANCHES);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    session.start(rep, 'Test', { path, trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'e4'));
    session.applyChessMove(playSan(session, 'Nf3'));
    const result = session.applyChessMove(playSan(session, 'Bb5'));
    assert.equal(result.kind, 'wrong');
    assert.equal(session.snapshot().phase, 'reciting');
    assert.deepEqual(session.snapshot().validAlternatives, ['Bc4']);
  });

  it('allows multiple wrong attempts on the same ply', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3']);
    session.start(rep, 'Test', { path, trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'a3'));
    session.applyChessMove(playSan(session, 'a4'));
    assert.equal(session.snapshot().totalErrors, 2);
    assert.equal(session.snapshot().phase, 'reciting');
    assert.equal(session.snapshot().progressHalfMoves, 0);
    const ok = session.applyChessMove(playSan(session, 'e4'));
    assert.equal(ok.kind, 'correct');
    assert.equal(session.snapshot().firstTryCorrect, 0);
  });

  it('reveal applies the expected move, records help, and continues', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6']);
    session.start(rep, 'Test', { path, trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'a3'));
    assert.equal(session.snapshot().awaitingRetry, true);

    const revealed = session.revealExpectedMove();
    assert.equal(revealed.kind, 'revealed');
    assert.equal(session.snapshot().revealedCount, 1);
    assert.equal(session.snapshot().awaitingRetry, false);
    assert.deepEqual(revealed.autoPlayedSans, ['e5']);
    assert.deepEqual(session.snapshot().recitedSans, ['e4', 'e5']);
    assert.equal(session.snapshot().firstTryCorrect, 0);

    const ok = session.applyChessMove(playSan(session, 'Nf3'));
    assert.equal(ok.kind, 'correct');
    assert.equal(session.snapshot().firstTryCorrect, 1);
    assert.equal(session.snapshot().phase, 'completed');
  });
});

describe('ContinueLineSession — invalid input', () => {
  it('does not treat recognition failure as a repertoire error', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Italien', {
      rng: forceRng([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      trainingSide: 'white',
    });
    session.beginRecitation();
    const before = session.snapshot().correctCount;
    const errorsBefore = session.snapshot().totalErrors;
    session.recordRecognitionFailure();
    assert.equal(session.snapshot().phase, 'reciting');
    assert.equal(session.snapshot().correctCount, before);
    assert.equal(session.snapshot().totalErrors, errorsBefore);
    assert.equal(session.snapshot().incorrectSan, null);
  });
});

describe('ContinueLineSession — line endings', () => {
  it('completes when the last user move finishes the branch (White)', () => {
    const rep = buildRepertoire(SHORT_WHITE_ENDS);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5', 'Nf3']);
    session.start(rep, 'Test', { path, trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'e4'));
    const result = session.applyChessMove(playSan(session, 'Nf3'));
    assert.equal(result.kind, 'correct');
    assert.deepEqual(result.autoPlayedSans, []);
    assert.equal(session.snapshot().phase, 'completed');
    assert.equal(session.snapshot().correctCount, 2);
  });

  it('completes when the last opponent move finishes after a Black reply', () => {
    const rep = buildRepertoire(SHORT_BLACK_ENDS);
    const session = new ContinueLineSession();
    const path = fixedPath(['e4', 'e5']);
    session.start(rep, 'Test', { path, trainingSide: 'black' });
    session.beginRecitation();
    const result = session.applyChessMove(playSan(session, 'e5'));
    assert.equal(result.kind, 'correct');
    assert.equal(session.snapshot().phase, 'completed');
    assert.equal(session.snapshot().correctCount, 1);
  });

  it('handles a very short White-only line', () => {
    const rep = buildRepertoire('1. e4 *');
    const session = new ContinueLineSession();
    const path = fixedPath(['e4']);
    session.start(rep, 'Short', { path, trainingSide: 'white' });
    session.beginRecitation();
    const result = session.applyChessMove(playSan(session, 'e4'));
    assert.equal(session.snapshot().phase, 'completed');
    assert.equal(result.snapshot.expectedUserMoves, 1);
    assert.equal(result.snapshot.firstTryCorrect, 1);
  });

  it('handles a long Italian line without leaking future moves', () => {
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6'];
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Long', { path: fixedPath(sans), trainingSide: 'white' });
    session.beginRecitation();
    assert.deepEqual(session.snapshot().availableSans, ['e4']);
    assert.equal(session.snapshot().proposedContinuation.length, 0);
    session.applyChessMove(playSan(session, 'e4'));
    assert.deepEqual(session.snapshot().availableSans, ['Nf3']);
    assert.ok(!session.snapshot().recitedSans.includes('d6'));
    assert.ok(!session.snapshot().recitedSans.includes('c3'));
  });
});

describe('ContinueLineSession — bilan + abandon', () => {
  it('computes bilan fields and first-try rate', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    let now = 1_000;
    session.setNow(() => now);
    const path = fixedPath(['e4', 'e5', 'Nf3', 'Nc6']);
    session.start(rep, 'Italien', { path, trainingSide: 'white', sourceLabel: 'Italien' });
    session.beginRecitation();
    now = 1_500;
    session.applyChessMove(playSan(session, 'a3'));
    now = 2_000;
    session.revealExpectedMove();
    now = 2_500;
    session.applyChessMove(playSan(session, 'Nf3'));
    const result = session.getResult();
    assert.ok(result);
    assert.equal(result!.expectedUserMoves, 2);
    assert.equal(result!.firstTryCorrect, 1);
    assert.equal(result!.totalErrors, 1);
    assert.equal(result!.revealedCount, 1);
    assert.equal(result!.firstTryRatePercent, 50);
    assert.equal(result!.elapsedMs, 1_500);
    assert.equal(result!.exerciseMode, RECITE_LINE_MODE_ID);
    assert.ok(result!.events.some((e) => e.outcome === 'revealed'));
  });

  it('records abandon without corrupting history', () => {
    const rep = buildRepertoire(ITALIAN);
    const session = new ContinueLineSession();
    session.start(rep, 'Italien', {
      path: fixedPath(['e4', 'e5', 'Nf3']),
      trainingSide: 'white',
    });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'e4'));
    const summary = session.markAbandoned();
    assert.equal(summary.abandoned, true);
    assert.equal(summary.lineCompleted, false);
    assert.ok(summary.events.some((e) => e.outcome === 'abandoned'));
    assert.deepEqual(session.snapshot().recitedSans, ['e4', 'e5']);
  });
});

describe('telemetry helpers', () => {
  it('keeps legacy continue-line id distinct from recite-line', () => {
    assert.notEqual(RECITE_LINE_MODE_ID, LEGACY_CONTINUE_LINE_MODE_ID);
  });

  it('formats rate and elapsed time', () => {
    assert.equal(firstTryRatePercent(3, 4), 75);
    assert.equal(firstTryRatePercent(0, 0), null);
    assert.equal(formatElapsedMs(5_000), '5s');
    assert.equal(formatElapsedMs(65_000), '1:05');
  });

  it('builds a bilan message with expected fields', () => {
    const msg = reciteBilanMessage({
      lineId: 'x',
      exerciseMode: RECITE_LINE_MODE_ID,
      trainingSide: 'white',
      repertoireName: 'Italien',
      sourceLabel: 'Giuoco Piano',
      expectedUserMoves: 3,
      firstTryCorrect: 2,
      totalErrors: 1,
      revealedCount: 0,
      hintsUsed: 0,
      fullSolutionRequested: false,
      firstTryRatePercent: 67,
      elapsedMs: 12_000,
      lineCompleted: true,
      abandoned: false,
      events: [],
    });
    assert.match(msg, /Giuoco Piano/);
    assert.match(msg, /3/);
    assert.match(msg, /67/);
  });
});

describe('voiceSpeedToRate', () => {
  it('maps 1–10 into a usable speech rate band', () => {
    assert.ok(voiceSpeedToRate(1) < voiceSpeedToRate(DEFAULT_VOICE_SPEED));
    assert.ok(voiceSpeedToRate(10) > voiceSpeedToRate(DEFAULT_VOICE_SPEED));
    assert.equal(voiceSpeedToRate(5), voiceSpeedToRate(DEFAULT_VOICE_SPEED));
  });
});

describe('fenAfterSans / proposedContinuation', () => {
  it('computes cue fen', () => {
    const fen = fenAfterSans(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      ['e4', 'e5'],
    );
    assert.match(fen, /^rnbqkbnr\/pppp1ppp\/8\/4p3\/4P3\/8\/PPPP1PPP\/RNBQKBNR w/);
  });

  it('proposes a first-line continuation', () => {
    const rep = buildRepertoire(ITALIAN);
    const cont = proposedContinuationSans(rep, new Chess().fen(), 6);
    assert.deepEqual(cont.slice(0, 2), ['e4', 'e5']);
  });
});

describe('ContinueLineRecentStorage (historical anti-repeat, not scores)', () => {
  it('stores recent path ids per folder without mode reattribution', async () => {
    const mem = new MemoryKeyValueStorage();
    const store = new ContinueLineRecentStorage(mem);
    await store.pushRecentPathId('f1', 'a b c');
    await store.pushRecentPathId('f1', 'd e');
    const ids = await store.getRecentPathIds('f1');
    assert.deepEqual(ids, ['d e', 'a b c']);
  });
});

describe('historical mode separation', () => {
  it('recite results use recite-line mode id, not legacy continue-line', () => {
    const rep = buildRepertoire('1. e4 *');
    const session = new ContinueLineSession();
    session.start(rep, 'x', { path: fixedPath(['e4']), trainingSide: 'white' });
    session.beginRecitation();
    session.applyChessMove(playSan(session, 'e4'));
    const result = session.getResult();
    assert.equal(result!.exerciseMode, RECITE_LINE_MODE_ID);
    assert.notEqual(result!.exerciseMode, LEGACY_CONTINUE_LINE_MODE_ID);
  });
});
