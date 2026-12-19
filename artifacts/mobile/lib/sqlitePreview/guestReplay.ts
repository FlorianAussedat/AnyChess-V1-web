/**
 * Main-line review for a SQLite Essai game.
 * Uses chess.js only: no historical reader, router, or AsyncStorage store.
 */
import { Chess } from 'chess.js';

export type GuestReplayPosition = {
  ply: number;
  maxPly: number;
  fen: string;
  san: string | null;
};

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function startFen(initialFen: string): string {
  const trimmed = initialFen.trim();
  if (!trimmed || trimmed === 'start') return START_FEN;
  return trimmed;
}

export function replayGuestGame(
  initialFen: string,
  moves: string[],
  ply: number,
): GuestReplayPosition {
  const chess = new Chess(startFen(initialFen));
  const maxPly = moves.length;
  const target = Math.max(0, Math.min(ply, maxPly));
  let san: string | null = null;
  for (let index = 0; index < target; index += 1) {
    const played = chess.move(moves[index]!);
    san = played.san;
  }
  return { ply: target, maxPly, fen: chess.fen(), san };
}

export function tryReplayGuestGame(
  initialFen: string,
  moves: string[],
  ply: number,
): GuestReplayPosition | null {
  try {
    return replayGuestGame(initialFen, moves, ply);
  } catch {
    return null;
  }
}
