/**
 * Visual history of completed evaluable exercises (green ✓ / soft-red ✕).
 * Interruptions / non-evaluable sessions are excluded from the strip.
 * Multi-line sessions expand to one cell per finished line.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { expandExerciseAttempts } from './exerciseAttempts.ts';

export type VisualExerciseOutcome = 'perfect' | 'imperfect';

export type VisualExerciseCell = {
  sessionId: string;
  /** Unique per line within a multi-line session. */
  attemptId: string;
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
  wrongLegal: number;
  revealedCount: number;
};

export type VisualExerciseHistory = {
  cells: VisualExerciseCell[];
  perfectCount: number;
  total: number;
  perfectRate: number | null;
};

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
  const attempts = expandExerciseAttempts({
    sessions: input.sessions,
    events: input.events,
    modes: input.modes,
    lineKeySet: input.lineKeySet,
  }).filter((a) => a.evaluableCompleted && a.outcome != null);

  const candidates: VisualExerciseCell[] = attempts.map((a) => {
    const meta = input.lineMeta.get(openingStatsLineKey(a.fileId, a.pathId));
    return {
      sessionId: a.sessionId,
      attemptId: a.attemptId,
      atIso: a.atIso,
      outcome: a.outcome!,
      fileId: a.fileId,
      pathId: a.pathId,
      displayName: meta?.displayName ?? a.pathId,
      folderName: meta?.folderName ?? '',
      side: meta?.side ?? null,
      modality: a.modality,
      exerciseMode: a.exerciseMode,
      firstTryCorrect: a.firstTryDenominator > 0 ? a.firstTryCorrect : null,
      firstTryDenominator: a.firstTryDenominator > 0 ? a.firstTryDenominator : null,
      wrongLegal: a.wrongLegal,
      revealedCount: a.revealedCount,
    };
  });

  candidates.sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    return a.attemptId.localeCompare(b.attemptId);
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
