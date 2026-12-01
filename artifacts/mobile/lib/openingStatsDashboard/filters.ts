/**
 * Dashboard filter model (PR07). Combinable, with an explicit default reset.
 */
import type { OpeningExerciseModeId, OpeningTrainingSide } from '../openingStats/types.ts';
import type { StatsPeriod } from '../openingStats/aggregate.ts';

export type OpeningStatsPeriodPreset = '7d' | '30d' | '90d' | 'all';

/** Graded modes only — study/learn browsing is never treated as mastery. */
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

export function modeFilterToModes(
  mode: OpeningStatsModeFilter,
): OpeningExerciseModeId[] | null {
  if (mode === 'all') return ['recite-line', 'review', 'play'];
  return [mode];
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
