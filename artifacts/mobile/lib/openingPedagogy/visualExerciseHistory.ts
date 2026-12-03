/**
 * Visual history of completed evaluable exercises (green ✓ / soft-red ✕).
 * Interruptions / non-evaluable sessions are excluded from the strip.
 */
import { boardPresenceForExerciseMode } from '../openingStats/boardPresence.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  isEvaluableCompletedSession,
  isPerfectCompletedSession,
} from './performanceRates.ts';

export type VisualExerciseOutcome = 'perfect' | 'imperfect';

export type VisualExerciseCell = {
  sessionId: string;
  atIso: string;
  outcome: VisualExerciseOutcome;
  fileId: string;
  pathId: string;
  displayName: string;
  folderName: string;
  side: 'white' | 'black' | null;
  modality: 'with-board' | 'without-board' | 'unclassified';
  exerciseMode: OpeningExerciseModeId;
  firstTryCorrect: number | null;
  firstTryDenominator: number | null;
};

export type VisualExerciseHistory = {
  cells: VisualExerciseCell[];
  perfectCount: number;
  total: number;
  perfectRate: number | null;
};

function sessionMeta(
  session: OpeningTrainingSession,
  lineMeta: ReadonlyMap<
    string,
    { displayName: string; folderName: string; side: 'white' | 'black' | null }
  >,
): {
  fileId: string;
  pathId: string;
  displayName: string;
  folderName: string;
  side: 'white' | 'black' | null;
} {
  const pathId = session.lineIds[0] ?? '';
  const fileId = session.fileIds[0] ?? '';
  const meta = lineMeta.get(openingStatsLineKey(fileId, pathId));
  return {
    fileId,
    pathId,
    displayName: meta?.displayName ?? pathId,
    folderName: meta?.folderName ?? '',
    side: meta?.side ?? session.trainingSide,
  };
}

export function buildVisualExerciseHistory(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  lineMeta: ReadonlyMap<
    string,
    { displayName: string; folderName: string; side: 'white' | 'black' | null }
  >;
  lineKeySet?: ReadonlySet<string>;
  modes?: readonly OpeningExerciseModeId[];
  /** Default 20 — never pad with empty cells. */
  limit?: number;
}): VisualExerciseHistory {
  const limit = Math.max(0, input.limit ?? 20);
  const modeSet = input.modes ? new Set(input.modes) : null;
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of input.events) {
    if (modeSet && !modeSet.has(e.exerciseMode)) continue;
    if (input.lineKeySet && !input.lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId))) {
      continue;
    }
    const list = eventsBySession.get(e.sessionId) ?? [];
    list.push(e);
    eventsBySession.set(e.sessionId, list);
  }

  const candidates: VisualExerciseCell[] = [];
  for (const s of input.sessions) {
    if (modeSet && !modeSet.has(s.exerciseMode)) continue;
    if (input.lineKeySet) {
      let touch = false;
      for (let i = 0; i < s.lineIds.length; i += 1) {
        const fileId = s.fileIds[i] ?? s.fileIds[0];
        const pathId = s.lineIds[i]!;
        if (fileId && input.lineKeySet.has(openingStatsLineKey(fileId, pathId))) {
          touch = true;
          break;
        }
      }
      if (!touch) continue;
    }
    const hasPly = (eventsBySession.get(s.id) ?? []).length > 0;
    if (!isEvaluableCompletedSession(s, hasPly)) continue;
    const perfect = isPerfectCompletedSession(s, hasPly);
    const meta = sessionMeta(s, input.lineMeta);
    const presence = boardPresenceForExerciseMode(s.exerciseMode);
    const firstTryDen =
      s.presentedUserMoves > 0
        ? s.presentedUserMoves
        : s.resolvedUserMoves > 0
          ? s.resolvedUserMoves
          : null;
    candidates.push({
      sessionId: s.id,
      atIso: s.endedAtIso || s.startedAtIso,
      outcome: perfect ? 'perfect' : 'imperfect',
      ...meta,
      modality: presence,
      exerciseMode: s.exerciseMode,
      firstTryCorrect: firstTryDen != null ? s.firstTryCorrect : null,
      firstTryDenominator: firstTryDen,
    });
  }

  candidates.sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    return a.sessionId.localeCompare(b.sessionId);
  });
  const cells = candidates.slice(Math.max(0, candidates.length - limit));
  const perfectCount = cells.filter((c) => c.outcome === 'perfect').length;
  const total = cells.length;
  return {
    cells,
    perfectCount,
    total,
    perfectRate: total > 0 ? perfectCount / total : null,
  };
}
