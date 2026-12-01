/**
 * Opening training statistics (0.0.8 PR05) — collection, persistence, queries.
 *
 * Aggregation rules (summary):
 * - Rates use evaluated-move denominators; empty → null (never fake 0%/100%).
 * - Merge rates by weighted totals, never average percentages.
 * - Technical outcomes never count as learning errors.
 * - Revealed answers are not autonomous successes.
 * - contentRevision filters “current mastery window”; historical events remain.
 * - Voluntary reset uses tombstones; chess edits use mastery retirement (PR01–03).
 * - Timezones: period filters use absolute ISO timestamps; day buckets for charts
 *   should use UTC month keys for storage and local calendar for UI (PR07).
 * - Sessions crossing midnight belong to the end-month batch of endedAt (or start
 *   if no end); they are not split.
 */
export * from './types.ts';
export * from './rates.ts';
export * from './identity.ts';
export * from './aggregate.ts';
export * from './queries.ts';
export * from './fromRecite.ts';
export * from './fromPlay.ts';
export * from './persist.ts';
export {
  OpeningStatsStore,
  openingStatsStore,
  getOpeningStatsStore,
  mergeOpeningStatsBatches,
  mergeOpeningStatsMeta,
  mergeOpeningStatsMetaPayload,
  mergeOpeningStatsBatchPayload,
  listOpeningStatsBatchKeysFromStorage,
  applyTombstonesToEvents,
  applyTombstonesToSessions,
  OPENING_STATS_META_KEY,
  OPENING_STATS_BATCH_PREFIX,
  openingStatsBatchKey,
  isOpeningStatsBatchKey,
} from './OpeningStatsStore.ts';
