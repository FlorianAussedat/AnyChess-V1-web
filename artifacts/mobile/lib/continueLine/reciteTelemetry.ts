/**
 * Telemetry / attempt-event shapes for « Récite la ligne ».
 *
 * Collected in-memory during an exercise so later PRs (spaced repetition,
 * per-move mastery dashboards) can persist them without changing the session
 * engine again. This module does not write storage or call Supabase.
 */

export const RECITE_LINE_MODE_ID = 'recite-line' as const;

/** Historical product id of the replaced exercise (UI copy only — not scores). */
export const LEGACY_CONTINUE_LINE_MODE_ID = 'continue-line' as const;

export type ReciteExerciseModeId = typeof RECITE_LINE_MODE_ID;

export type ReciteTrainingSide = 'white' | 'black';

export type ReciteAttemptOutcome =
  | 'correct-first-try'
  | 'correct-after-error'
  | 'correct-after-reveal'
  | 'correct-assisted'
  | 'wrong-legal'
  | 'invalid-input'
  | 'hinted'
  | 'revealed'
  | 'line-revealed'
  | 'completed'
  | 'abandoned';

/**
 * One atomic observation about a user interaction on a fixed line.
 * Stable line id = ContinueLinePath.id (`${startFen}|${sans joined}`).
 */
export type ReciteAttemptEvent = {
  lineId: string;
  exerciseMode: ReciteExerciseModeId;
  trainingSide: ReciteTrainingSide;
  /** 0-based index into the full recorded line (half-moves). */
  plyIndex: number;
  /** SAN expected on the fixed branch at this ply (user moves only). */
  expectedSan: string | null;
  /** SAN the user actually entered on wrong-legal (display / end review). */
  playedSan?: string | null;
  /** Attempts already made on this ply before this event (0 = first try). */
  attemptsOnPly: number;
  hadErrorOnPly: boolean;
  revealedOnPly: boolean;
  /** Partial hint used on this ply (does not advance). */
  hintedOnPly?: boolean;
  /** Assisted (hint) success when the ply is later solved. */
  assisted?: boolean;
  /** Reveal flag mirrored for stats converters. */
  revealed?: boolean;
  firstTrySuccess: boolean;
  /** Autonomous success (no hint/reveal on the ply). */
  autonomousSuccess?: boolean;
  responseTimeMs: number | null;
  outcome: ReciteAttemptOutcome;
  atMs: number;
};

export type ReciteSessionSummary = {
  lineId: string | null;
  exerciseMode: ReciteExerciseModeId;
  trainingSide: ReciteTrainingSide | undefined;
  repertoireName: string;
  sourceLabel: string | null;
  expectedUserMoves: number;
  firstTryCorrect: number;
  totalErrors: number;
  revealedCount: number;
  hintsUsed: number;
  fullSolutionRequested: boolean;
  /** 0–100, or null when there were no user moves to find. */
  firstTryRatePercent: number | null;
  elapsedMs: number;
  lineCompleted: boolean;
  abandoned: boolean;
  events: readonly ReciteAttemptEvent[];
};

export function firstTryRatePercent(
  firstTryCorrect: number,
  expectedUserMoves: number,
): number | null {
  if (expectedUserMoves <= 0) return null;
  return Math.round((100 * firstTryCorrect) / expectedUserMoves);
}

export function formatElapsedMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m <= 0) return `${s}s`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
