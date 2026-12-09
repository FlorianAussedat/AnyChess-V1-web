/**
 * Convert OpeningReviewAttempt (play vs repertoire) into durable opening-stats.
 *
 * When the snapshot exposes error/reveal ply lists and a training path is known,
 * emit faithful per-ply events (expected SAN from path, proposed SAN when
 * captured). Do NOT invent response times, multi-attempt recovery, or
 * correct-after-error outcomes that Play does not track.
 *
 * On a fixed review/study line, a book deviation is a memorization error for
 * that mode. Free folder play without a fixed path keeps session aggregates only.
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
  /** Full SAN path of the drilled line — required for expectedSan on events. */
  pathSans?: readonly string[] | null;
  contentRevision?: number | null;
  chessFingerprint?: string | null;
  trainingSide?: OpeningTrainingSide | null;
  exerciseMode?: Extract<OpeningExerciseModeId, 'play' | 'review'>;
  startedAtIso?: string;
  endedAtIso?: string;
  status?: OpeningSessionStatus;
  sessionId?: string;
  activeDurationMs?: number;
  /** Lot 04 durable bifurcation ledger (persisted on the session row). */
  bifurcation?: Record<string, unknown> | null;
};

function userPlyIndices(pathSans: readonly string[], side: OpeningTrainingSide | null): number[] {
  if (side === 'black') {
    return pathSans.map((_, i) => i).filter((i) => i % 2 === 1);
  }
  // Default white (and null) — even plies are the reviewed side for white lines.
  return pathSans.map((_, i) => i).filter((i) => i % 2 === 0);
}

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

  const atMs = Date.parse(endedAtIso) || Date.now();
  const pathSans = input.pathSans ?? [];
  const errorPlies = new Set(snap.errorPlies ?? []);
  const revealedPlies = new Set(snap.revealedPlies ?? []);
  const hintPlies = new Set(snap.hintPlies ?? []);
  const proposed = snap.errorProposedSans ?? {};
  const events: OpeningMoveAttemptEvent[] = [];

  if (pathSans.length > 0) {
    const userPlies = userPlyIndices(pathSans, input.trainingSide ?? null);
    const signalMax = Math.max(
      -1,
      ...errorPlies,
      ...revealedPlies,
      ...hintPlies,
    );
    // Completed line ≠ perfect: emit every user ply so hints/reveals stay in the ledger.
    const emitAllUserPlies = status === 'completed';

    for (const ply of userPlies) {
      const revealed = revealedPlies.has(ply);
      const hadError = errorPlies.has(ply);
      const hinted = hintPlies.has(ply);
      const beforeOrAtSignal = signalMax >= 0 && ply <= signalMax;

      if (
        !emitAllUserPlies &&
        !revealed &&
        !hadError &&
        !hinted &&
        !beforeOrAtSignal
      ) {
        continue;
      }
      // Incomplete session with no signals → nothing evaluated yet.
      if (
        !emitAllUserPlies &&
        signalMax < 0 &&
        !revealed &&
        !hadError &&
        !hinted
      ) {
        continue;
      }

      let outcome: OpeningMoveAttemptEvent['outcome'];
      let firstTrySuccess = false;
      let autonomousSuccess = false;
      if (revealed) {
        outcome = 'revealed';
      } else if (hadError) {
        outcome = 'wrong-legal';
      } else if (hinted) {
        outcome = 'correct-assisted';
      } else {
        // On-book ply with no sticky error/reveal/hint.
        outcome = 'correct-first-try';
        firstTrySuccess = true;
        autonomousSuccess = true;
      }

      events.push({
        id: newOpeningStatsId('oevt'),
        sessionId,
        line,
        exerciseMode,
        trainingSide: input.trainingSide ?? null,
        plyIndex: ply,
        fenBefore: null,
        expectedSan: pathSans[ply] ?? null,
        proposedSan: proposed[ply] ?? null,
        attemptsOnPly: Math.max(1, snap.wrongAttemptsByPly?.[ply] ?? 0),
        wrongCountOnPly: hadError ? snap.wrongAttemptsByPly?.[ply] ?? 1 : 0,
        firstTrySuccess,
        autonomousSuccess,
        assisted: hinted,
        revealed,
        hintUsed: hinted,
        responseTimeMs: null,
        outcome,
        atMs,
        atIso: endedAtIso,
      });
    }
  }

  const firstTryCorrect = events.length
    ? events.filter((e) => e.firstTrySuccess).length
    : snap.isSuccess && snap.userMovesToFind > 0
      ? snap.userMovesToFind
      : 0;
  const wrongLegal = snap.wrongAttemptsByPly
    ? Object.values(snap.wrongAttemptsByPly).reduce((sum, count) => sum + count, 0)
    : Math.max(0, snap.errorMoveCount);
  const revealedCount = events.length
    ? events.filter((e) => e.revealed).length + (snap.revealedContinuation ? 1 : 0)
    : Math.max(0, snap.revealedMoveCount) + (snap.revealedContinuation ? 1 : 0);
  const autonomousCorrect = events.length
    ? events.filter((e) => e.autonomousSuccess).length
    : firstTryCorrect;

  const bif = input.bifurcation ?? null;
  // Bifurcation history stays on session.bifurcation — never inflate lineIds with
  // composite file:path keys (that falsely marks ordinary Play as multi-line).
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
    presentedUserMoves: events.length
      ? events.length
      : Math.max(0, snap.userMovesToFind),
    resolvedUserMoves: events.length
      ? events.filter(
          (e) =>
            e.outcome === 'correct-first-try' ||
            e.outcome === 'correct-after-error' ||
            e.outcome === 'correct-assisted' ||
            e.outcome === 'correct-after-reveal' ||
            e.outcome === 'revealed',
        ).length
      : Math.max(
          0,
          snap.userMovesToFind - wrongLegal - Math.max(0, snap.revealedMoveCount),
        ),
    firstTryCorrect,
    autonomousCorrect,
    assistedCorrect: Math.max(0, snap.hintsUsed ?? 0),
    wrongLegal,
    technicalErrors: 0,
    hintsUsed: Math.max(0, snap.hintsUsed ?? 0),
    revealedCount,
    fullSolutionRequested: Boolean(snap.revealedContinuation),
    feeling: null,
    bifurcation: bif,
    eventIds: events.map((e) => e.id),
  };

  return { session, events };
}
