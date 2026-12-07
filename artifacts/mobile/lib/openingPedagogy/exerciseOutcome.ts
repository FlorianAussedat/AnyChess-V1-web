/**
 * Objective four-way exercise result classification (learning companion).
 *
 * Exclusive priority: revelation > help > correction > perfect.
 * Independent from the four pedagogical line states.
 *
 * Maps ledger `OpeningLineOutcomeKind` without inventing missing historical data.
 */
import { qualifyOpeningSession, type QualifySessionInput } from '../openingRevision/qualify.ts';
import type { OpeningLineOutcomeKind } from '../openingRevision/types.ts';
import type { OpeningTrainingSession } from '../openingStats/types.ts';

export type OutcomeRateWithCounts = {
  rate: number | null;
  numerator: number;
  denominator: number;
};

/** Exclusive UI/result categories for a finished evaluable exercise. */
export type ExerciseResultCategory =
  | 'perfect'
  | 'corrected'
  | 'assisted'
  | 'revealed'
  | 'interrupted'
  | 'insufficient-data';

/** Éclipse Focus attempt colors (Lot 12B) — pair with icon/label, never color alone. */
export const EXERCISE_RESULT_CATEGORY_COLORS: Record<ExerciseResultCategory, string> = {
  perfect: '#53BA90',
  corrected: '#DDA047',
  assisted: '#79A7DC',
  revealed: '#E18579',
  interrupted: '#8995A5',
  'insufficient-data': '#8995A5',
};

export type ExerciseResultIconName =
  | 'checkmark'
  | 'refresh'
  | 'bulb-outline'
  | 'eye-outline'
  | 'pause-outline'
  | 'help-outline';

export function exerciseResultIcon(category: ExerciseResultCategory): ExerciseResultIconName {
  switch (category) {
    case 'perfect':
      return 'checkmark';
    case 'corrected':
      return 'refresh';
    case 'assisted':
      return 'bulb-outline';
    case 'revealed':
      return 'eye-outline';
    case 'interrupted':
      return 'pause-outline';
    default:
      return 'help-outline';
  }
}

export function exerciseResultColor(category: ExerciseResultCategory): string {
  return EXERCISE_RESULT_CATEGORY_COLORS[category];
}

/**
 * Map qualifyOpeningSession outcomes to the four exclusive learning categories.
 * Incomplete / empty / interrupted stay outside evaluable results.
 */
export function mapOutcomeKindToResultCategory(
  kind: OpeningLineOutcomeKind,
): ExerciseResultCategory | null {
  switch (kind) {
    case 'perfect':
      return 'perfect';
    case 'autonomous-with-errors':
      return 'corrected';
    case 'assisted':
      return 'assisted';
    case 'revealed':
      return 'revealed';
    case 'insufficient-data':
      return 'insufficient-data';
    case 'incomplete':
    case 'empty':
    default:
      return null;
  }
}

export function classifyExerciseResult(input: QualifySessionInput): {
  kind: OpeningLineOutcomeKind;
  category: ExerciseResultCategory | null;
  evaluableCompleted: boolean;
} {
  const kind = qualifyOpeningSession(input);
  const mapped = mapOutcomeKindToResultCategory(kind);
  if (input.session.status !== 'completed') {
    return { kind, category: null, evaluableCompleted: false };
  }
  if (mapped === 'insufficient-data') {
    return { kind, category: 'insufficient-data', evaluableCompleted: false };
  }
  if (mapped == null) {
    return { kind, category: null, evaluableCompleted: false };
  }
  return { kind, category: mapped, evaluableCompleted: true };
}

/** Perfect + corrected (no hint, no reveal) among evaluable finished exercises. */
export function buildUnaidedAttemptRate(input: {
  categories: readonly ExerciseResultCategory[];
}): OutcomeRateWithCounts {
  const evaluable = input.categories.filter(
    (c) => c !== 'insufficient-data' && c !== 'interrupted',
  );
  const unaided = evaluable.filter((c) => c === 'perfect' || c === 'corrected').length;
  const denominator = evaluable.length;
  return {
    numerator: unaided,
    denominator,
    rate: denominator > 0 ? unaided / denominator : null,
  };
}

export function buildPerfectAttemptRateFromCategories(input: {
  categories: readonly ExerciseResultCategory[];
}): OutcomeRateWithCounts {
  const evaluable = input.categories.filter(
    (c) => c !== 'insufficient-data' && c !== 'interrupted',
  );
  const perfect = evaluable.filter((c) => c === 'perfect').length;
  const denominator = evaluable.length;
  return {
    numerator: perfect,
    denominator,
    rate: denominator > 0 ? perfect / denominator : null,
  };
}

export type ExerciseResultDistribution = {
  perfect: number;
  corrected: number;
  assisted: number;
  revealed: number;
  interrupted: number;
  insufficientData: number;
  totalEvaluable: number;
};

export function buildExerciseResultDistribution(
  categories: readonly ExerciseResultCategory[],
): ExerciseResultDistribution {
  const dist: ExerciseResultDistribution = {
    perfect: 0,
    corrected: 0,
    assisted: 0,
    revealed: 0,
    interrupted: 0,
    insufficientData: 0,
    totalEvaluable: 0,
  };
  for (const c of categories) {
    if (c === 'insufficient-data') {
      dist.insufficientData += 1;
      continue;
    }
    if (c === 'interrupted') {
      dist.interrupted += 1;
      continue;
    }
    dist.totalEvaluable += 1;
    dist[c] += 1;
  }
  return dist;
}

/** Counters kept alongside the exclusive category (never invent missing detail). */
export function exerciseAttemptCounters(session: OpeningTrainingSession): {
  wrongLegal: number;
  hintsUsed: number;
  revealedCount: number;
  fullSolutionRequested: boolean | null;
} {
  return {
    wrongLegal: Math.max(0, session.wrongLegal),
    hintsUsed: Math.max(0, session.hintsUsed),
    revealedCount: Math.max(0, session.revealedCount),
    fullSolutionRequested:
      session.fullSolutionRequested === true
        ? true
        : session.fullSolutionRequested === false
          ? false
          : null,
  };
}
