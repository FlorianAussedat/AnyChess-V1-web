/**
 * Chess-move vs free-text keyboard architecture contracts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isChessMoveInput, type AnswerInputType } from '../answerInputType.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('AnswerInputType', () => {
  it('distinguishes chess-move from free-text', () => {
    const move: AnswerInputType = 'chess-move';
    const text: AnswerInputType = 'free-text';
    assert.equal(isChessMoveInput(move), true);
    assert.equal(isChessMoveInput(text), false);
  });
});

describe('shared ChessMoveInput / ChessMoveKeypad', () => {
  it('keeps a single keypad implementation with soft-keyboard disabled on chess fields', () => {
    const input = read('components/game/ChessMoveInput.tsx');
    const keypad = read('components/game/ChessMoveKeypad.tsx');
    const freeText = read('components/ChessAnswerInput.tsx');

    assert.match(input, /ChessMoveKeypad/);
    assert.match(input, /ChessKeyboardToggle/);
    assert.match(input, /showSoftInputOnFocus=\{false\}/);
    assert.match(input, /inputType/);
    assert.match(input, /chess-move/);
    assert.match(keypad, /PromotionPicker/);
    assert.match(keypad, /moveKeypadPiecesForNotation/);
    assert.match(freeText, /showSoftInputOnFocus/);
    assert.match(freeText, /free-text/);
  });
});

describe('modes migrated to chess-move keyboard', () => {
  it('wires ChessMoveInput into SAN answer surfaces', () => {
    const files = [
      'components/puzzles/PuzzlePlayingPhase.tsx',
      'components/blind/BlindRecitationPhase.tsx',
      'components/blind/BlindReconstructionPhase.tsx',
      'app/openings/continue.tsx',
      'app/visualisation/nommer.tsx',
    ];
    for (const file of files) {
      const src = read(file);
      assert.match(src, /ChessMoveInput/, file);
      assert.doesNotMatch(src, /ChessAnswerInput/, file);
    }
    assert.match(read('app/openings/continue.tsx'), /autoSubmit/);
  });

  it('keeps Classic, Openings and endgame drills on the shared ChessMoveKeypad (auto-submit)', () => {
    for (const file of [
      'components/ClassicGameScreen.tsx',
      'components/OpeningGameScreen.tsx',
      'components/game/ClassicCommandInputChrome.tsx',
      'app/puzzles/defends-nulle-play.tsx',
      'app/puzzles/finales-theoriques-play.tsx',
    ]) {
      const src = read(file);
      assert.match(src, /ChessMoveKeypad|ClassicCommandInputChrome/, file);
      assert.match(src, /autoSubmit|ClassicCommandInputChrome/, file);
      assert.doesNotMatch(src, /ChessMoveInput/, file);
    }
  });
});

describe('modes intentionally left on native free-text keyboard', () => {
  it('keeps opening-name and mixed mental answers on ChessAnswerInput', () => {
    const quelle = read('app/quiz-ouverture/quelle.tsx');
    const mental = read('app/visualisation/mental.tsx');
    assert.match(quelle, /ChessAnswerInput/);
    assert.match(quelle, /inputType="free-text"/);
    assert.doesNotMatch(quelle, /ChessMoveInput/);
    assert.match(mental, /ChessAnswerInput/);
    assert.match(mental, /inputType="free-text"/);
    assert.doesNotMatch(mental, /ChessMoveInput/);
  });
});
