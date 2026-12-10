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

/**
 * Lot 13C ter — difficulty reading mode uses first-try error rate on the exact ply:
 * errors / evaluable first attempts (one vote per presentation session).
 *
 * Color bands:
 * - 0% errors        → green  #55BA97
 * - (0%, 25%) errors → gold   #E4B360
 * - ≥ 25% errors    → coral  #E58D80
 * - unevaluated     → grey   #95A4B5 (never show fake 0% or 100%)
 */
export const TREE_FIRST_TRY_ERROR_COLORS = {
  none: '#55BA97',
  low: '#E4B360',
  high: '#E58D80',
  unknown: '#95A4B5',
} as const;

export function firstTryErrorRate(input: {
  firstTryCorrect: number;
  firstTryDenominator: number;
  /** Preferred explicit numerator when present (Lot 13C ter autonomous SoT). */
  firstTryAutonomousErrors?: number;
}): number | null {
  if (input.firstTryDenominator <= 0) return null;
  const errors =
    typeof input.firstTryAutonomousErrors === 'number'
      ? input.firstTryAutonomousErrors
      : input.firstTryDenominator - input.firstTryCorrect;
  return errors / input.firstTryDenominator;
}

export function colorFromFirstTryErrorRate(rate: number | null): string {
  if (rate == null) return TREE_FIRST_TRY_ERROR_COLORS.unknown;
  if (rate <= 0) return TREE_FIRST_TRY_ERROR_COLORS.none;
  if (rate < 0.25) return TREE_FIRST_TRY_ERROR_COLORS.low;
  return TREE_FIRST_TRY_ERROR_COLORS.high;
}
