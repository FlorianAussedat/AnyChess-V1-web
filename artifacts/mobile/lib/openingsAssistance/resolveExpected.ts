/**
 * Resolve expected book move geometry from a FEN + SAN without mutating state.
 */
import { Chess } from 'chess.js';
import type { OpeningExpectedMoveInfo } from './types.ts';

export function resolveExpectedMoveInfo(input: {
  fen: string;
  san: string;
  comment?: string | null;
  plyIndex?: number;
}): OpeningExpectedMoveInfo | null {
  const san = input.san.trim();
  if (!san) return null;
  try {
    const board = new Chess(input.fen);
    const move = board.move(san);
    if (!move) return null;
    const plyIndex = input.plyIndex ?? 0;
    return {
      san: move.san,
      from: move.from,
      to: move.to,
      promotion: move.promotion ?? null,
      comment: input.comment?.trim() ? input.comment.trim() : null,
      fullMoveNumber: Math.floor(plyIndex / 2) + 1,
      sideToMove: move.color === 'w' ? 'white' : 'black',
    };
  } catch {
    return null;
  }
}

/** Blind-mode hint cue: piece letter from SAN (KQRBN or empty for pawn). */
export function hintCueFromSan(san: string): string {
  const trimmed = san.trim();
  if (!trimmed) return '?';
  const first = trimmed[0]!;
  if ('KQRBN'.includes(first)) return first;
  return 'P';
}

export function formatAssistArrow(
  expected: OpeningExpectedMoveInfo,
  kind: 'hint' | 'reveal-move',
): { from: string; to: string; kind: 'hint' | 'reveal-move' } {
  return { from: expected.from, to: expected.to, kind };
}
