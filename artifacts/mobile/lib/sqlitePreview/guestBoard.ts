import { Chess } from 'chess.js';
import type { BoardPiece, LastMove } from '../game/types.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function guestStartFen(initialFen?: string | null): string {
  const trimmed = initialFen?.trim();
  if (!trimmed || trimmed === 'start') return START;
  return trimmed;
}

export function pieceOnBoard(board: (BoardPiece | null)[][], square: string): BoardPiece | null {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return board[8 - rank]?.[file] ?? null;
}

export function boardFromFen(fen: string): (BoardPiece | null)[][] {
  const chess = new Chess(guestStartFen(fen));
  return chess.board().map((row) =>
    row.map((cell) =>
      cell ? { square: cell.square, type: cell.type, color: cell.color } : null,
    ),
  );
}

export function fenAfterMoves(initialFen: string, moves: string[], ply: number): { fen: string; lastMove: LastMove | null } {
  const chess = new Chess(guestStartFen(initialFen));
  let lastMove: LastMove | null = null;
  const target = Math.max(0, Math.min(ply, moves.length));
  for (let index = 0; index < target; index += 1) {
    const played = chess.move(moves[index]!);
    lastMove = { from: played.from, to: played.to };
  }
  return { fen: chess.fen(), lastMove };
}
