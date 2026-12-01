/**
 * Reconstruct FEN before a ply when the event did not store fenBefore.
 * Returns null when reconstruction is impossible — never invent a position.
 */
import { Chess } from 'chess.js';

export function fenBeforePlyFromSans(
  pathSans: readonly string[],
  plyIndex: number,
  startFen?: string | null,
): string | null {
  if (plyIndex < 0 || plyIndex > pathSans.length) return null;
  try {
    const chess = startFen ? new Chess(startFen) : new Chess();
    for (let i = 0; i < plyIndex; i += 1) {
      const san = pathSans[i];
      if (!san) return null;
      const moved = chess.move(san);
      if (!moved) return null;
    }
    return chess.fen();
  } catch {
    return null;
  }
}

/**
 * Prefer the event's stored fenBefore; otherwise reconstruct from path SANs.
 */
export function resolveFenBeforePly(input: {
  fenBefore: string | null | undefined;
  pathSans: readonly string[] | null | undefined;
  plyIndex: number;
  startFen?: string | null;
}): string | null {
  const stored = input.fenBefore?.trim();
  if (stored) return stored;
  if (!input.pathSans?.length) return null;
  return fenBeforePlyFromSans(input.pathSans, input.plyIndex, input.startFen);
}
