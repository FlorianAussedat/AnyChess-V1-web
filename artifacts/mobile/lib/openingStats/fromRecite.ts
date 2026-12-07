/**
 * Convert in-memory Récite telemetry into durable opening-stats records.
 */
import type { ReciteSessionSummary } from '../continueLine/reciteTelemetry.ts';
import { RECITE_LINE_MODE_ID } from '../continueLine/reciteTelemetry.ts';
import { buildOpeningLineIdentity, newOpeningStatsId } from './identity.ts';
import { isEvaluatedMoveOutcome, isTechnicalOutcome } from './rates.ts';
import {
  mapReciteOutcome,
  type OpeningMoveAttemptEvent,
  type OpeningSessionStatus,
  type OpeningTrainingSession,
} from './types.ts';

export type ReciteStatsPersistInput = {
  summary: ReciteSessionSummary;
  fileId: string | null | undefined;
  pathId: string | null | undefined;
  contentRevision?: number | null;
  chessFingerprint?: string | null;
  /** Wall-clock start; defaults to endedAt - elapsed. */
  startedAtIso?: string;
  endedAtIso?: string;
  status?: OpeningSessionStatus;
  sessionId?: string;
  /**
   * Override exercise mode (e.g. `review` when Récite is launched from Review).
   * Defaults to recite-line.
   */
  exerciseMode?: 'recite-line' | 'review';
  bifurcation?: Record<string, unknown> | null;
};

export function reciteSummaryToStatsRecords(
  input: ReciteStatsPersistInput,
): { session: OpeningTrainingSession; events: OpeningMoveAttemptEvent[] } | null {
  const summary = input.summary;
  const fileId = input.fileId?.trim();
  const pathId = (input.pathId ?? summary.lineId)?.trim();
  if (!fileId || !pathId) return null;

  const sessionId = input.sessionId ?? newOpeningStatsId('osess');
  const exerciseMode = input.exerciseMode ?? RECITE_LINE_MODE_ID;
  const endedAtIso = input.endedAtIso ?? new Date().toISOString();
  const startedAtIso =
    input.startedAtIso ??
    new Date(Date.parse(endedAtIso) - Math.max(0, summary.elapsedMs)).toISOString();
  const status: OpeningSessionStatus =
    input.status ??
    (summary.abandoned ? 'abandoned' : summary.lineCompleted ? 'completed' : 'interrupted');

  const line = buildOpeningLineIdentity({
    fileId,
    pathId,
    contentRevision: input.contentRevision,
    chessFingerprint: input.chessFingerprint,
    side: summary.trainingSide ?? null,
  });

  const events: OpeningMoveAttemptEvent[] = [];
  for (const ev of summary.events) {
    // Session lifecycle markers are not ply evaluations.
    if (ev.outcome === 'completed' || ev.outcome === 'abandoned') continue;
    // Partial hints are counted on the session (hintsUsed); they do not resolve a ply.
    if (ev.outcome === 'hinted') continue;
    const outcome = mapReciteOutcome(ev.outcome);
    const revealed =
      outcome === 'revealed' ||
      outcome === 'correct-after-reveal' ||
      ev.revealedOnPly === true ||
      ev.outcome === 'line-revealed';
    const hintUsed = ev.hintedOnPly === true;
    const assisted =
      hintUsed ||
      outcome === 'correct-assisted' ||
      ev.assisted === true;
    const firstTrySuccess = ev.firstTrySuccess === true && outcome === 'correct-first-try';
    const autonomousSuccess =
      (outcome === 'correct-first-try' || outcome === 'correct-after-error') &&
      !hintUsed &&
      !revealed;
    const id = newOpeningStatsId('oevt');
    events.push({
      id,
      sessionId,
      line: {
        ...line,
        pathId: ev.lineId || pathId,
      },
      exerciseMode,
      trainingSide: ev.trainingSide ?? summary.trainingSide ?? null,
      plyIndex: ev.plyIndex,
      fenBefore: null,
      expectedSan: ev.expectedSan,
      proposedSan: ev.playedSan ?? null,
      attemptsOnPly: ev.attemptsOnPly,
      wrongCountOnPly: ev.hadErrorOnPly ? Math.max(1, ev.attemptsOnPly) : 0,
      firstTrySuccess,
      autonomousSuccess,
      assisted,
      revealed,
      hintUsed,
      responseTimeMs: ev.responseTimeMs,
      outcome,
      atMs: ev.atMs,
      atIso: new Date(ev.atMs).toISOString(),
    });
  }

  let firstTryCorrect = 0;
  let autonomousCorrect = 0;
  let assistedCorrect = 0;
  let wrongLegal = 0;
  let technicalErrors = 0;
  let revealedCount = 0;
  let resolved = 0;
  for (const ev of events) {
    if (isTechnicalOutcome(ev.outcome)) {
      technicalErrors += 1;
      continue;
    }
    if (!isEvaluatedMoveOutcome(ev.outcome) && ev.outcome !== 'revealed') continue;
    if (
      ev.outcome === 'correct-first-try' ||
      ev.outcome === 'correct-after-error' ||
      ev.outcome === 'correct-assisted' ||
      ev.outcome === 'correct-after-reveal' ||
      ev.outcome === 'revealed'
    ) {
      resolved += 1;
    }
    if (ev.firstTrySuccess) firstTryCorrect += 1;
    if (ev.autonomousSuccess) autonomousCorrect += 1;
    if (ev.assisted) assistedCorrect += 1;
    if (ev.outcome === 'wrong-legal') wrongLegal += 1;
    if (ev.revealed) revealedCount += 1;
  }

  // Prefer summary counters when they are the product source of truth for bilan.
  firstTryCorrect = summary.firstTryCorrect;
  wrongLegal = Math.max(wrongLegal, summary.totalErrors);
  revealedCount = Math.max(revealedCount, summary.revealedCount);
  assistedCorrect = Math.max(assistedCorrect, summary.hintsUsed ?? 0);

  const bif = input.bifurcation ?? null;
  const session: OpeningTrainingSession = {
    id: sessionId,
    exerciseMode,
    trainingSide: summary.trainingSide ?? null,
    status,
    startedAtIso,
    endedAtIso,
    activeDurationMs: Math.max(0, summary.elapsedMs),
    lineIds: [pathId],
    fileIds: [fileId],
    expectedUserMoves: summary.expectedUserMoves,
    presentedUserMoves: events.filter((e) => !isTechnicalOutcome(e.outcome)).length,
    resolvedUserMoves: resolved,
    firstTryCorrect,
    autonomousCorrect: Math.max(autonomousCorrect, firstTryCorrect),
    assistedCorrect,
    wrongLegal,
    technicalErrors,
    hintsUsed: Math.max(0, summary.hintsUsed ?? 0),
    revealedCount,
    fullSolutionRequested:
      summary.fullSolutionRequested === true
        ? true
        : summary.fullSolutionRequested === false
          ? false
          : null,
    feeling: null,
    bifurcation: bif,
    eventIds: events.map((e) => e.id),
  };

  return { session, events };
}
