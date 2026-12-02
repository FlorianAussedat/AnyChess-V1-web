/**
 * Chess position identity for transposition detection (PR08).
 * Board + side-to-move + castling + *effective* en passant — not halfmove/fullmove.
 */
import { Chess } from 'chess.js';
import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';

/**
 * Raw FEN fields 1–4 (legacy / repertoire index). Prefer `chessPositionKey`
 * for tree transpositions so illegal EP targets do not create false splits.
 */
export function rawPositionKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

/** True when the side to move has at least one legal en-passant capture. */
export function hasLegalEnPassantCapture(fen: string): boolean {
  const parts = fen.trim().split(/\s+/);
  const ep = parts[3] ?? '-';
  if (!ep || ep === '-') return false;
  try {
    const chess = new Chess(fen);
    return chess.moves({ verbose: true }).some((m) => m.flags.includes('e'));
  } catch {
    return false;
  }
}

/**
 * Position identity for the openings tree.
 * Clears EP from the key when no legal EP capture exists (including pinned
 * cases where chess.js refuses the capture).
 */
export function chessPositionKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  const board = parts[0] ?? '';
  const side = parts[1] === 'b' ? 'b' : 'w';
  const castling = parts[2] && parts[2].length > 0 ? parts[2] : '-';
  const epRaw = parts[3] ?? '-';
  const ep = epRaw !== '-' && hasLegalEnPassantCapture(fen) ? epRaw : '-';
  return `${board} ${side} ${castling} ${ep}`;
}

/** @deprecated Use chessPositionKey for PR08 identity. */
export function positionKey(fen: string): string {
  return chessPositionKey(fen);
}

export function normalizeStartFen(fen: string | null | undefined): string {
  const raw = (fen ?? DEFAULT_FEN).trim() || DEFAULT_FEN;
  const parts = raw.split(/\s+/);
  if (parts.length < 4) return DEFAULT_FEN;
  return parts.length >= 6 ? parts.slice(0, 6).join(' ') : `${parts.slice(0, 4).join(' ')} 0 1`;
}

export function sameChessPosition(a: string, b: string): boolean {
  return chessPositionKey(a) === chessPositionKey(b);
}

/** Detect false friends: same pieces but different castling / EP / side. */
export function positionIdentityParts(fen: string): {
  board: string;
  side: string;
  castling: string;
  ep: string;
  effectiveEp: string;
} {
  const [board = '', side = 'w', castling = '-', ep = '-'] = fen.trim().split(/\s+/);
  const effectiveEp = ep !== '-' && hasLegalEnPassantCapture(fen) ? ep : '-';
  return { board, side, castling, ep, effectiveEp };
}
