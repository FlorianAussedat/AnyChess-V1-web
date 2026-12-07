/**
 * Reconstruct per-attempt error detail from ledger events.
 * Never invents missing proposed SAN / FEN — marks detailUnavailable instead.
 */
import { expandExerciseAttempts } from './exerciseAttempts.ts';
import { Chess } from 'chess.js';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';
import {
  classifyExerciseResult,
  type ExerciseResultCategory,
} from './exerciseOutcome.ts';
import { boardPresenceForExerciseMode } from '../openingStats/boardPresence.ts';

export type AttemptErrorPly = {
  plyIndex: number;
  expectedSan: string | null;
  /** Incorrect SANs observed on this ply (ordered). */
  incorrectSans: string[];
  wrongCountOnPly: number;
  hintUsed: boolean;
  revealed: boolean;
  fenBefore: string | null;
  detailUnavailable: boolean;
};

export type AttemptBifurcationSummary = {
  /** Starting line identity when recorded. */
  startFileId: string | null;
  startPathId: string | null;
  /** Line actually credited / finished when recorded. */
  workedFileId: string | null;
  workedPathId: string | null;
  /** Lot 04 credit mode when present on the session. */
  creditMode: 'full' | 'partial-from-join' | 'withheld' | string | null;
  switchedVariant: boolean;
};

export type AttemptDetailModel = {
  sessionId: string;
  attemptId: string;
  fileId: string;
  pathId: string;
  atIso: string;
  activeDurationMs: number;
  modality: 'with-board' | 'without-board' | 'unclassified';
  exerciseMode: OpeningTrainingSession['exerciseMode'];
  trainingSide: OpeningTrainingSession['trainingSide'];
  resultCategory: ExerciseResultCategory | null;
  evaluableCompleted: boolean;
  firstTryCorrect: number;
  firstTryDenominator: number;
  wrongLegal: number;
  hintsUsed: number;
  /**
   * Revealed-move count for display.
   * `0` = confirmed none; `null` = unavailable (never invent 0 from missing/invalid data).
   */
  revealedCount: number | null;
  fullSolutionRequested: boolean | null;
  feeling: OpeningTrainingSession['feeling'];
  errors: AttemptErrorPly[];
  legacyDetailLimited: boolean;
  /** Lot 04 bifurcation attribution when present on the session ledger. */
  bifurcation: AttemptBifurcationSummary | null;
};

function readBifurcation(
  session: OpeningTrainingSession,
  fileId: string,
  pathId: string,
): AttemptBifurcationSummary | null {
  const raw = session.bifurcation;
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const startFileId =
    typeof row.startFileId === 'string'
      ? row.startFileId
      : typeof row.originFileId === 'string'
        ? row.originFileId
        : null;
  const startPathId =
    typeof row.startPathId === 'string'
      ? row.startPathId
      : typeof row.originPathId === 'string'
        ? row.originPathId
        : null;
  const workedFileId =
    typeof row.workedFileId === 'string'
      ? row.workedFileId
      : typeof row.finalFileId === 'string'
        ? row.finalFileId
        : fileId;
  const workedPathId =
    typeof row.workedPathId === 'string'
      ? row.workedPathId
      : typeof row.finalPathId === 'string'
        ? row.finalPathId
        : pathId;
  const creditMode =
    typeof row.creditMode === 'string'
      ? row.creditMode
      : typeof row.credit === 'string'
        ? row.credit
        : null;
  const switchedVariant =
    Boolean(row.switchedVariant) ||
    (startFileId != null &&
      startPathId != null &&
      (startFileId !== workedFileId || startPathId !== workedPathId));
  return {
    startFileId,
    startPathId,
    workedFileId,
    workedPathId,
    creditMode,
    switchedVariant,
  };
}

function finiteNonNegCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function fenBeforeFromSans(
  pathSans: readonly string[] | null | undefined,
  plyIndex: number,
  startFen?: string | null,
): string | null {
  if (!pathSans || plyIndex < 0) return null;
  try {
    const g = new Chess(startFen || undefined);
    for (let i = 0; i < plyIndex && i < pathSans.length; i += 1) {
      const san = pathSans[i];
      if (!san) return null;
      const mv = g.move(san);
      if (!mv) return null;
    }
    return g.fen();
  } catch {
    return null;
  }
}

export function buildAttemptDetail(input: {
  session: OpeningTrainingSession;
  events: readonly OpeningMoveAttemptEvent[];
  fileId: string;
  pathId: string;
  pathSans?: readonly string[] | null;
  startFen?: string | null;
}): AttemptDetailModel | null {
  const { session, fileId, pathId } = input;
  if (!session.lineIds.some((id, i) => id === pathId && (session.fileIds[i] ?? session.fileIds[0]) === fileId)) {
    return null;
  }
  const lineEvents = input.events
    .filter(
      (e) =>
        e.sessionId === session.id &&
        e.line.fileId === fileId &&
        e.line.pathId === pathId &&
        !isTechnicalOutcome(e.outcome),
    )
    .sort((a, b) => a.atMs - b.atMs || a.id.localeCompare(b.id));

  const attempt = expandExerciseAttempts({ sessions: [session], events: lineEvents,
    lineKeySet: new Set([`${fileId}:${pathId}`]) })[0];
  if (!attempt) return null;
  const multiLine = session.lineIds.length > 1;
  const classified = classifyExerciseResult({
    session, requirePlyDetail: session.exerciseMode === 'play', hasPlyEvents: lineEvents.length > 0,
  });

  const byPly = new Map<number, OpeningMoveAttemptEvent[]>();
  for (const e of lineEvents) {
    const list = byPly.get(e.plyIndex) ?? [];
    list.push(e);
    byPly.set(e.plyIndex, list);
  }

  const errors: AttemptErrorPly[] = [];
  let legacyDetailLimited = lineEvents.length === 0;
  for (const [plyIndex, plyEvents] of [...byPly.entries()].sort((a, b) => a[0] - b[0])) {
    const hadWrong = plyEvents.some(
      (e) => e.outcome === 'wrong-legal' || e.wrongCountOnPly > 0,
    );
    const revealed = plyEvents.some((e) => e.revealed || e.outcome === 'revealed');
    const hintUsed = plyEvents.some((e) => e.hintUsed || e.assisted);
    if (!hadWrong && !revealed && !hintUsed) continue;

    const incorrectSans = plyEvents
      .filter((e) => e.outcome === 'wrong-legal' || (e.proposedSan && e.wrongCountOnPly > 0 && e.proposedSan !== e.expectedSan))
      .map((e) => e.proposedSan)
      .filter((s): s is string => Boolean(s && s.trim()));

    const expectedSan =
      plyEvents.map((e) => e.expectedSan).find((s) => s && s.trim()) ??
      input.pathSans?.[plyIndex] ??
      null;
    const fenFromEvent = plyEvents.map((e) => e.fenBefore).find((f) => f && f.trim()) ?? null;
    const fenBefore =
      fenFromEvent ?? fenBeforeFromSans(input.pathSans, plyIndex, input.startFen);
    const detailUnavailable = incorrectSans.length === 0 && hadWrong;

    if (detailUnavailable) legacyDetailLimited = true;

    errors.push({
      plyIndex,
      expectedSan,
      incorrectSans,
      wrongCountOnPly: Math.max(
        0,
        ...plyEvents.map((e) => e.wrongCountOnPly),
        plyEvents.filter((event) => event.outcome === 'wrong-legal').length,
        hadWrong ? 1 : 0,
      ),
      hintUsed,
      revealed,
      fenBefore,
      detailUnavailable,
    });
  }

  const observedReveals = errors.filter((error) => error.revealed).length;
  const sessionReveals = finiteNonNegCount(session.revealedCount);
  const attemptReveals = finiteNonNegCount(attempt.revealedCount);
  // Strict boolean — never pass `undefined`/`null` through Number(...).
  const includesFullSolution =
    session.fullSolutionRequested === true &&
    (session.exerciseMode === 'play' || session.exerciseMode === 'review') &&
    (sessionReveals ?? 0) > observedReveals;

  let revealedCount: number | null;
  if (multiLine) {
    revealedCount = attemptReveals ?? (lineEvents.length > 0 ? observedReveals : null);
  } else if (sessionReveals == null) {
    // Missing/invalid ledger field: prefer observed event reveals, else unavailable.
    revealedCount = lineEvents.length > 0 ? observedReveals : null;
  } else {
    revealedCount = Math.max(0, sessionReveals - (includesFullSolution ? 1 : 0));
  }

  return {
    sessionId: session.id,
    attemptId: `${session.id}:${fileId}:${pathId}`,
    fileId,
    pathId,
    atIso: session.endedAtIso || session.startedAtIso,
    activeDurationMs: attempt.activeDurationMs,
    modality: boardPresenceForExerciseMode(session.exerciseMode),
    exerciseMode: session.exerciseMode,
    trainingSide: session.trainingSide,
    resultCategory: attempt.resultCategory ?? (session.status === 'abandoned' || session.status === 'interrupted'
      ? 'interrupted' : multiLine ? 'insufficient-data' : classified.category),
    evaluableCompleted: attempt.evaluableCompleted,
    firstTryCorrect: attempt.firstTryCorrect,
    firstTryDenominator: attempt.firstTryDenominator,
    wrongLegal: multiLine
      ? (session.exerciseMode === 'recite-line'
        ? lineEvents.filter((event) => event.outcome === 'wrong-legal').length
        : errors.reduce((sum, error) => sum + error.wrongCountOnPly, 0))
      : session.wrongLegal,
    hintsUsed: multiLine ? attempt.hintsUsed : session.hintsUsed,
    revealedCount,
    fullSolutionRequested:
      multiLine ? null : session.fullSolutionRequested === true
        ? true
        : session.fullSolutionRequested === false
          ? false
          : null,
    feeling: session.feeling ?? null,
    errors,
    legacyDetailLimited,
    bifurcation: readBifurcation(session, fileId, pathId),
  };
}
