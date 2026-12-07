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
import {
  parseBifurcationAttribution,
  type SrsCreditMode,
} from '../repertoire/alternateContinuations.ts';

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

export type AttemptBifurcationSwitch = {
  ply: number;
  fromDisplayName: string;
  toDisplayName: string;
  isTransposition: boolean;
};

export type AttemptBifurcationSummary = {
  /** Starting line identity when recorded (Lot 04 started*). */
  startFileId: string;
  startPathId: string;
  startDisplayName: string;
  /** Line actually credited / finished when recorded (credit* / active*). */
  workedFileId: string | null;
  workedPathId: string | null;
  workedDisplayName: string | null;
  /** Lot 04 credit mode — map to FR/EN copy in UI; never show raw enum. */
  creditMode: SrsCreditMode;
  switchedVariant: boolean;
  /** Successive variant changes in chronological order. */
  switches: AttemptBifurcationSwitch[];
  evaluatedFromPly: number;
};

/** Optional resolver for human-readable opening / variant names (historical safe). */
export type AttemptLineNameResolver = (input: {
  fileId: string;
  pathId: string;
}) => string | null | undefined;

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

function resolveLineLabel(
  resolveName: AttemptLineNameResolver | undefined,
  fileId: string,
  pathId: string,
  fallback: string | null | undefined,
): string {
  const resolved = resolveName?.({ fileId, pathId });
  if (resolved && resolved.trim()) return resolved.trim();
  if (fallback && fallback.trim()) return fallback.trim();
  // Historical consultation when the source PGN was deleted/renamed:
  // prefer a durable recorded name over raw pathId when nothing else remains.
  return pathId;
}

function readBifurcation(
  session: OpeningTrainingSession,
  resolveName?: AttemptLineNameResolver,
): AttemptBifurcationSummary | null {
  // Exact Lot 04 decode — do not guess alternate field names.
  const attr = parseBifurcationAttribution(session.bifurcation);
  if (!attr) return null;

  // After switches, `activeLineName` is the final variant — only use it as a
  // start-name fallback when there was no bifurcation.
  const startDisplayName = resolveLineLabel(
    resolveName,
    attr.startedFileId,
    attr.startedPathId,
    attr.bifurcations.length === 0 ? attr.activeLineName : null,
  );
  const workedFileId = attr.creditFileId;
  const workedPathId = attr.creditPathId;
  const workedDisplayName =
    workedFileId && workedPathId
      ? resolveLineLabel(
          resolveName,
          workedFileId,
          workedPathId,
          attr.activeLineName,
        )
      : null;

  const switches: AttemptBifurcationSwitch[] = [];
  let previousName = startDisplayName;
  let previousFileId = attr.startedFileId;
  let previousPathId = attr.startedPathId;
  for (const event of attr.bifurcations) {
    const fromDisplayName = resolveLineLabel(
      resolveName,
      event.fromFileId || previousFileId,
      event.fromPathId || previousPathId,
      previousName,
    );
    const toDisplayName = resolveLineLabel(
      resolveName,
      event.toFileId,
      event.toPathId,
      event.lineName,
    );
    switches.push({
      ply: event.ply,
      fromDisplayName,
      toDisplayName,
      isTransposition: event.isTransposition === true,
    });
    previousName = toDisplayName;
    previousFileId = event.toFileId;
    previousPathId = event.toPathId;
  }

  const switchedVariant =
    switches.length > 0 ||
    attr.startedFileId !== (workedFileId ?? attr.startedFileId) ||
    attr.startedPathId !== (workedPathId ?? attr.startedPathId);

  return {
    startFileId: attr.startedFileId,
    startPathId: attr.startedPathId,
    startDisplayName,
    workedFileId,
    workedPathId,
    workedDisplayName,
    creditMode: attr.creditMode,
    switchedVariant,
    switches,
    evaluatedFromPly: attr.evaluatedFromPly,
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
  /** Resolve opening / variant display names (optional; historical-safe). */
  resolveLineName?: AttemptLineNameResolver;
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
    bifurcation: readBifurcation(session, input.resolveLineName),
  };
}
