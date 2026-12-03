import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { fenAfterPlayedSan } from '../explorationFen.ts';

describe('fenAfterPlayedSan', () => {
  it('returns the FEN after applying a legal wrong move', () => {
    const start = new Chess().fen();
    const fen = fenAfterPlayedSan(start, 'a4');
    assert.ok(fen);
    assert.equal(new Chess(fen!).get('a4')?.type, 'p');
    assert.equal(new Chess(fen!).turn(), 'b');
  });

  it('returns null for an illegal SAN', () => {
    assert.equal(fenAfterPlayedSan(new Chess().fen(), 'O-O'), null);
    assert.equal(fenAfterPlayedSan(new Chess().fen(), 'Qxh7#'), null);
  });
});
