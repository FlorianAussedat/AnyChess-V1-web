/**
 * Undo plies until `game.history().length === targetPly`.
 * Used to leave a temporary Stockfish exploration and resume an opening exercise
 * at the position *before* the off-book / wrong move.
 */
import type { Chess } from 'chess.js';

export function restoreGameToPly(game: Chess, targetPly: number): boolean {
  const goal = Math.max(0, Math.floor(targetPly));
  while (game.history().length > goal) {
    if (!game.undo()) return false;
  }
  return game.history().length === goal;
}
