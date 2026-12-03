/**
 * Board presence for openings statistics.
 *
 * Product rule: the selection strategy (intelligent / random / …) must not
 * redefine whether training happened with or without a board.
 * - Play modality → with board
 * - Recite modality → without board
 * - Legacy `review` tags (pre-classification fix) → unclassified
 */
import type { OpeningExerciseModeId } from './types.ts';

export type OpeningBoardPresence = 'with-board' | 'without-board' | 'unclassified';

/** Persist modality for a training launch (Review hub uses the same modalities). */
export function exerciseModeForTrainingLaunch(input: {
  modality: 'play' | 'recite-line';
  /** Kept for call-site clarity; selection strategy must not change modality. */
  fromOrigin?: string | null;
}): 'play' | 'recite-line' {
  void input.fromOrigin;
  return input.modality;
}

export function boardPresenceForExerciseMode(
  mode: OpeningExerciseModeId,
): OpeningBoardPresence {
  if (mode === 'play') return 'with-board';
  if (mode === 'recite-line') return 'without-board';
  // Historical Review-tagged rows and other modes cannot be board-classified.
  return 'unclassified';
}
