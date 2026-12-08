/**
 * Lot 06 / 12B — shared visual tokens for knowledge states and attempt categories.
 * Reuse in Lot 07 tree; do not invent a parallel palette.
 *
 * Always pair color with icon/label — never color alone.
 * Scoped to openings repertoire surfaces (Lot 12B pilot).
 */
import { EclipseFocusTokens } from '../../constants/eclipseFocusTokens.ts';
import type { ExerciseResultCategory } from '../openingPedagogy/exerciseOutcome.ts';
import type { PedagogicalStateId } from '../openingPedagogy/types.ts';

export const KNOWLEDGE_STATE_COLORS: Record<PedagogicalStateId, string> = {
  acquired: EclipseFocusTokens.color.masteryAcquired,
  consolidate: EclipseFocusTokens.color.masteryFragile,
  learning: EclipseFocusTokens.color.masteryLearning,
  unworked: EclipseFocusTokens.color.masteryNeutral,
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
  perfect: EclipseFocusTokens.color.masteryAcquired,
  corrected: EclipseFocusTokens.color.primary,
  assisted: EclipseFocusTokens.color.masteryLearning,
  revealed: EclipseFocusTokens.color.masteryFragile,
};

export const ATTEMPT_CATEGORY_ORDER = [
  'perfect',
  'corrected',
  'assisted',
  'revealed',
] as const satisfies ReadonlyArray<
  Extract<ExerciseResultCategory, 'perfect' | 'corrected' | 'assisted' | 'revealed'>
>;
