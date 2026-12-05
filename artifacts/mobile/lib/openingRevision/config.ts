/**
 * Versioned spaced-repetition configuration for openings (0.0.8 PR06).
 * Tunable by developers — not exposed as complex user settings in this PR.
 */
export const OPENING_REVISION_ALGORITHM_VERSION = 2 as const;

/** Interval ladder in whole days after independent successful reviews. */
export const OPENING_SRS_INTERVAL_DAYS = [1, 3, 7, 14, 30, 60, 90] as const;

/**
 * Minimum gap between independent successes that advance the ladder.
 * Even when a line is due, successes closer than this do not climb the ladder
 * (blocks grinding through multiple “due” windows fabricated by clock skew).
 * Early reviews before nextDueAtIso never advance regardless of this gap.
 */
export const OPENING_SRS_INDEPENDENT_GAP_MS = 18 * 60 * 60 * 1000; // 18 hours

/** Caps how many times a failed line may reappear in one session queue. */
export const OPENING_SESSION_MAX_RETRY_PER_LINE = 2;

/** Default mix for intelligent sessions when both new and due lines exist. */
export const OPENING_INTELLIGENT_MIX = {
  revisionShare: 0.75,
  newShare: 0.25,
} as const;

/**
 * @deprecated Product UI no longer offers fixed session lengths — all
 * strategies run in free mode. Kept for storage/test compatibility.
 */
export const OPENING_SESSION_LENGTH_OPTIONS = [5, 10, 20, 0] as const;

/** Product default: free-length sessions (user stops when they decide). */
export const OPENING_SESSION_LENGTH_FREE = 0 as const;

export type OpeningRevisionSelectionStrategyId =
  | 'random'
  | 'intelligent'
  | 'frequent-errors'
  | 'manual';

export type OpeningSessionLength = (typeof OPENING_SESSION_LENGTH_OPTIONS)[number];
