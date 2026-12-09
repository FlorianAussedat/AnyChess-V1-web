/**
 * Expand training sessions into per-line exercise attempts.
 *
 * A multi-line revision session must contribute one evaluable exercise per
 * finished line — never a single global session cell for integral success /
 * visual history.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { boardPresenceForExerciseMode } from '../openingStats/boardPresence.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  isEvaluatedMoveOutcome,
  isTechnicalOutcome,
} from '../openingStats/rates.ts';
import {
  lineSignalsFromEvents,
  sessionSliceForLine,
} from './qualifyPresentation.ts';
import {
  classifyExerciseResult,
  type ExerciseResultCategory,
} from './exerciseOutcome.ts';
import {
  parseSessionLineId,
  resolveSessionLineRefs,
} from './sessionLineIdentity.ts';

/** @deprecated Prefer resultCategory — kept for binary strip compatibility during migration. */
export type ExerciseAttemptOutcome = 'perfect' | 'imperfect';

export type ExerciseAttempt = {
  /** Stable id: sessionId + line key (unique within a multi-line session). */
  attemptId: string;
  sessionId: string;
  fileId: string;
  pathId: string;
  atIso: string;
  exerciseMode: OpeningExerciseModeId;
  modality: 'with-board' | 'without-board' | 'unclassified';
  status: OpeningTrainingSession['status'];
  /** Four-way exclusive result; null when not evaluable completed. */
  resultCategory: ExerciseResultCategory | null;
  /** Binary projection of resultCategory (perfect vs not). */
  outcome: ExerciseAttemptOutcome | null;
  evaluableCompleted: boolean;
  perfect: boolean;
  unaided: boolean;
  feeling: OpeningTrainingSession['feeling'];
  fullSolutionRequested: boolean | null;
  firstTryCorrect: number;
  firstTryDenominator: number;
  wrongLegal: number;
  revealedCount: number;
  hintsUsed: number;
  activeDurationMs: number;
};

/** @deprecated Prefer parseSessionLineId / resolveSessionLineRefs. */
export function plainPathIdFromSessionLineId(
  lineId: string,
  fileId: string,
): string {
  return (
    parseSessionLineId(lineId, fileId, [fileId])?.pathId ?? lineId.trim()
  );
}

function eventsForLine(
  sessionId: string,
  fileId: string,
  pathId: string,
  events: readonly OpeningMoveAttemptEvent[],
): OpeningMoveAttemptEvent[] {
  return events.filter(
    (e) =>
      e.sessionId === sessionId &&
      e.line.fileId === fileId &&
      e.line.pathId === pathId,
  );
}

/** Select the first evaluable event for each presented user position. */
export function firstEvaluablePlyEvents(
  events: readonly OpeningMoveAttemptEvent[],
): OpeningMoveAttemptEvent[] {
  const ordered = [...events].sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    if (a.atMs !== b.atMs) return a.atMs - b.atMs;
    return a.id.localeCompare(b.id);
  });
  const seen = new Set<string>();
  return ordered.filter((event) => {
    if (isTechnicalOutcome(event.outcome)) return false;
    if (!isEvaluatedMoveOutcome(event.outcome) && event.outcome !== 'revealed') return false;
    const key = `${event.sessionId}:${event.line.fileId}:${event.line.pathId}:${event.plyIndex}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function firstTryCountsFromEvents(
  events: readonly OpeningMoveAttemptEvent[],
): { numerator: number; denominator: number } {
  const presented = firstEvaluablePlyEvents(events);
  return {
    numerator: presented.reduce((count, event) => count + Number(event.firstTrySuccess), 0),
    denominator: presented.length,
  };
}

/**
 * Preferred first-try denominator for a finished attempt:
 * presented (or resolved) user plies — never inflate with unused expected moves.
 */
export function firstTryDenominatorForSession(session: OpeningTrainingSession): number {
  if (session.presentedUserMoves > 0) return session.presentedUserMoves;
  if (session.resolvedUserMoves > 0) return session.resolvedUserMoves;
  return 0;
}

export function expandExerciseAttempts(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  modes?: readonly OpeningExerciseModeId[];
  lineKeySet?: ReadonlySet<string>;
}): ExerciseAttempt[] {
  const modeSet = input.modes ? new Set(input.modes) : null;
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of input.events) {
    if (modeSet && !modeSet.has(e.exerciseMode)) continue;
    const list = eventsBySession.get(e.sessionId) ?? [];
    list.push(e);
    eventsBySession.set(e.sessionId, list);
  }

  const out: ExerciseAttempt[] = [];
  for (const session of input.sessions) {
    if (modeSet && !modeSet.has(session.exerciseMode)) continue;
    const sessionEvents = eventsBySession.get(session.id) ?? [];
    const lineRefs = resolveSessionLineRefs(session);
    if (lineRefs.length === 0) continue;
    const multiLine = lineRefs.length > 1;
    // Session view with plain pathIds paired 1:1 with fileIds (deduped by key).
    const normalizedSession: OpeningTrainingSession = {
      ...session,
      lineIds: lineRefs.map((r) => r.pathId),
      fileIds: lineRefs.map((r) => r.fileId),
    };

    for (const ref of lineRefs) {
      const { fileId, pathId } = ref;
      const lineKey = openingStatsLineKey(fileId, pathId);
      if (input.lineKeySet && !input.lineKeySet.has(lineKey)) continue;

      const lineEvents = eventsForLine(session.id, fileId, pathId, sessionEvents);
      // Multi-line: only count lines that actually have ply activity.
      if (multiLine && lineEvents.length === 0) continue;

      const scoped = sessionSliceForLine({
        session: normalizedSession,
        events: lineEvents,
        preferLineEvents: true,
        allSessionEvents: sessionEvents,
      });
      const hasPly = lineEvents.length > 0;
      const classified = classifyExerciseResult({
        session:
          !multiLine &&
          scoped.fullSolutionRequested &&
          scoped.revealedCount === 0
            ? { ...scoped, revealedCount: 1 }
            : scoped,
        requirePlyDetail: session.exerciseMode === 'play',
        hasPlyEvents: hasPly,
      });
      const evaluableCompleted = classified.evaluableCompleted;
      const resultCategory = evaluableCompleted
        ? classified.category
        : classified.category === 'insufficient-data'
          ? 'insufficient-data'
          : null;
      const perfect = resultCategory === 'perfect';
      const unaided = resultCategory === 'perfect' || resultCategory === 'corrected';

      const fromEvents = firstTryCountsFromEvents(lineEvents);
      const sig = lineSignalsFromEvents(lineEvents);
      const firstTryDenominator =
        fromEvents.denominator > 0
          ? fromEvents.denominator
          : firstTryDenominatorForSession(scoped) ||
            (sig.presentedUserMoves > 0 ? sig.presentedUserMoves : 0);
      const firstTryCorrect =
        fromEvents.denominator > 0
          ? fromEvents.numerator
          : Math.min(scoped.firstTryCorrect, firstTryDenominator);

      out.push({
        attemptId: `${session.id}:${lineKey}`,
        sessionId: session.id,
        fileId,
        pathId,
        atIso: session.endedAtIso || session.startedAtIso,
        exerciseMode: session.exerciseMode,
        modality: boardPresenceForExerciseMode(session.exerciseMode),
        status: session.status,
        resultCategory: resultCategory === 'insufficient-data' ? null : resultCategory,
        outcome: evaluableCompleted ? (perfect ? 'perfect' : 'imperfect') : null,
        evaluableCompleted,
        perfect,
        unaided: evaluableCompleted && unaided,
        feeling: session.feeling ?? null,
        fullSolutionRequested:
          session.fullSolutionRequested === true
            ? true
            : session.fullSolutionRequested === false
              ? false
              : null,
        firstTryCorrect,
        firstTryDenominator,
        wrongLegal: scoped.wrongLegal,
        revealedCount: scoped.revealedCount,
        hintsUsed: scoped.hintsUsed,
        // Attribute full session duration only on single-line; otherwise leave 0
        // for aggregates that sum durations from sessions separately.
        activeDurationMs: multiLine ? 0 : Math.max(0, session.activeDurationMs),
      });
    }
  }

  return out;
}
