/**
 * Dashboard filter model (PR07 + unified 0.0.8).
 * Mode filter is retained for ledger compatibility but ignored by the unified UI —
 * rates/mastery always pool graded modes (see unifiedModes.ts).
 */
import type { OpeningExerciseModeId, OpeningTrainingSide } from '../openingStats/types.ts';
import type { StatsPeriod } from '../openingStats/aggregate.ts';
import {
  UNIFIED_ACTIVITY_MODES,
  UNIFIED_MASTERY_MODES,
  UNIFIED_RATE_MODES,
} from './unifiedModes.ts';

export type OpeningStatsPeriodPreset = '7d' | '30d' | '90d' | 'all';

/** @deprecated Unified dashboard no longer exposes a mode filter; always treat as 'all'. */
export type OpeningStatsModeFilter = 'all' | 'recite-line' | 'review' | 'play';

export type OpeningStatsSideFilter = 'all' | OpeningTrainingSide;

export type OpeningStatsScopeFilter =
  | { kind: 'all' }
  | { kind: 'folder'; folderId: string }
  | { kind: 'line'; fileId: string; pathId: string }
  | { kind: 'favorites' }
  | { kind: 'tag'; tag: string };

export type OpeningStatsDashboardFilters = {
  period: OpeningStatsPeriodPreset;
  side: OpeningStatsSideFilter;
  /** Kept for stored deep-links; unified dashboard forces 'all'. */
  mode: OpeningStatsModeFilter;
  scope: OpeningStatsScopeFilter;
  tagIds?: string[];
  favoritesOnly?: boolean;
};

export const DEFAULT_OPENING_STATS_FILTERS: OpeningStatsDashboardFilters = {
  period: '30d',
  side: 'all',
  mode: 'all',
  scope: { kind: 'all' },
};

export function periodPresetToStatsPeriod(
  preset: OpeningStatsPeriodPreset,
  nowMs = Date.now(),
): StatsPeriod {
  if (preset === 'all') return { kind: 'all' };
  const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90;
  return { kind: 'lastDays', days, nowMs };
}

/**
 * Resolves modes for dashboard builders.
 * Unified product always pools activity/rate/mastery mode sets; a single-mode
 * filter is only honoured for legacy callers that still pass it explicitly.
 */
export function modeFilterToModes(
  mode: OpeningStatsModeFilter,
): OpeningExerciseModeId[] | null {
  if (mode === 'all') return [...UNIFIED_ACTIVITY_MODES];
  return [mode];
}

export function unifiedDashboardModes(): {
  activity: OpeningExerciseModeId[];
  rates: OpeningExerciseModeId[];
  mastery: OpeningExerciseModeId[];
} {
  return {
    activity: [...UNIFIED_ACTIVITY_MODES],
    rates: [...UNIFIED_RATE_MODES],
    mastery: [...UNIFIED_MASTERY_MODES],
  };
}

export function resetOpeningStatsFilters(): OpeningStatsDashboardFilters {
  return {
    ...DEFAULT_OPENING_STATS_FILTERS,
    scope: { kind: 'all' },
    tagIds: undefined,
    favoritesOnly: undefined,
  };
}

export function toggleDashboardTag(ids: readonly string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

export function matchesDashboardTags(tags: readonly string[], selected: readonly string[]): boolean {
  return selected.every((id) => tags.includes(id));
}
