/**
 * Lot 06 / 12B — shared visual tokens for knowledge states and attempt categories.
 * Reuse in Lot 07 tree; do not invent a parallel palette.
 *
 * Knowledge (exclusive pedagogical states) — Éclipse Focus charte:
 * - acquired     → #53BA90
 * - consolidate  → #E18579 (fragile / à consolider)
 * - learning     → #79A7DC
 * - unworked     → #8995A5
 *
 * Attempts (four primary evaluable categories):
 * - perfect   → #53BA90
 * - corrected → #DDA047
 * - assisted  → #79A7DC
 * - revealed  → #E18579
 *
 * Always pair color with icon/label — never color alone.
 * Scoped to openings repertoire surfaces (Lot 12B pilot).
 */
import type { ExerciseResultCategory } from '../openingPedagogy/exerciseOutcome.ts';
import type { PedagogicalStateId } from '../openingPedagogy/types.ts';

export const KNOWLEDGE_STATE_COLORS: Record<PedagogicalStateId, string> = {
  acquired: '#53BA90',
  consolidate: '#E18579',
  learning: '#79A7DC',
  unworked: '#8995A5',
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
  perfect: '#53BA90',
  corrected: '#DDA047',
  assisted: '#79A7DC',
  revealed: '#E18579',
};

export const ATTEMPT_CATEGORY_ORDER = [
  'perfect',
  'corrected',
  'assisted',
  'revealed',
] as const satisfies ReadonlyArray<
  Extract<ExerciseResultCategory, 'perfect' | 'corrected' | 'assisted' | 'revealed'>
>;
