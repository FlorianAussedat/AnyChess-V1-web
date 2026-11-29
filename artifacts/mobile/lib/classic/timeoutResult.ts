/**
 * Result when a player's clock reaches zero.
 * Draw if the opponent cannot force mate by any legal sequence (FIDE-style).
 */
import type { Chess } from 'chess.js';
import type { ClockColor } from './clockEngine.ts';

type PieceCount = { n: number; b: number; r: number; q: number; p: number };

function countSide(game: Chess, color: 'w' | 'b'): PieceCount {
  const board = game.board();
  const counts: PieceCount = { n: 0, b: 0, r: 0, q: 0, p: 0 };
  for (const row of board) {
    for (const square of row) {
      if (!square || square.color !== color) continue;
      const t = square.type;
      if (t === 'n') counts.n += 1;
      else if (t === 'b') counts.b += 1;
      else if (t === 'r') counts.r += 1;
      else if (t === 'q') counts.q += 1;
      else if (t === 'p') counts.p += 1;
    }
  }
  return counts;
}

/**
 * Whether `color` still has enough material to possibly deliver mate
 * against a lone king (or equivalent dead positions).
 */
export function sideCanMate(game: Chess, color: ClockColor): boolean {
  if (game.isInsufficientMaterial()) return false;
  const c = countSide(game, color);
  if (c.q > 0 || c.r > 0 || c.p > 0) return true;
  // Two minors can mate; single knight or bishop cannot vs lone king.
  const minors = c.n + c.b;
  if (minors >= 2) return true;
  return false;
}

export type TimeoutGameResult = '1-0' | '0-1' | '1/2-1/2';

export function resultOnTimeout(
  game: Chess,
  flagged: ClockColor,
): TimeoutGameResult {
  const winner: ClockColor = flagged === 'w' ? 'b' : 'w';
  if (!sideCanMate(game, winner)) return '1/2-1/2';
  return winner === 'w' ? '1-0' : '0-1';
}

export function timeoutStatusKey(
  result: TimeoutGameResult,
  flagged: ClockColor,
): 'game.timeoutWinWhite' | 'game.timeoutWinBlack' | 'game.timeoutDraw' {
  if (result === '1/2-1/2') return 'game.timeoutDraw';
  if (result === '1-0') return 'game.timeoutWinWhite';
  return 'game.timeoutWinBlack';
}

export function clockAwareMoveTimeMs(input: {
  remainingMs: number;
  incrementMs: number;
  baseMoveTimeMs: number;
}): number {
  const hardCap = Math.max(50, input.remainingMs - 100);
  // Spend a modest slice of the remaining budget; lean on the increment.
  const soft = Math.floor(input.remainingMs / 20) + Math.floor(input.incrementMs * 0.75);
  const budget = Math.min(input.baseMoveTimeMs, soft);
  return Math.min(hardCap, Math.max(80, budget));
}
