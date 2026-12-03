/**
 * Opening training statistics (0.0.8 PR05) — collection, persistence, queries.
 *
 * Aggregation rules (summary):
 * - Rates use evaluated-move denominators; empty → null (never fake 0%/100%).
 * - Merge rates by weighted totals, never average percentages.
 * - Technical outcomes never count as learning errors.
 * - Revealed answers are not autonomous successes.
 * - contentRevision filters “current mastery window”; historical events remain.
 * - Voluntary reset uses time-bounded tombstones (at-or-before); chess edits use
 *   mastery retirement (PR01–03).
 * - Timezones: period filters use absolute ISO timestamps; day buckets for charts
 *   should use UTC month keys for storage and local calendar for UI (PR07).
 * - Sessions crossing midnight belong to the end-month batch of endedAt (or start
 *   if no end); they are not split.
 *
 * Mode instrumentation (what is actually recorded):
 * | Mode | Per-ply events | Session | Missing today |
 * | Récite (incl. launched from Review) | yes (expected SAN, attempts, reveal, first-try, responseTime, invalid-input) | yes | fenBefore often null |
 * | Jouer (incl. launched from Review, fixed path) | yes when pathSans + error/reveal plies known | yes | responseTime, attemptsOnPly>1, correct-after-error, technical voice errors |
 * | Folder free play (no path) | session aggregates only | yes if ids known | per-ply stream |
 * | Étudier browse | none (not graded) | none | optional study-time later |
 * Board presence follows modality (`play` / `recite-line`), not selection strategy.
 * Legacy `review`-tagged ledger rows remain readable but are unclassified for board/blind.
 */
export * from './types.ts';
export * from './rates.ts';
export * from './identity.ts';
export * from './boardPresence.ts';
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
  sessionMatchesTombstone,
  projectSessionAfterTombstones,
  OPENING_STATS_META_KEY,
  OPENING_STATS_BATCH_PREFIX,
  openingStatsBatchKey,
  isOpeningStatsBatchKey,
} from './OpeningStatsStore.ts';
export {
  OPENING_STATS_SOFT_MAX_EVENTS,
  OPENING_STATS_SOFT_MAX_BYTES,
  openingStatsBatchPartKey,
  isOpeningStatsBatchPartKey,
  shouldShardOpeningStatsBatch,
} from './softLimits.ts';
