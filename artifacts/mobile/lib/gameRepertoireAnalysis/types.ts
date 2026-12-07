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
  | 'out-of-book';

export type GameRepertoireExitCause =
  | 'personal'
  | 'opponent'
  | 'end-of-preparation'
  | 'none';

export type GameRepertoireMoveAnnotation = {
  /** 1-based ply in the game main line. */
  ply: number;
  san: string;
  fenBefore: string;
  fenAfter: string;
  /** Side that played this move. */
  playedBy: 'white' | 'black';
  kind: GameRepertoireMoveKind;
  /** Repertoire continuations known at fenBefore (SAN). */
  knownSans: string[];
  /** Best matching line hit when conforming / alternate. */
  hit: AlternateContinuationHit | null;
  /** True when this ply is the user's side. */
  isUserMove: boolean;
};

export type GameRepertoireReport = {
  gameId: string;
  userSide: 'white' | 'black';
  sideSource: 'explicit' | 'username' | 'prompt-needed';
  openingLabel: string | null;
  matchedLines: {
    fileId: string;
    pathId: string;
    folderId: string;
    displayName: string;
    lineName: string | null;
    reviewEligible: boolean | null;
  }[];
  /** User moves that stayed in repertoire (conforming + alternate). */
  conformingPersonalMoves: number;
  /** Denominator: user moves while still in book (before first exit inclusive of exit move? → before exit only). */
  conformingPersonalDenominator: number;
  firstExitPly: number | null;
  firstExitSan: string | null;
  exitCause: GameRepertoireExitCause;
  preparedMoveAtExit: string | null;
  preparedMovesAtExit: string[];
  fenBeforeExit: string | null;
  annotations: GameRepertoireMoveAnnotation[];
  transpositionReturns: number;
  repertoireLineCount: number;
  indexPlyCount: number;
  analyzedAtIso: string;
  durationMs: number;
};

export type AnalyzeGameInput = {
  game: ImportedChessGame;
  userSide: 'white' | 'black';
  /** Pre-built index for the user's repertoire side. */
  index: import('../repertoire/alternateContinuations.ts').AlternateMoveIndex;
  nowMs?: number;
};

export type ResolvePlayerSideInput = {
  game: ImportedChessGame;
  /** Local profile / platform nicknames (case-insensitive). */
  usernames?: readonly string[] | null;
  /** Explicit override from the user. */
  explicitSide?: 'white' | 'black' | null;
};
