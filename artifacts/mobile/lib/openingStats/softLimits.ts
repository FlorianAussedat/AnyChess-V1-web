/**
 * Soft limits for opening-stats monthly batches (PR09).
 *
 * Monthly documents remain the primary unit. When a single month approaches
 * AsyncStorage practical limits, writers split into sub-lots
 * (`…batch.YYYY-MM.pN.v1`) rather than truncating history.
 *
 * Sub-lot migration is additive: existing `…batch.YYYY-MM.v1` documents keep
 * loading unchanged and are merged by event/session id with any parts.
 */
export const OPENING_STATS_SOFT_MAX_EVENTS = 8_000;
export const OPENING_STATS_SOFT_MAX_BYTES = 1_500_000;
/** Target per sub-lot — leave headroom under soft max for concurrent growth. */
export const OPENING_STATS_TARGET_EVENTS_PER_PART = 4_000;
export const OPENING_STATS_TARGET_BYTES_PER_PART = 750_000;

export function openingStatsBatchPartKey(month: string, part: number): string {
  const p = Math.max(0, Math.floor(part));
  return `anychess.openingStats.batch.${month}.p${p}.v1`;
}

export function isOpeningStatsBatchPartKey(key: string): boolean {
  return /^anychess\.openingStats\.batch\.\d{4}-\d{2}\.p\d+\.v1$/.test(key);
}

/** Extract YYYY-MM from a monthly or part batch storage key. */
export function monthFromOpeningStatsBatchKey(key: string): string | null {
  const m = key.match(/^anychess\.openingStats\.batch\.(\d{4}-\d{2})(?:\.p\d+)?\.v1$/);
  return m?.[1] ?? null;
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

/**
 * Split a sorted event list into parts respecting both event-count and
 * approximate UTF-8 byte budgets. Sessions travel with part 0 only; load
 * merges by id so they are not duplicated in the logical month view.
 */
export function planOpeningStatsEventParts<T>(
  events: readonly T[],
  approxBytesForSlice: (slice: readonly T[]) => number,
): T[][] {
  if (events.length === 0) return [[]];
  const parts: T[][] = [];
  let current: T[] = [];
  for (const event of events) {
    const candidate = [...current, event];
    const bytes = approxBytesForSlice(candidate);
    const overEvents = candidate.length > OPENING_STATS_TARGET_EVENTS_PER_PART;
    const overBytes = bytes > OPENING_STATS_TARGET_BYTES_PER_PART;
    if (current.length > 0 && (overEvents || overBytes)) {
      parts.push(current);
      current = [event];
    } else {
      current = candidate;
    }
  }
  if (current.length) parts.push(current);
  return parts.length ? parts : [[]];
}
