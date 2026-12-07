/**
 * Lot 04 — unified progressive assistance (Jouer + Réciter).
 *
 * Level 1: piece to move (pawn = “pawn”, never destination).
 * Level 2: piece + destination square (castling / promotion aware).
 * Level 3: exact SAN + PGN comment when present.
 *
 * Reveal-full-line stays a separate action (see OpeningRevealLineResult).
 * Never invents strategic text; never auto-advances to the next level.
 */
import type { OpeningExpectedMoveInfo, OpeningHintResult, OpeningRevealMoveResult } from './types.ts';
import { formatAssistArrow, hintCueFromSan, resolveExpectedMoveInfo } from './resolveExpected.ts';

export type AssistPieceKind = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';

export function pieceKindFromSan(san: string): AssistPieceKind {
  const cue = hintCueFromSan(san);
  if (cue === 'K' || cue === 'Q' || cue === 'R' || cue === 'B' || cue === 'N') return cue;
  return 'P';
}

/** i18n key for L1 piece sentence (caller localises). */
export function assistPieceMessageKey(kind: AssistPieceKind): string {
  switch (kind) {
    case 'K':
      return 'openings.assistPieceKing';
    case 'Q':
      return 'openings.assistPieceQueen';
    case 'R':
      return 'openings.assistPieceRook';
    case 'B':
      return 'openings.assistPieceBishop';
    case 'N':
      return 'openings.assistPieceKnight';
    case 'P':
    default:
      return 'openings.assistPiecePawn';
  }
}

/** i18n key for L2 short piece name (never the full SAN). */
export function assistPieceNameKey(kind: AssistPieceKind): string {
  switch (kind) {
    case 'K':
      return 'openings.assistPieceNameKing';
    case 'Q':
      return 'openings.assistPieceNameQueen';
    case 'R':
      return 'openings.assistPieceNameRook';
    case 'B':
      return 'openings.assistPieceNameBishop';
    case 'N':
      return 'openings.assistPieceNameKnight';
    case 'P':
    default:
      return 'openings.assistPieceNamePawn';
  }
}

/**
 * Level 1 — hint: piece class only. Board mode may optionally show a soft
 * from-square highlight via `arrow=null` (no destination arrow).
 */
export function buildLevel1Hint(input: {
  fen: string;
  san: string;
  comment?: string | null;
  plyIndex?: number;
  /** Localised piece sentence, e.g. “Tu dois jouer un fou.” */
  pieceSentence: string;
}): OpeningHintResult | null {
  const expected = resolveExpectedMoveInfo(input);
  if (!expected) return null;
  return {
    level: 'hint',
    cue: input.pieceSentence,
    expected,
    // Lot 04: no destination arrow at level 1.
    arrow: null,
  };
}

/**
 * Level 2 — precise hint: piece + destination (and promotion / castling via SAN).
 * Shows a board arrow when the board is visible.
 */
export function buildLevel2PreciseHint(input: {
  fen: string;
  san: string;
  comment?: string | null;
  plyIndex?: number;
}): OpeningRevealMoveResult | null {
  const expected = resolveExpectedMoveInfo(input);
  if (!expected) return null;
  return {
    level: 'reveal-move',
    expected,
    arrow: formatAssistArrow(expected, 'hint'),
    applied: false,
  };
}

/**
 * Level 3 — reveal the exact move (+ comment). Arrow kind = reveal-move.
 * `applied` is decided by the host (Recite applies; Play does not).
 */
export function buildLevel3RevealMove(input: {
  fen: string;
  san: string;
  comment?: string | null;
  plyIndex?: number;
  applied: boolean;
}): OpeningRevealMoveResult | null {
  const expected = resolveExpectedMoveInfo(input);
  if (!expected) return null;
  return {
    level: 'reveal-move',
    expected: {
      ...expected,
      comment: expected.comment,
    },
    arrow: formatAssistArrow(expected, 'reveal-move'),
    applied: input.applied,
  };
}

/** Destination square for precise-hint copy (castling → king target). */
export function preciseHintDestination(expected: OpeningExpectedMoveInfo): string {
  return expected.to;
}
