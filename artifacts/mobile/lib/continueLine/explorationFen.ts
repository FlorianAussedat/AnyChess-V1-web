/**
 * Build the FEN after applying a wrong (but legal) move for temporary
 * Stockfish exploration. The recite session board itself stays unchanged.
 */
import { Chess } from 'chess.js';

export function fenAfterPlayedSan(
  startFen: string,
  playedSan: string,
): string | null {
  const game = new Chess(startFen);
  const legal = game.moves({ verbose: true });
  const match = legal.find((m) => m.san === playedSan);
  if (!match) return null;
  const moved = game.move({
    from: match.from,
    to: match.to,
    promotion: match.promotion || 'q',
  });
  if (!moved) return null;
  return game.fen();
}
