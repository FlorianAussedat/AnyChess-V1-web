/**
 * « Récite la ligne » / Recite the line — pure types (no React / speech).
 *
 * Technical module path remains `continueLine` for storage/route stability.
 * Product mode id is `recite-line` (see reciteTelemetry.ts).
 */
import type { RepertoireMoveChoice } from '../repertoire/types.ts';
import type {
  ReciteAttemptEvent,
  ReciteExerciseModeId,
  ReciteTrainingSide,
} from './reciteTelemetry.ts';

export type ContinueLinePhase =
  | 'loading'
  | 'ready'
  | 'reciting'
  | 'completed'
  | 'failed'
  | 'error';

export type ContinueLineAttemptKind =
  | 'correct'
  | 'wrong'
  | 'recognition-failure'
  | 'ambiguous'
  | 'revealed'
  | 'hinted'
  | 'line-revealed';

export interface ContinueLinePath {
  /** Unique-ish id for recent-history (sans joined). */
  id: string;
  sans: string[];
  /** FEN before each half-move (same length as sans). */
  fensBefore: string[];
  choices: RepertoireMoveChoice[];
  /** Optional source hints from PGN headers. */
  sourceLabel?: string;
}

export interface ContinueLineSessionSnapshot {
  phase: ContinueLinePhase;
  repertoireName: string;
  sourceLabel: string | null;
  /** Folder this line comes from (mixed training). */
  folderId?: string;
  /** Training side for orientation / whose moves the user recites. */
  trainingSide?: ReciteTrainingSide;
  /** Logical exercise mode (always recite-line for this screen). */
  exerciseMode: ReciteExerciseModeId;
  /** Stable line id (ContinueLinePath.id), null before start. */
  lineId: string | null;
  /**
   * Legacy cue moves before the user continues.
   * For Récite la ligne this is always empty (start from ply 0).
   */
  preambleSans: string[];
  /** FEN where the user starts answering. */
  startFen: string;
  /** 0-based ply index of the first half-move of the exercise (always 0 for recite). */
  startPly: number;
  /** Current FEN during recitation (internal board — never shown). */
  currentFen: string;
  /** How many correct user half-moves so far (includes revealed). */
  correctCount: number;
  /** Correct half-moves played since startFen (board.history()). */
  recitedSans: string[];
  /** Book move still expected at the current node (SAN), if any. */
  availableSans: string[];
  /** Last wrong legal SAN on the current ply (cleared after correct/reveal). */
  incorrectSan: string | null;
  /** Valid repertoire alternatives at the failure node (expected branch SAN). */
  validAlternatives: string[];
  /** Remaining branch after failure (legacy; empty while awaiting retry). */
  proposedContinuation: string[];
  /** True when the user reached a repertoire leaf successfully. */
  lineCompleted: boolean;
  errorMessage: string | null;
  /** After a wrong legal move: wait for retry or reveal (board unchanged). */
  awaitingRetry: boolean;
  /** User moves expected on this line for the training side. */
  expectedUserMoves: number;
  /** User moves answered correctly on the first attempt (no prior error/reveal). */
  firstTryCorrect: number;
  /** Every wrong legal attempt (not recognition failures). */
  totalErrors: number;
  /** Times the user revealed the expected move. */
  revealedCount: number;
  /** Times the user asked for a partial hint (never advances the line). */
  hintsUsed: number;
  /** True when the user requested the full remaining continuation. */
  fullSolutionRequested: boolean;
  /** Last opponent SAN auto-played (or null at the very start for White). */
  lastOpponentSan: string | null;
  /** 1-based full-move number of the ply currently expected from the user. */
  expectedFullMoveNumber: number;
  /** 1-based index of the next user move to find (among expectedUserMoves). */
  nextUserMoveIndex: number;
  /** Half-moves already played on the board. */
  progressHalfMoves: number;
  /** Total half-moves on the fixed line. */
  totalHalfMoves: number;
  /** Wall-clock start of beginRecitation (ms). */
  startedAtMs: number | null;
  /** Elapsed ms since start (0 before begin). */
  elapsedMs: number;
}

export interface ContinueLineResult {
  repertoireName: string;
  sourceLabel: string | null;
  trainingSide?: ReciteTrainingSide;
  lineId: string | null;
  exerciseMode: ReciteExerciseModeId;
  correctHalfMoves: number;
  incorrectSan: string | null;
  validAlternatives: string[];
  proposedContinuation: string[];
  lineCompleted: boolean;
  preambleSans: string[];
  expectedUserMoves: number;
  firstTryCorrect: number;
  totalErrors: number;
  revealedCount: number;
  hintsUsed: number;
  fullSolutionRequested: boolean;
  firstTryRatePercent: number | null;
  elapsedMs: number;
  events: readonly ReciteAttemptEvent[];
}
