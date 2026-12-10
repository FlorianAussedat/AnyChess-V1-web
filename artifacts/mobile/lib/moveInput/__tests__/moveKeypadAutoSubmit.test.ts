/**
 * Lot 13C ter — position-aware keypad auto-submit (unambiguous legal moves).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMoveKeypadToken, buildMoveKeypadValue } from '../chessMoveKeypad.ts';
import {
  classifyMoveKeypadBuffer,
  isMoveKeypadCastleTypingPrefix,
  moveKeypadReadyToAutoSubmit,
} from '../moveKeypadAutoSubmit.ts';

const here = dirname(fileURLToPath(import.meta.url));
const continuePath = join(here, '../../../app/openings/continue.tsx');

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const AFTER_E4_BLACK = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const BLACK_CC6 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
const EXD5_FEN = 'rnbqkbnr/pppp1ppp/8/3pp3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
const NXF7_FEN = 'r1bqkb1r/ppp2pp1/5n1p/n2Pp1N1/2B5/3P4/PPP2PPP/RNBQK2R w KQkq - 0 7';
const CASTLE_KINGSIDE_FEN =
  'rnbqk2r/pppp1ppp/5n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const CASTLE_BOTH_FEN =
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
const AMBIG_KNIGHTS = '4k3/8/8/8/8/2N3N1/8/4K3 w - - 0 1';
const PROMO_FEN = 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1';
/** White pawn e7 can capture black rook on d8 → promotion. */
const PROMO_CAPTURE_FEN = '3rk3/4P3/8/8/8/8/8/4K3 w - - 0 1';
const PROMO_BLACK_FEN = '4k3/8/8/8/8/8/4p3/K7 b - - 0 1';

describe('moveKeypadReadyToAutoSubmit — structural', () => {
  it('rejects incomplete prefixes', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('C', START, 'fr'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('Cx', START, 'fr'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('e', START, 'fr'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('Dxh', START, 'fr'), false);
  });

  it('blocks castling typing prefixes before O-O-O is complete', () => {
    assert.equal(isMoveKeypadCastleTypingPrefix('O'), true);
    assert.equal(isMoveKeypadCastleTypingPrefix('O-O'), true);
    assert.equal(isMoveKeypadCastleTypingPrefix('O-O-O'), false);
    assert.equal(
      moveKeypadReadyToAutoSubmit('O-O', CASTLE_BOTH_FEN, 'fr'),
      false,
    );
  });
});

describe('moveKeypadReadyToAutoSubmit — unambiguous legal moves', () => {
  it('submits pawn moves c5 and e4', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('c5', AFTER_E4_BLACK, 'fr'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('e4', START, 'en'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('e4', START, 'fr'), true);
  });

  it('submits piece moves Nf3, Cc6, Cxf7, exd5', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('Nf3', AFTER_E4_E5, 'en'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('Cf3', AFTER_E4_E5, 'fr'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('Cc6', BLACK_CC6, 'fr'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('Cxf7', NXF7_FEN, 'fr'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('exd5', EXD5_FEN, 'en'), true);
  });

  it('submits atomic castling keys O-O and O-O-O', () => {
    assert.equal(
      moveKeypadReadyToAutoSubmit('O-O', CASTLE_KINGSIDE_FEN, 'en', {
        insertedToken: 'O-O',
      }),
      true,
    );
    assert.equal(
      moveKeypadReadyToAutoSubmit('O-O-O', CASTLE_BOTH_FEN, 'en', {
        insertedToken: 'O-O-O',
      }),
      true,
    );
  });

  it('submits promotion after piece suffix FR/EN', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('e8=Q', PROMO_FEN, 'en'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('e8=D', PROMO_FEN, 'fr'), true);
  });

  it('waits on promotion rank without piece choice', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('e8', PROMO_FEN, 'en'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('exd8', PROMO_CAPTURE_FEN, 'en'), false);
    assert.equal(classifyMoveKeypadBuffer('e8', PROMO_FEN, 'en'), 'needs-promotion');
    assert.equal(classifyMoveKeypadBuffer('exd8', PROMO_CAPTURE_FEN, 'en'), 'needs-promotion');
    assert.equal(classifyMoveKeypadBuffer('e1', PROMO_BLACK_FEN, 'en'), 'needs-promotion');
    assert.equal(classifyMoveKeypadBuffer('e8=Q', PROMO_FEN, 'en'), 'ready');
    assert.equal(classifyMoveKeypadBuffer('e8=D', PROMO_FEN, 'fr'), 'ready');
    assert.equal(classifyMoveKeypadBuffer('e8=N', PROMO_FEN, 'en'), 'ready');
    assert.equal(classifyMoveKeypadBuffer('e8=R', PROMO_FEN, 'en'), 'ready');
    assert.equal(classifyMoveKeypadBuffer('e8=B', PROMO_FEN, 'en'), 'ready');
    assert.equal(classifyMoveKeypadBuffer('exd8=T', PROMO_CAPTURE_FEN, 'fr'), 'ready');
  });

  it('waits when two knights can reach the same square', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('Ce4', AMBIG_KNIGHTS, 'fr'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('Ne4', AMBIG_KNIGHTS, 'en'), false);
    assert.equal(moveKeypadReadyToAutoSubmit('Nce4', AMBIG_KNIGHTS, 'en'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('Cge4', AMBIG_KNIGHTS, 'fr'), true);
  });

  it('auto-submits wrong-but-legal moves (not tied to pedagogy)', () => {
    assert.equal(moveKeypadReadyToAutoSubmit('a4', START, 'en'), true);
    assert.equal(moveKeypadReadyToAutoSubmit('h6', AFTER_E4_BLACK, 'en'), true);
  });

  it('applyMoveKeypadToken gates with FEN on final key', () => {
    assert.deepEqual(
      applyMoveKeypadToken('e', '4', 'en', { fen: START }),
      { value: 'e4', readyToSubmit: true, needsPromotion: false },
    );
    assert.deepEqual(
      applyMoveKeypadToken('Ce', '4', 'fr', { fen: AMBIG_KNIGHTS }),
      { value: 'Ce4', readyToSubmit: false, needsPromotion: false },
    );
    assert.deepEqual(
      applyMoveKeypadToken('', 'O-O', 'en', { fen: CASTLE_KINGSIDE_FEN }),
      { value: 'O-O', readyToSubmit: true, needsPromotion: false },
    );
    const queenside = applyMoveKeypadToken('', 'O-O-O', 'en', {
      fen: CASTLE_BOTH_FEN,
    });
    assert.equal(queenside.value, 'O-O-O');
    assert.equal(queenside.readyToSubmit, true);
    assert.equal(queenside.needsPromotion, false);

    const promo = applyMoveKeypadToken('e', '8', 'en', { fen: PROMO_FEN });
    assert.equal(promo.value, 'e8');
    assert.equal(promo.readyToSubmit, false);
    assert.equal(promo.needsPromotion, true);

    const promoCap = applyMoveKeypadToken('exd', '8', 'fr', {
      fen: PROMO_CAPTURE_FEN,
    });
    assert.equal(promoCap.value, 'exd8');
    assert.equal(promoCap.needsPromotion, true);
    assert.equal(promoCap.readyToSubmit, false);
  });

  it('ChessMoveKeypad opens promotion when needsPromotion even if not ready', () => {
    const src = readFileSync(
      join(here, '../../../components/game/ChessMoveKeypad.tsx'),
      'utf8',
    );
    assert.match(src, /needsPromotion \|\| readyToSubmit/);
    assert.match(src, /autoSubmitLockRef\.current = true/);
    assert.match(src, /onPromotionChoose[\s\S]*autoSubmitLockRef/);
    assert.match(src, /\[chessNotation, enabled, fen, maybeSubmit, onChangeText, value\]/);
  });

  it('builds common Récrire sequences via keypad tokens', () => {
    assert.equal(buildMoveKeypadValue(['c', '5']), 'c5');
    assert.equal(moveKeypadReadyToAutoSubmit('c5', AFTER_E4_BLACK, 'fr'), true);
  });
});

describe('openings continue (Réciter) keypad contract', () => {
  it('enables auto-submit on ChessMoveInput (board stays hidden in recite)', () => {
    const src = readFileSync(continuePath, 'utf8');
    const inputBlock = src.match(
      /<ChessMoveInput[\s\S]*?testID="continue-move-input"[\s\S]*?\/>/,
    )?.[0];
    assert.ok(inputBlock, 'continue ChessMoveInput block');
    assert.match(inputBlock!, /autoSubmit/);
    assert.match(inputBlock!, /fen=\{snap\.currentFen\}/);
  });
});