/**
 * Lot 04 — Réciter accepts an alternate repertoire continuation without error.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { ContinueLineSession } from '../ContinueLineSession.ts';
import { buildRepertoire } from '../../repertoire/repertoireTree.ts';
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
} from '../../repertoire/alternateContinuations.ts';

const SICILIAN = `
[Event "Sicilian"]
1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 g6 (5... a6 6. Be3 e5) 6. Be3 Bg7 *
`;

describe('Lot 04 recite alternate continuation', () => {
  it('accepts Najdorf a6 while Dragon was the started path — no error', () => {
    const rep = buildRepertoire(SICILIAN);
    const paths = rep.trainingPaths ?? [];
    const dragon = paths.find((p) => p.sans.includes('g6') && !p.sans.includes('a6'));
    assert.ok(dragon);

    const index = buildAlternateMoveIndex(
      alternateMetasFromTrainingPaths(paths, {
        fileId: 'f1',
        folderId: 'folder',
        displayName: 'Sicilian',
        reviewActivated: () => true,
      }),
    );

    const session = new ContinueLineSession();
    session.setAlternateScope({
      index,
      preferFileId: 'f1',
      preferFolderId: 'folder',
    });
    session.start(rep, 'Sicilian', {
      path: dragon,
      trainingSide: 'black',
    });
    session.beginRecitation();

    // Auto-play white book moves until black to move at 5... 
    // beginRecitation already auto-plays opponent from start for black.
    let guard = 0;
    while (session.snapshot().availableSans[0] !== 'g6' && guard < 20) {
      const fen = session.snapshot().currentFen;
      const expected = session.snapshot().availableSans[0];
      if (!expected) break;
      // If it's white's turn in book, session should have auto-played — user moves only.
      const probe = new Chess(fen);
      if (probe.turn() === 'w') break;
      const move = probe.move(expected);
      assert.ok(move);
      const r = session.applyChessMove(move);
      assert.equal(r.kind, 'correct');
      guard += 1;
    }

    const beforeErrors = session.snapshot().totalErrors ?? 0;
    const fen = session.snapshot().currentFen;
    const board = new Chess(fen);
    assert.equal(board.turn(), 'b');
    const najdorf = board.move('a6');
    assert.ok(najdorf);
    const result = session.applyChessMove(najdorf);
    assert.equal(result.kind, 'correct');
    assert.ok(result.variantBanner);
    assert.equal(session.snapshot().totalErrors ?? 0, beforeErrors);
    assert.notEqual(session.snapshot().lineId, dragon.id);
  });
});
