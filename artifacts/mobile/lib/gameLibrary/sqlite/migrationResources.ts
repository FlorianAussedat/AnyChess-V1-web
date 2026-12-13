/**
 * Pre-flight disk / memory estimates for lot 02C (Node lab + docs).
 * Ratios come from measured Node runs (see lot02c-recovery-tests.md).
 * They are not Android budgets and must not authorize activation.
 */

export type MigrationResourceEstimate = {
  sourceUtf16Units: number;
  sourceUtf8Bytes: number;
  /** Conservative SQL file growth for archives + queryable projection. */
  estimatedSqlGrowthBytes: number;
  /** Rough peak working set for monolithic JSON decode + verify. */
  estimatedJsonDecodePeakBytes: number;
  /** Free bytes that should remain after source + SQL growth + margin. */
  recommendedFreeBytes: number;
  notes: string[];
};

/** Observed ~2.72× SQL growth vs UTF-8 JSON at 50k; round up with margin. */
const SQL_GROWTH_FACTOR = 3.0;
/** Decode materializes text + parse tree; ~2× UTF-16 plus overhead. */
const DECODE_PEAK_FACTOR = 3.5;
const SAFETY_MARGIN = 1.25;

export function estimateMigrationResources(input: {
  sourceUtf16Units: number;
  sourceUtf8Bytes?: number;
}): MigrationResourceEstimate {
  const sourceUtf16Units = Math.max(0, Math.floor(input.sourceUtf16Units));
  const sourceUtf8Bytes =
    input.sourceUtf8Bytes ?? Math.ceil(sourceUtf16Units * 1.5);
  const estimatedSqlGrowthBytes = Math.ceil(sourceUtf8Bytes * SQL_GROWTH_FACTOR);
  const estimatedJsonDecodePeakBytes = Math.ceil(
    sourceUtf16Units * 2 * DECODE_PEAK_FACTOR,
  );
  const recommendedFreeBytes = Math.ceil(
    (sourceUtf8Bytes + estimatedSqlGrowthBytes) * SAFETY_MARGIN,
  );
  return {
    sourceUtf16Units,
    sourceUtf8Bytes,
    estimatedSqlGrowthBytes,
    estimatedJsonDecodePeakBytes,
    recommendedFreeBytes,
    notes: [
      'Ratios from Node lab measurements; Android PSS/CursorWindow differ.',
      'Monolithic JSON.parse of the logical document remains the dominant peak.',
      'Incremental/streaming parse is a future option if Pixel budgets fail.',
      'Historical AsyncStorage bytes must remain until an explicit cleanup lot.',
    ],
  };
}

/**
 * When freeBytes is provided by the lab host, refuse to start if the estimate
 * does not fit. When omitted, the estimate is still returned for journaling.
 */
export function assertMigrationDiskBudget(
  estimate: MigrationResourceEstimate,
  freeBytes: number | null | undefined,
): void {
  if (freeBytes == null) return;
  if (!Number.isFinite(freeBytes) || freeBytes < 0) {
    throw new Error('disk_full');
  }
  if (freeBytes < estimate.recommendedFreeBytes) {
    throw new Error('disk_full');
  }
}

/** Best-effort RSS/heap sample for lab documentation (Node only). */
export function sampleProcessMemory(): {
  rss: number;
  heapUsed: number;
} | null {
  if (typeof process === 'undefined' || typeof process.memoryUsage !== 'function') {
    return null;
  }
  const m = process.memoryUsage();
  return { rss: m.rss, heapUsed: m.heapUsed };
}
