/**
 * Chess position identity for transposition detection (PR08).
 * Uses board + side-to-move + castling + en passant — not halfmove/fullmove.
 */
import { DEFAULT_FEN, positionKey } from '../repertoire/repertoireTree.ts';

export { positionKey };

export function normalizeStartFen(fen: string | null | undefined): string {
  const raw = (fen ?? DEFAULT_FEN).trim() || DEFAULT_FEN;
  const parts = raw.split(/\s+/);
  if (parts.length < 4) return DEFAULT_FEN;
  // Keep full FEN for Chess.js; identity uses positionKey.
  return parts.length >= 6 ? parts.slice(0, 6).join(' ') : `${parts.slice(0, 4).join(' ')} 0 1`;
}

export function sameChessPosition(a: string, b: string): boolean {
  return positionKey(a) === positionKey(b);
}

/** Detect false friends: same pieces but different castling / EP / side. */
export function positionIdentityParts(fen: string): {
  board: string;
  side: string;
  castling: string;
  ep: string;
} {
  const [board = '', side = 'w', castling = '-', ep = '-'] = fen.trim().split(/\s+/);
  return { board, side, castling, ep };
}
