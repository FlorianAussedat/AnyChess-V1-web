/**
 * Soft limits for opening-stats monthly batches (PR09).
 *
 * Monthly documents remain the primary unit. When a single month approaches
 * AsyncStorage practical limits, writers should prefer splitting into
 * sub-lots (`…batch.YYYY-MM.pN.v1`) rather than truncating history.
 *
 * Sub-lot migration is additive and optional for 0.0.8: existing
 * `…batch.YYYY-MM.v1` documents keep loading unchanged.
 */
export const OPENING_STATS_SOFT_MAX_EVENTS = 8_000;
export const OPENING_STATS_SOFT_MAX_BYTES = 1_500_000;

export function openingStatsBatchPartKey(month: string, part: number): string {
  const p = Math.max(0, Math.floor(part));
  return `anychess.openingStats.batch.${month}.p${p}.v1`;
}

export function isOpeningStatsBatchPartKey(key: string): boolean {
  return /^anychess\.openingStats\.batch\.\d{4}-\d{2}\.p\d+\.v1$/.test(key);
}

/** True when a batch should be considered for sub-sharding on next write. */
export function shouldShardOpeningStatsBatch(input: {
  eventCount: number;
  approxBytes?: number;
}): boolean {
  if (input.eventCount >= OPENING_STATS_SOFT_MAX_EVENTS) return true;
  if (input.approxBytes != null && input.approxBytes >= OPENING_STATS_SOFT_MAX_BYTES) {
    return true;
  }
  return false;
}
