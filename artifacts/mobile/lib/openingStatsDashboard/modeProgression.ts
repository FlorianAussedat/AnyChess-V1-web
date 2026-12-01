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

export const MODE_COMPARE_COLORS: Record<'play' | 'recite-line' | 'review', string> = {
  play: '#2F6FED',
  'recite-line': '#E67A2E',
  review: '#3D9A6A',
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
