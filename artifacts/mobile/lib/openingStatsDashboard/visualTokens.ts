/**
 * Lot 06 — shared visual tokens for knowledge states and attempt categories.
 * Reuse in Lot 07 tree; do not invent a parallel palette.
 *
 * Knowledge (exclusive pedagogical states):
 * - acquired     → green  #43B987
 * - consolidate  → orange #E08A3A
 * - learning     → blue   #5B8DEF
 * - unworked     → grey   #6B7C90
 *
 * Attempts (four primary evaluable categories — mirrors EXERCISE_RESULT_CATEGORY_COLORS):
 * - perfect   → green  #3D9A6A
 * - corrected → gold   #D4A017
 * - assisted  → orange #E08A3A
 * - revealed  → red    #C45C5C
 *
 * Always pair color with icon/label — never color alone.
 * Theme: Éclipse. No global redesign before Lot 12.
 */
import type { ExerciseResultCategory } from '../openingPedagogy/exerciseOutcome.ts';
import type { PedagogicalStateId } from '../openingPedagogy/types.ts';

export const KNOWLEDGE_STATE_COLORS: Record<PedagogicalStateId, string> = {
  acquired: '#43B987',
  consolidate: '#E08A3A',
  learning: '#5B8DEF',
  unworked: '#6B7C90',
};

export const KNOWLEDGE_STATE_ORDER: readonly PedagogicalStateId[] = [
  'acquired',
  'consolidate',
  'learning',
  'unworked',
] as const;

/** Four primary attempt categories for charts / Lot 07 tree. */
export const ATTEMPT_CATEGORY_COLORS: Record<
  'perfect' | 'corrected' | 'assisted' | 'revealed',
  string
> = {
  perfect: '#3D9A6A',
  corrected: '#D4A017',
  assisted: '#E08A3A',
  revealed: '#C45C5C',
};

export const ATTEMPT_CATEGORY_ORDER = [
  'perfect',
  'corrected',
  'assisted',
  'revealed',
] as const satisfies ReadonlyArray<
  Extract<ExerciseResultCategory, 'perfect' | 'corrected' | 'assisted' | 'revealed'>
>;
