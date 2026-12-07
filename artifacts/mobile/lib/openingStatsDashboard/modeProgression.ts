/**
 * Per-mode progression series for overlay charts (PR07 validation).
 * Unavailable modes stay null — never invent 0% curves.
 */
import type { StatsPeriod } from '../openingStats/aggregate.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import type { OpeningStatsPeriodPreset } from './filters.ts';
import {
  buildOpeningProgression,
  type OpeningProgressionPoint,
} from './progression.ts';

export type ModeProgressionSeries = {
  exerciseMode: OpeningExerciseModeId;
  points: OpeningProgressionPoint[];
  /** False when the mode has no evaluated moves across the whole period. */
  available: boolean;
};

/** Mode overlay series — Éclipse Focus (Lot 12B). */
export const MODE_COMPARE_COLORS: Record<'play' | 'recite-line' | 'review', string> = {
  play: '#79A7DC',
  'recite-line': '#DDA047',
  review: '#53BA90',
};

export function buildModeProgressionSeries(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  periodPreset: OpeningStatsPeriodPreset;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
  nowMs?: number;
  masterySampleEvery?: number;
}): ModeProgressionSeries[] {
  return input.modes.map((mode) => {
    const points = buildOpeningProgression({
      sessions: input.sessions,
      events: input.events,
      period: input.period,
      periodPreset: input.periodPreset,
      modes: [mode],
      lineKeySet: input.lineKeySet,
      nowMs: input.nowMs,
      masterySampleEvery: input.masterySampleEvery,
    });
    const available = points.some((p) => !p.empty && p.evaluatedMoves > 0);
    return { exerciseMode: mode, points, available };
  });
}
