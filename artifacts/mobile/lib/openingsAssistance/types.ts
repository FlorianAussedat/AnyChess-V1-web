/**
 * Shared assistance model for Jouer / Réciter openings exercises.
 *
 * Three exclusive assistance levels (product contract):
 * - hint: partial information (from-square or piece class) — never advances the line
 * - reveal-move: shows / applies the next expected move
 * - reveal-line: exposes the full remaining continuation
 *
 * Never auto-reveal after a simple error. Recite stays blind until the user
 * explicitly reveals the board (separate from these levels).
 */

export type OpeningAssistanceLevel = 'hint' | 'reveal-move' | 'reveal-line';

/** Board arrow for a revealed / hinted expected move. */
export type OpeningAssistArrow = {
  from: string;
  to: string;
  /** Semantic role so Codex can style without changing logic. */
  kind: 'hint' | 'reveal-move';
};

export type OpeningExpectedMoveInfo = {
  /** SAN expected on the fixed training branch. */
  san: string;
  from: string;
  to: string;
  promotion?: string | null;
  /** PGN comment on that ply when present (never invented). */
  comment: string | null;
  /** Full-move number (1-based) for display. */
  fullMoveNumber: number;
  /** Whose move it is on the board. */
  sideToMove: 'white' | 'black';
};

export type OpeningHintResult = {
  level: 'hint';
  /** Partial cue — from square only (board visible) or piece letter (blind). */
  cue: string;
  expected: OpeningExpectedMoveInfo;
  arrow: OpeningAssistArrow | null;
};

export type OpeningRevealMoveResult = {
  level: 'reveal-move';
  expected: OpeningExpectedMoveInfo;
  arrow: OpeningAssistArrow;
  /** True when the move was applied to the session board (Recite). */
  applied: boolean;
};

export type OpeningRevealLineResult = {
  level: 'reveal-line';
  /** Remaining SANs from the current ply (inclusive of next expected). */
  remainingSans: string[];
  /** Index of the next expected move inside remainingSans (always 0). */
  nextExpectedIndex: 0;
  expected: OpeningExpectedMoveInfo | null;
  fullSolutionRequested: true;
};

export type OpeningAssistanceSnapshot = {
  hintsUsed: number;
  revealedMoveCount: number;
  fullSolutionRequested: boolean;
  /** Last non-null assist shown to the user (for UI). */
  lastLevel: OpeningAssistanceLevel | null;
  lastExpected: OpeningExpectedMoveInfo | null;
  lastArrow: OpeningAssistArrow | null;
};
