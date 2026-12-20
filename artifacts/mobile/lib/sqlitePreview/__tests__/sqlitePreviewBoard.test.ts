import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { boardFromFen, fenAfterMoves, pieceOnBoard } from '../guestBoard.ts';

const PIXEL_LINE = ['e4', 'd5', 'Nf3', 'c6', 'Bc4', 'g5', 'g4'];

describe('SQLite preview board concordance', () => {
  it('keeps the displayed squares aligned with the FEN after the Pixel classic line', () => {
    const position = fenAfterMoves('start', PIXEL_LINE, PIXEL_LINE.length);
    const chess = new Chess();
    for (const san of PIXEL_LINE) chess.move(san);
    assert.equal(position.fen, chess.fen());
    assert.equal(position.lastMove?.from, 'g2');
    assert.equal(position.lastMove?.to, 'g4');

    const board = boardFromFen(position.fen);
    const expected: Record<string, { type: string; color: 'w' | 'b' } | null> = {
      e2: null,
      e4: { type: 'p', color: 'w' },
      d7: null,
      d5: { type: 'p', color: 'b' },
      g1: null,
      f3: { type: 'n', color: 'w' },
      c7: null,
      c6: { type: 'p', color: 'b' },
      f1: null,
      c4: { type: 'b', color: 'w' },
      g7: null,
      g5: { type: 'p', color: 'b' },
      g2: null,
      g4: { type: 'p', color: 'w' },
    };
    for (const [square, piece] of Object.entries(expected)) {
      const shown = pieceOnBoard(board, square);
      if (!piece) assert.equal(shown, null, square);
      else {
        assert.equal(shown?.type, piece.type, square);
        assert.equal(shown?.color, piece.color, square);
      }
    }

    const occupied = board.flat().filter(Boolean).length;
    const fenBoard = new Chess(position.fen).board().flat().filter(Boolean).length;
    assert.equal(occupied, fenBoard);
    assert.notEqual(position.fen.split(' ')[0], new Chess().fen().split(' ')[0]);
  });

  it('remounts the historical classic screen, whose board state is copied after each move', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
    const classicRoute = readFileSync(join(root, 'sqlitePreview/app/classic.tsx'), 'utf8');
    const classicScreen = readFileSync(join(root, 'components/ClassicGameScreen.tsx'), 'utf8');
    const playState = readFileSync(join(root, 'hooks/useSharedPlayState.ts'), 'utf8');
    assert.match(classicRoute, /app\/classic/);
    assert.match(classicScreen, /ClassicGameScreen/);
    assert.match(playState, /setBoard\(g\.board\(\)/);
    assert.match(playState, /setHistory\(g\.history\(\)\)/);
    assert.doesNotMatch(classicRoute, /boardFromFen\(chess\.fen\(\)\)/);
  });
});
