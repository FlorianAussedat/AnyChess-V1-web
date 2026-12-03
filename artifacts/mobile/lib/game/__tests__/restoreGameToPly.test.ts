import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { restoreGameToPly } from '../restoreGameToPly.ts';

describe('restoreGameToPly', () => {
  it('undoes back to the ply before a wrong move', () => {
    const game = new Chess();
    game.move('e4');
    game.move('e5');
    game.move('Nf3');
    // Wrong / exploration move
    game.move('a6');
    assert.equal(game.history().length, 4);

    const resumePly = 3; // keep e4 e5 Nf3 — drop a6
    assert.equal(restoreGameToPly(game, resumePly), true);
    assert.equal(game.history().length, 3);
    assert.deepEqual(game.history(), ['e4', 'e5', 'Nf3']);
  });

  it('restores to the start when the first move was wrong', () => {
    const game = new Chess();
    game.move('a4');
    assert.equal(restoreGameToPly(game, 0), true);
    assert.equal(game.history().length, 0);
    assert.match(game.fen(), /^rnbqkbnr\/pppppppp\/8\/8\/8\/8\/PPPPPPPP\/RNBQKBNR w /);
  });

  it('is a no-op when already at the target ply', () => {
    const game = new Chess();
    game.move('e4');
    game.move('e5');
    assert.equal(restoreGameToPly(game, 2), true);
    assert.deepEqual(game.history(), ['e4', 'e5']);
  });
});
