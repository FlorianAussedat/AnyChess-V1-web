/**
 * Visual history of completed evaluable exercises (four exclusive result colors)
 * plus interrupted-with-work cells (grey). Empty interruptions stay out.
 * Multi-line sessions expand to one cell per finished line.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { expandExerciseAttempts } from './exerciseAttempts.ts';
import {
  buildExerciseResultDistribution,
  type ExerciseResultCategory,
  type ExerciseResultDistribution,
} from './exerciseOutcome.ts';

export type VisualExerciseOutcome = ExerciseResultCategory;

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
  hintsUsed: number;
  feeling: OpeningTrainingSession['feeling'];
};

export type VisualExerciseHistory = {
  cells: VisualExerciseCell[];
  /** @deprecated Prefer distribution.perfect — kept for existing callers. */
  perfectCount: number;
  total: number;
  perfectRate: number | null;
  /** Exact counts for the cells currently shown in the strip. */
  distribution: ExerciseResultDistribution;
  /** Perfect + corrected among strip cells. */
  unaidedCount: number;
  unaidedRate: number | null;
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
  }).filter((a) => {
    if (a.status === 'completed') return a.evaluableCompleted || a.firstTryDenominator > 0;
    // Interrupted with real work → grey cell (not a finished exercise category).
    return (
      (a.status === 'interrupted' || a.status === 'abandoned') &&
      (a.firstTryDenominator > 0 || a.wrongLegal > 0 || a.revealedCount > 0)
    );
  });

  const candidates: VisualExerciseCell[] = attempts.map((a) => {
    const meta = input.lineMeta.get(openingStatsLineKey(a.fileId, a.pathId));
    const outcome: VisualExerciseOutcome =
      a.evaluableCompleted && a.resultCategory != null
        ? a.resultCategory
        : a.status === 'completed' ? 'insufficient-data' : 'interrupted';
    return {
      sessionId: a.sessionId,
      attemptId: a.attemptId,
      atIso: a.atIso,
      outcome,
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
      hintsUsed: a.hintsUsed,
      feeling: a.feeling ?? null,
    };
  });

  candidates.sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    return a.attemptId.localeCompare(b.attemptId);
  });
  const cells = candidates.slice(Math.max(0, candidates.length - limit));
  const categories = cells.map((c) => c.outcome);
  const distribution = buildExerciseResultDistribution(categories);
  const perfectCount = distribution.perfect;
  const unaidedCount = distribution.perfect + distribution.corrected;
  const total = cells.length;
  const evaluable = distribution.totalEvaluable;
  return {
    cells,
    perfectCount,
    total,
    perfectRate: evaluable > 0 ? perfectCount / evaluable : null,
    distribution,
    unaidedCount,
    unaidedRate: evaluable > 0 ? unaidedCount / evaluable : null,
  };
}
