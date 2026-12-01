/**
 * Facade: load local ledger + repertoire → filtered dashboard model (offline).
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { reconstructAdaptiveMastery } from '../openingRevision/reconstruct.ts';
import { systemOpeningRevisionClock } from '../openingRevision/clock.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import {
  modeFilterToModes,
  periodPresetToStatsPeriod,
  type OpeningStatsDashboardFilters,
  type OpeningStatsPeriodPreset,
} from './filters.ts';
import {
  collectDashboardLines,
  currentRevisionMap,
  dashboardLineKeys,
  folderLineKeyIndex,
  type DashboardLineRef,
} from './scope.ts';
import { buildOpeningStatsOverview, type OpeningStatsOverview } from './overview.ts';
import { buildOpeningProgression, type OpeningProgressionPoint } from './progression.ts';
import {
  buildModeProgressionSeries,
  type ModeProgressionSeries,
} from './modeProgression.ts';
import {
  buildOpeningStatsLineRows,
  type OpeningStatsLineRow,
  type OpeningStatsLineSort,
} from './lines.ts';
import { buildWeakPlyRows, type OpeningWeakPlyRow } from './weakPlies.ts';
import { buildSessionHistory, type OpeningSessionHistoryRow } from './history.ts';
import {
  buildOpeningModeComparison,
  type OpeningModeComparisonRow,
} from './modeComparison.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';

export type OpeningStatsDashboardModel = {
  filters: OpeningStatsDashboardFilters;
  lines: DashboardLineRef[];
  overview: OpeningStatsOverview;
  modeComparison: OpeningModeComparisonRow[];
  progression: OpeningProgressionPoint[];
  modeProgression: ModeProgressionSeries[];
  lineRows: OpeningStatsLineRow[];
  weakPlies: OpeningWeakPlyRow[];
  history: { rows: OpeningSessionHistoryRow[]; total: number };
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  sessions: OpeningTrainingSession[];
  events: OpeningMoveAttemptEvent[];
  builtAtIso: string;
  durationMs: number;
};

export async function buildOpeningStatsDashboard(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  filters: OpeningStatsDashboardFilters;
  sort?: OpeningStatsLineSort;
  search?: string;
  historyOffset?: number;
  historyLimit?: number;
  nowMs?: number;
}): Promise<OpeningStatsDashboardModel> {
  const t0 = Date.now();
  await openingEnrichmentStore.ensureLoaded().catch(() => {});
  const folderLineKeys = folderLineKeyIndex({
    folders: input.folders,
    files: input.files,
  });
  const { sessions, events } = await openingStatsStore.loadAll({ folderLineKeys });
  const nowMs = input.nowMs ?? Date.now();
  const period = periodPresetToStatsPeriod(input.filters.period, nowMs);
  const modes = modeFilterToModes(input.filters.mode) ?? ['recite-line', 'review', 'play'];

  const lines = collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: input.filters.scope,
    side: input.filters.side,
    tagIds: input.filters.tagIds,
    favoritesOnly: input.filters.favoritesOnly,
  });
  const lineKeys = dashboardLineKeys(lines);
  const lineKeySet = new Set(lineKeys);
  const revisionMap = currentRevisionMap(lines);
  const pathSansByLine = new Map(
    lines.map((l) => [openingStatsLineKey(l.fileId, l.pathId), l.pathSans] as const),
  );

  const clock = systemOpeningRevisionClock();
  const masteryClock =
    input.nowMs != null
      ? {
          nowMs: () => nowMs,
          nowIso: () => new Date(nowMs).toISOString(),
        }
      : clock;

  const masteryStates = reconstructAdaptiveMastery({
    sessions,
    events,
    currentRevisionByLine: revisionMap,
    clock: masteryClock,
    modes,
  });

  // Keep current revision only for dashboard mastery.
  const currentMastery = new Map<string, OpeningAdaptiveMasteryState>();
  for (const [key, state] of masteryStates) {
    const cur = revisionMap.get(openingStatsLineKey(state.fileId, state.pathId));
    if (cur != null && state.contentRevision !== cur) continue;
    if (!lineKeySet.has(openingStatsLineKey(state.fileId, state.pathId))) continue;
    currentMastery.set(key, state);
  }

  const overview = buildOpeningStatsOverview({
    lines,
    sessions,
    events,
    masteryStates: [...currentMastery.values()],
    period,
    modes,
  });

  const modeComparison = buildOpeningModeComparison({
    sessions,
    events,
    period,
    modes,
    lineKeySet,
  });

  const progression = buildOpeningProgression({
    sessions,
    events,
    period,
    periodPreset: input.filters.period as OpeningStatsPeriodPreset,
    modes,
    lineKeySet,
    nowMs,
    masterySampleEvery: input.filters.period === 'all' ? 2 : 1,
  });

  const modeProgression = buildModeProgressionSeries({
    sessions,
    events,
    period,
    periodPreset: input.filters.period as OpeningStatsPeriodPreset,
    modes,
    lineKeySet,
    nowMs,
    masterySampleEvery: input.filters.period === 'all' ? 3 : 2,
  });

  const lineRows = buildOpeningStatsLineRows({
    lines,
    sessions,
    events,
    masteryStates: currentMastery,
    period,
    modes,
    sort: input.sort ?? 'name',
    search: input.search,
  });

  const weakPlies = buildWeakPlyRows({
    events,
    period,
    modes,
    lineKeySet,
    limit: 40,
    pathSansByLine,
  });

  const history = buildSessionHistory({
    sessions,
    period,
    modes,
    lineKeySet,
    offset: input.historyOffset,
    limit: input.historyLimit ?? 30,
  });

  return {
    filters: input.filters,
    lines,
    overview,
    modeComparison,
    progression,
    modeProgression,
    lineRows,
    weakPlies,
    history,
    masteryStates: currentMastery,
    sessions,
    events,
    builtAtIso: new Date(nowMs).toISOString(),
    durationMs: Date.now() - t0,
  };
}
