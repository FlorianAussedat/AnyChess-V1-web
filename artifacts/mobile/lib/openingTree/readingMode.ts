/**
 * Lot 07 — reading modes for the interactive openings tree.
 * Independent from List / Graphic representation (`OpeningTreeViewMode`).
 */
import {
  ATTEMPT_CATEGORY_COLORS,
  KNOWLEDGE_STATE_COLORS,
} from '../openingStatsDashboard/visualTokens.ts';
import type { PedagogicalStateId } from '../openingPedagogy/types.ts';

export type OpeningTreeReadingMode = 'standard' | 'knowledge' | 'difficulty';

export const OPENING_TREE_READING_MODES: readonly OpeningTreeReadingMode[] = [
  'standard',
  'knowledge',
  'difficulty',
] as const;

/** Knowledge colors — Lot 06 SoT (never invent a parallel palette). */
export const TREE_KNOWLEDGE_COLORS = KNOWLEDGE_STATE_COLORS;

/**
 * Difficulty colors for a move/position performance band.
 *
 * Rules (documented for UI + tests):
 * - solid   → green  — ≥3 unaided clean presentations (assist/reveal ≠ solid)
 * - caution → amber  — occasional errors (1–2 distinct presentations with a miss, or mixed)
 * - frequent→ red    — ≥3 distinct presentations containing an error (same SoT as FE)
 * - unknown → grey   — never evaluated or insufficient data
 *
 * Always pair with icon/label — never color alone.
 */
export type TreeDifficultyBand = 'solid' | 'caution' | 'frequent' | 'unknown';

export const TREE_DIFFICULTY_COLORS: Record<TreeDifficultyBand, string> = {
  solid: ATTEMPT_CATEGORY_COLORS.perfect,
  caution: ATTEMPT_CATEGORY_COLORS.corrected,
  frequent: ATTEMPT_CATEGORY_COLORS.revealed,
  unknown: KNOWLEDGE_STATE_COLORS.unworked,
};

export const TREE_DIFFICULTY_ORDER: readonly TreeDifficultyBand[] = [
  'solid',
  'caution',
  'frequent',
  'unknown',
] as const;

export const TREE_KNOWLEDGE_ORDER: readonly PedagogicalStateId[] = [
  'acquired',
  'consolidate',
  'learning',
  'unworked',
] as const;

/** Minimum distinct presentations with a miss to qualify as « frequent ». */
export const TREE_FREQUENT_ERROR_MIN_PRESENTATIONS = 3;

/** Minimum distinct presentations to claim a « solid » success band. */
export const TREE_SOLID_MIN_PRESENTATIONS = 3;
