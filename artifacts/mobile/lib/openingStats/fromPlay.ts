/**
 * Convert OpeningReviewAttempt (play vs repertoire) into durable opening-stats.
 *
 * The public snapshot is coarse (counts, not per-ply lists). We persist a
 * faithful session summary and do NOT invent per-ply outcomes we cannot prove.
 * Future play instrumentation may emit richer events without breaking this.
 */
import type { OpeningReviewAttemptSnapshot } from '../repertoire/openingReviewAttempt.ts';
import { buildOpeningLineIdentity, newOpeningStatsId } from './identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningSessionStatus,
  OpeningTrainingSession,
  OpeningTrainingSide,
} from './types.ts';

export type PlayStatsPersistInput = {
  snapshot: OpeningReviewAttemptSnapshot;
  fileId: string | null | undefined;
  pathId: string | null | undefined;
  contentRevision?: number | null;
  chessFingerprint?: string | null;
  trainingSide?: OpeningTrainingSide | null;
  exerciseMode?: Extract<OpeningExerciseModeId, 'play' | 'review'>;
  startedAtIso?: string;
  endedAtIso?: string;
  status?: OpeningSessionStatus;
  sessionId?: string;
  activeDurationMs?: number;
};

export function playAttemptToStatsRecords(
  input: PlayStatsPersistInput,
): { session: OpeningTrainingSession; events: OpeningMoveAttemptEvent[] } | null {
  const fileId = input.fileId?.trim();
  const pathId = input.pathId?.trim();
  if (!fileId || !pathId) return null;

  const sessionId = input.sessionId ?? newOpeningStatsId('osess');
  const exerciseMode = input.exerciseMode ?? 'play';
  const endedAtIso = input.endedAtIso ?? new Date().toISOString();
  const startedAtIso = input.startedAtIso ?? endedAtIso;
  const status: OpeningSessionStatus = input.status ?? 'completed';
  const snap = input.snapshot;
  const line = buildOpeningLineIdentity({
    fileId,
    pathId,
    contentRevision: input.contentRevision,
    chessFingerprint: input.chessFingerprint,
    side: input.trainingSide ?? null,
  });

  // Coarse session-only events: one synthetic "line result" marker is avoided —
  // we keep events empty when ply detail is unavailable (do not invent).
  const events: OpeningMoveAttemptEvent[] = [];

  const firstTryCorrect =
    snap.isSuccess && snap.userMovesToFind > 0 ? snap.userMovesToFind : 0;
  const wrongLegal = Math.max(0, snap.errorMoveCount);
  const revealedCount =
    Math.max(0, snap.revealedMoveCount) + (snap.revealedContinuation ? 1 : 0);

  const session: OpeningTrainingSession = {
    id: sessionId,
    exerciseMode,
    trainingSide: input.trainingSide ?? null,
    status,
    startedAtIso,
    endedAtIso,
    activeDurationMs: Math.max(0, input.activeDurationMs ?? 0),
    lineIds: [pathId],
    fileIds: [fileId],
    expectedUserMoves: Math.max(0, snap.userMovesToFind),
    presentedUserMoves: Math.max(0, snap.userMovesToFind),
    resolvedUserMoves: Math.max(
      0,
      snap.userMovesToFind - wrongLegal - Math.max(0, snap.revealedMoveCount),
    ),
    firstTryCorrect,
    autonomousCorrect: firstTryCorrect,
    assistedCorrect: 0,
    wrongLegal,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount,
    eventIds: events.map((e) => e.id),
  };

  return { session, events };
}
