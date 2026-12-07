/**
 * Openings statistics dashboard domain (0.0.8 PR07).
 *
 * Reuses openingStats ledger + openingRevision mastery projection.
 * No second collection pipeline and no alternate mastery algorithm.
 *
 * PR08 can reuse: buildOpeningStatsLineRows, buildWeakPlyRows,
 * buildOpeningStatsOverview, and openingRevision.aggregateBranchMastery.
 */
export * from './filters.ts';
export * from './scope.ts';
export * from './overview.ts';
export * from './progression.ts';
export * from './lines.ts';
export * from './weakPlies.ts';
export * from './history.ts';
export * from './lineDetail.ts';
export * from './lineProgress.ts';
export * from './recentLines.ts';
export * from './modeComparison.ts';
export * from './modeProgression.ts';
export * from './boardBlindComparison.ts';
export * from './frequentErrorCandidates.ts';
export * from './unifiedModes.ts';
export * from './fenBeforePly.ts';
export { buildOpeningStatsDashboard } from './buildDashboard.ts';
export type { OpeningStatsDashboardModel } from './buildDashboard.ts';
export {
  ATTEMPT_CATEGORY_COLORS,
  ATTEMPT_CATEGORY_ORDER,
  KNOWLEDGE_STATE_COLORS,
  KNOWLEDGE_STATE_ORDER,
} from './visualTokens.ts';
