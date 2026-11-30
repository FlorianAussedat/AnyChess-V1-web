/**
 * Canonical chess-content identity for opening studies (duplicate detection).
 * Independent of display language / comments / arrows / tags / favorites.
 */
import { Chess } from 'chess.js';
import { buildRepertoire, DEFAULT_FEN } from './repertoireTree.ts';
import type { RepertoireSide } from './storage/types.ts';

export type OpeningChessIdentity = {
  /** Normalized start FEN (piece placement + side + castling + ep). */
  startFen: string;
  /** Repertoire training side when known. */
  side: RepertoireSide | null;
  /** Main-line SANs in English algebraic (chess.js). */
  mainlineSans: string[];
  /** Stable fingerprint string. */
  fingerprint: string;
};

function normalizeFen(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4) return DEFAULT_FEN;
  return `${parts[0]} ${parts[1]} ${parts[2]} ${parts[3]}`;
}

/**
 * Extract the first game's main line as English SANs from start.
 * Comments / NAGs / variations after the first branch are ignored for identity.
 */
export function openingChessIdentityFromPgn(
  pgnText: string,
  side?: RepertoireSide | null,
): OpeningChessIdentity | null {
  const text = pgnText.trim();
  if (!text) return null;
  try {
    const parsed = buildRepertoire(text);
    const path = parsed.trainingPaths?.[0];
    const startFen = normalizeFen(path?.id.split('|')[0] || DEFAULT_FEN);
    let sans = path?.sans ?? [];
    if (sans.length === 0) {
      // Fallback: play tokens with chess.js from FEN in headers if any.
      const chess = new Chess(startFen === normalizeFen(DEFAULT_FEN) ? undefined : startFen);
      try {
        chess.loadPgn(text, { strict: false });
        sans = chess.history();
      } catch {
        sans = [];
      }
    }
    const sideKey = side === 'white' || side === 'black' ? side : 'none';
    const fingerprint = `${sideKey}|${startFen}|${sans.join(' ')}`;
    return {
      startFen,
      side: side === 'white' || side === 'black' ? side : null,
      mainlineSans: sans,
      fingerprint,
    };
  } catch {
    return null;
  }
}

export function sameOpeningChessContent(
  a: OpeningChessIdentity,
  b: OpeningChessIdentity,
): boolean {
  return a.fingerprint === b.fingerprint;
}

/**
 * True when `short` is a strict prefix of `long` (same start + side) but not equal.
 * Used to avoid treating a longer continuation as a duplicate of a shorter line.
 */
export function isStrictMainlinePrefix(
  shorter: OpeningChessIdentity,
  longer: OpeningChessIdentity,
): boolean {
  if (shorter.fingerprint === longer.fingerprint) return false;
  if (shorter.startFen !== longer.startFen) return false;
  if ((shorter.side ?? 'none') !== (longer.side ?? 'none')) return false;
  if (shorter.mainlineSans.length >= longer.mainlineSans.length) return false;
  return shorter.mainlineSans.every((san, i) => san === longer.mainlineSans[i]);
}
