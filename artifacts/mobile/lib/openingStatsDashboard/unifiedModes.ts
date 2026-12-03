/**
 * Unified openings statistics policy (0.0.8).
 *
 * Product rule: several learning methods, one repertoire, one mastery measure.
 * Rates and mastery use real event denominators — never averages of percentages.
 */
import type { OpeningExerciseModeId } from '../openingStats/types.ts';

/** Graded modes that contribute to global first-try / autonomous rates. */
export const UNIFIED_RATE_MODES: readonly OpeningExerciseModeId[] = [
  'play',
  'recite-line',
  'review',
];

/**
 * Modes that contribute to activity (sessions, time, lines worked).
 * Review is included; passive consultation leaves no ledger rows and cannot inflate rates.
 */
export const UNIFIED_ACTIVITY_MODES: readonly OpeningExerciseModeId[] = [
  'play',
  'recite-line',
  'review',
];

/**
 * Modes considered when picking the single displayed mastery state per line.
 * SRS remains keyed by mode in the ledger; the dashboard collapses to one score/line.
 */
export const UNIFIED_MASTERY_MODES: readonly OpeningExerciseModeId[] = [
  'play',
  'recite-line',
  'review',
];

/**
 * Board (Play) vs blind (Recite) comparison.
 * Review *selection* is not a modality: Review→Play persists as `play`,
 * Review→Recite as `recite-line`. Legacy `review`-tagged events stay unclassified.
 */
export const BOARD_BLIND_MODES = {
  withBoard: 'play' as const,
  withoutBoard: 'recite-line' as const,
};

/**
 * Minimum evaluated moves required on each side before drawing a board/blind conclusion.
 * Below this threshold the UI shows an insufficient-sample state instead of a delta.
 */
export const BOARD_BLIND_MIN_EVALUATED = 20;

export function isUnifiedRateMode(mode: OpeningExerciseModeId): boolean {
  return (UNIFIED_RATE_MODES as readonly string[]).includes(mode);
}

export function isUnifiedActivityMode(mode: OpeningExerciseModeId): boolean {
  return (UNIFIED_ACTIVITY_MODES as readonly string[]).includes(mode);
}
