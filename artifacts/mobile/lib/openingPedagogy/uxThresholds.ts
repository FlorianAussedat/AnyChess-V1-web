/**
 * UX thresholds for stats presentation (not statistical guarantees).
 * Centralized so colours / “peu de données” stay comparable over time.
 */
export const PEDAGOGY_UX_LOW_PERFECT_ATTEMPTS = 10;
export const PEDAGOGY_UX_LOW_FIRST_TRY_PLIES = 30;

/** Activity-calendar intensity buckets (exercises / day). Inclusive lower bounds. */
export const ACTIVITY_INTENSITY_THRESHOLDS = {
  none: 0,
  low: 1,
  mid: 6,
  high: 12,
  max: 20,
} as const;

export type ActivityIntensity = 'none' | 'low' | 'mid' | 'high' | 'max' | 'future';

export function activityIntensityForCount(
  count: number,
  opts?: { future?: boolean },
): ActivityIntensity {
  if (opts?.future) return 'future';
  if (count <= 0) return 'none';
  if (count < ACTIVITY_INTENSITY_THRESHOLDS.mid) return 'low';
  if (count < ACTIVITY_INTENSITY_THRESHOLDS.high) return 'mid';
  if (count < ACTIVITY_INTENSITY_THRESHOLDS.max) return 'high';
  return 'max';
}

export function isLowSamplePerfectAttempts(denominator: number): boolean {
  return denominator > 0 && denominator < PEDAGOGY_UX_LOW_PERFECT_ATTEMPTS;
}

export function isLowSampleFirstTry(denominator: number): boolean {
  return denominator > 0 && denominator < PEDAGOGY_UX_LOW_FIRST_TRY_PLIES;
}
