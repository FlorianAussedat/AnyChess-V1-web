/**
 * Opening training statistics — domain types (0.0.8 PR05).
 *
 * Foundations for spaced revision (PR06), dashboards (PR07), and tree
 * aggregates (PR08). Does not implement those UIs or algorithms.
 */

import type { ReciteAttemptOutcome } from '../continueLine/reciteTelemetry.ts';

/** Exercise modes that may produce evaluated opening attempts. */
export type OpeningExerciseModeId =
  | 'recite-line'
  | 'review'
  | 'learn'
  | 'play'
  | 'study-time';

export type OpeningTrainingSide = 'white' | 'black';

/**
 * Canonical classification of a user-evaluated ply.
 * Technical failures are tracked separately and never count as learning errors.
 */
export type OpeningAttemptOutcome =
  | 'correct-first-try'
  | 'correct-after-error'
  | 'correct-assisted'
  | 'correct-after-reveal'
  | 'wrong-legal'
  | 'invalid-input'
  | 'technical-error'
  | 'revealed'
  | 'completed'
  | 'abandoned';

export type OpeningSessionStatus = 'completed' | 'abandoned' | 'interrupted';

/** Stable chess identity for a repertoire line (independent of name/folder/tags). */
export type OpeningLineIdentity = {
  fileId: string;
  /** ContinueLinePath.id = `${startFen}|${sans joined}` when known. */
  pathId: string;
  contentRevision: number;
  /** side|fen|sans fingerprint when available. */
  chessFingerprint: string | null;
  side: OpeningTrainingSide | null;
};

export type OpeningMoveAttemptEvent = {
  id: string;
  sessionId: string;
  line: OpeningLineIdentity;
  exerciseMode: OpeningExerciseModeId;
  trainingSide: OpeningTrainingSide | null;
  /** 0-based half-move index on the line. */
  plyIndex: number;
  /** FEN before the expected user move (when known). */
  fenBefore: string | null;
  expectedSan: string | null;
  proposedSan: string | null;
  attemptsOnPly: number;
  wrongCountOnPly: number;
  firstTrySuccess: boolean;
  autonomousSuccess: boolean;
  assisted: boolean;
  revealed: boolean;
  hintUsed: boolean;
  responseTimeMs: number | null;
  outcome: OpeningAttemptOutcome;
  /** Monotonic ms when available; wall clock also stored. */
  atMs: number;
  atIso: string;
};

export type OpeningTrainingSession = {
  id: string;
  exerciseMode: OpeningExerciseModeId;
  trainingSide: OpeningTrainingSide | null;
  status: OpeningSessionStatus;
  startedAtIso: string;
  endedAtIso: string;
  /** Active training duration (excludes loading / background when measured). */
  activeDurationMs: number;
  lineIds: string[];
  fileIds: string[];
  expectedUserMoves: number;
  presentedUserMoves: number;
  resolvedUserMoves: number;
  firstTryCorrect: number;
  autonomousCorrect: number;
  assistedCorrect: number;
  wrongLegal: number;
  technicalErrors: number;
  hintsUsed: number;
  revealedCount: number;
  /**
   * Optional subjective feeling after the exercise (learning companion).
   * Never affects objective result category, pedagogy, or SRS.
   */
  feeling?: OpeningExerciseFeeling | null;
  /**
   * True when the user asked for the full remaining solution (Play continuation reveal).
   * Distinct from per-ply `revealed` events. null/omitted = unknown for historical rows.
   */
  fullSolutionRequested?: boolean | null;
  /**
   * Lot 04 — durable bifurcation attribution (composite line keys, credit mode).
   * Opaque JSON; never invent when absent on historical rows.
   */
  bifurcation?: Record<string, unknown> | null;
  /** Event ids belonging to this session (dedupe-friendly). */
  eventIds: string[];
};

/** Subjective ease after an exercise — independent of objective result. */
export type OpeningExerciseFeeling = 'hard' | 'hesitant' | 'comfortable';

export type OpeningStatsResetScope = 'line' | 'folder' | 'all' | 'file';

export type OpeningStatsTombstone = {
  id: string;
  scope: OpeningStatsResetScope;
  fileId?: string;
  pathId?: string;
  folderId?: string;
  atIso: string;
  deviceId?: string;
};

export const OPENING_STATS_SCHEMA_VERSION = 1 as const;
export const OPENING_STATS_META_KEY = 'anychess.openingStats.meta.v1';
export const OPENING_STATS_BATCH_PREFIX = 'anychess.openingStats.batch.';

export function openingStatsBatchKey(month: string): string {
  return `${OPENING_STATS_BATCH_PREFIX}${month}.v1`;
}

export function isOpeningStatsBatchKey(key: string): boolean {
  if (!key.startsWith(OPENING_STATS_BATCH_PREFIX) || !key.endsWith('.v1')) {
    return false;
  }
  const mid = key.slice(OPENING_STATS_BATCH_PREFIX.length, -3);
  // Monthly lot: YYYY-MM — or additive sub-lot: YYYY-MM.pN (PR09 soft sharding).
  return /^\d{4}-\d{2}$/.test(mid) || /^\d{4}-\d{2}\.p\d+$/.test(mid);
}

export type OpeningStatsMetaDocument = {
  schemaVersion: typeof OPENING_STATS_SCHEMA_VERSION;
  batchMonths: string[];
  /**
   * Optional PR09 index: month → number of sub-lots (`p0` … `pN-1`).
   * Absent for unsharded months. Older clients ignore this field.
   */
  batchParts?: Record<string, number>;
  tombstones: OpeningStatsTombstone[];
  updatedAt: string;
};

export type OpeningStatsBatchDocument = {
  schemaVersion: typeof OPENING_STATS_SCHEMA_VERSION;
  month: string;
  events: OpeningMoveAttemptEvent[];
  sessions: OpeningTrainingSession[];
  updatedAt: string;
};

export type OpeningStatsRates = {
  evaluatedMoves: number;
  firstTryRate: number | null;
  autonomousRate: number | null;
  assistedRate: number | null;
  revealRate: number | null;
};

export type OpeningLineModeStats = {
  fileId: string;
  pathId: string;
  exerciseMode: OpeningExerciseModeId;
  contentRevision: number | null;
  completedSessions: number;
  abandonedSessions: number;
  movesWorked: number;
  firstTryCorrect: number;
  autonomousCorrect: number;
  assistedCorrect: number;
  revealedCount: number;
  wrongLegal: number;
  lastTrainedAtIso: string | null;
  meanResponseTimeMs: number | null;
  rates: OpeningStatsRates;
};

export type OpeningPlyStats = {
  fileId: string;
  pathId: string;
  exerciseMode: OpeningExerciseModeId;
  plyIndex: number;
  expectedSan: string | null;
  timesAsked: number;
  firstTryCorrect: number;
  wrongLegal: number;
  hintsUsed: number;
  revealedCount: number;
  lastAttemptAtIso: string | null;
  meanResponseTimeMs: number | null;
};

/** Map legacy recite outcomes onto the shared vocabulary. */
export function mapReciteOutcome(
  outcome: ReciteAttemptOutcome,
): OpeningAttemptOutcome {
  switch (outcome) {
    case 'correct-first-try':
      return 'correct-first-try';
    case 'correct-after-error':
      return 'correct-after-error';
    case 'correct-assisted':
      return 'correct-assisted';
    case 'correct-after-reveal':
      return 'correct-after-reveal';
    case 'wrong-legal':
      return 'wrong-legal';
    case 'invalid-input':
      return 'invalid-input';
    case 'hinted':
      // Hint alone does not resolve the ply; converter skips durable event rows
      // and relies on session.hintsUsed. Fallback mapping kept for exhaustiveness.
      return 'technical-error';
    case 'revealed':
      return 'revealed';
    case 'line-revealed':
      return 'revealed';
    case 'completed':
      return 'completed';
    case 'abandoned':
      return 'abandoned';
    default:
      return 'technical-error';
  }
}
