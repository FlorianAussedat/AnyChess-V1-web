/**
 * Seek the course reader to a nested variant + ply (Voir le cours deep-link).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseReaderPgn } from '../../gameReader/parseReaderPgn.ts';
import {
  currentStudyFen,
  currentStudyNode,
  resolveStudyNodeIdAlongPath,
  seekOpeningStudyState,
} from '../index.ts';

const NESTED = `[Event "Study"]
[White "W"]
[Black "B"]

1. e4 e5 2. Nf3 (2. Nc3 Nf6 3. f4 d5) 2... Nc6 3. Bb5 a6 *`;

const CUSTOM_START = `[Event "Custom"]
[SetUp "1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"]
[White "W"]
[Black "B"]

2. Nf3 Nc6 3. Bb5 *`;

describe('seekOpeningStudyState', () => {
  it('seeks a nested Vienna side-line to the requested ply', () => {
    const parsed = parseReaderPgn(NESTED);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const pathSans = ['e4', 'e5', 'Nc3', 'Nf6', 'f4'];
    const state = seekOpeningStudyState({
      game: parsed.game,
      pathSans,
      ply: 4,
    });
    const node = currentStudyNode(state);
    assert.ok(node);
    assert.equal(node!.san, 'Nf6');
    assert.equal(resolveStudyNodeIdAlongPath(parsed.game, pathSans, 4), node!.id);
  });

  it('prefers an explicit nodeId over path walking', () => {
    const parsed = parseReaderPgn(NESTED);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const vienna = resolveStudyNodeIdAlongPath(
      parsed.game,
      ['e4', 'e5', 'Nc3'],
      3,
    );
    assert.ok(vienna);
    const state = seekOpeningStudyState({
      game: parsed.game,
      nodeId: vienna,
      pathSans: ['e4', 'e5', 'Nf3'],
      ply: 99,
    });
    assert.equal(state.currentNodeId, vienna);
  });

  it('seeks ply 0 to the start of the game', () => {
    const parsed = parseReaderPgn(NESTED);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = seekOpeningStudyState({
      game: parsed.game,
      pathSans: ['e4', 'e5', 'Nf3'],
      ply: 0,
    });
    assert.equal(state.currentNodeId, null);
    assert.equal(currentStudyFen(state), parsed.game.initialFen);
  });

  it('supports custom initial FEN repertoires (Black-side start)', () => {
    const parsed = parseReaderPgn(CUSTOM_START);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const state = seekOpeningStudyState({
      game: parsed.game,
      pathSans: ['Nf3', 'Nc6'],
      ply: 2,
    });
    const node = currentStudyNode(state);
    assert.ok(node);
    assert.equal(node!.san, 'Nc6');
    assert.match(currentStudyFen(state), /2n5/);
    assert.match(currentStudyFen(state), / w /);
  });
});
