/**
 * Lot 08 — personal game vs repertoire correspondence (not Stockfish quality).
 */
import type { AlternateContinuationHit } from '../repertoire/alternateContinuations.ts';
import type { ImportedChessGame } from '../gameLibrary/types.ts';

export type GameRepertoireMoveKind =
  | 'conforming'
  | 'alternate-conforming'
  | 'personal-exit'
  | 'opponent-exit'
  | 'end-of-preparation'
  | 'transposition-return'
  | 'undetermined'
  | 'out-of-book'
  | 'uncovered';

export type GameRepertoireExitCause =
  | 'personal'
  | 'opponent'
  | 'end-of-preparation'
  | 'none'
  | 'uncovered';

/**
 * Coverage of the game by the studied-side repertoire.
 * - empty-repertoire: no lines for that side
 * - uncovered: repertoire exists but never matched from the start / custom FEN
 * - covered: at least one in-book hit before leaving (or stayed in book)
 * - invalid-fen: game.initialFen cannot be loaded — analysis aborted
 */
export type GameRepertoireCoverage =
  | 'covered'
  | 'uncovered'
  | 'empty-repertoire'
  | 'invalid-fen';

export type GameRepertoireMatchedLine = {
  fileId: string;
  pathId: string;
  folderId: string;
  displayName: string;
  lineName: string | null;
  reviewEligible: boolean | null;
  /** Composite identity fileId:pathId */
  lineKey: string;
  /**
   * Path ply index for course / tree anchoring for this line
   * (divergence node, or last matched ply when still in book).
   */
  divergencePlyIndex: number | null;
};

export type GameRepertoireMoveAnnotation = {
  /** 1-based ply in the game main line. */
  ply: number;
  /** Full-move number (1, 2, …) for display. */
  moveNumber: number;
  san: string;
  fenBefore: string;
  fenAfter: string;
  playedBy: 'white' | 'black';
  kind: GameRepertoireMoveKind;
  knownSans: string[];
  hit: AlternateContinuationHit | null;
  isUserMove: boolean;
};

export type GameRepertoireReport = {
  gameId: string;
  userSide: 'white' | 'black';
  sideSource: 'explicit' | 'username' | 'prompt-needed';
  coverage: GameRepertoireCoverage;
  openingLabel: string | null;
  /** All lines that matched at least one in-book ply. */
  matchedLines: GameRepertoireMatchedLine[];
  /**
   * Lines that offered continuations at the first divergence position
   * (fileId/pathId identities for pedagogical targeting).
   */
  divergenceLines: GameRepertoireMatchedLine[];
  /**
   * Conformity numerator — user moves that stayed in repertoire
   * (conforming + alternate-conforming + transposition-return counted as success).
   */
  conformingPersonalMoves: number;
  /**
   * Single denominator rule (see conformityRate docs):
   * user success moves + personal-exit moves only.
   * Never includes end-of-preparation, opponent-exit, uncovered, or out-of-book.
   */
  conformingPersonalDenominator: number;
  firstExitPly: number | null;
  firstExitSan: string | null;
  exitCause: GameRepertoireExitCause;
  /** All distinct prepared SANs at fenBeforeExit (not just the first). */
  preparedMovesAtExit: string[];
  fenBeforeExit: string | null;
  /** Ply index into active line at fenBeforeExit when known. */
  divergencePlyIndex: number | null;
  annotations: GameRepertoireMoveAnnotation[];
  /** Count of out→in transitions (each return counted once). */
  transpositionReturns: number;
  repertoireLineCount: number;
  indexPlyCount: number;
  analyzedAtIso: string;
  durationMs: number;
  /** Game fingerprint used for cache identity. */
  gameFingerprint: string;
};

export type AnalyzeGameInput = {
  game: ImportedChessGame;
  userSide: 'white' | 'black';
  index: import('../repertoire/alternateContinuations.ts').AlternateMoveIndex;
  nowMs?: number;
};

export type ResolvePlayerSideInput = {
  game: ImportedChessGame;
  usernames?: readonly string[] | null;
  explicitSide?: 'white' | 'black' | null;
};
