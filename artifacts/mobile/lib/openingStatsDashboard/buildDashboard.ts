/**
 * Facade: load local ledger + repertoire → filtered dashboard model (offline).
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { reconstructAdaptiveMastery } from '../openingRevision/reconstruct.ts';
import { systemOpeningRevisionClock } from '../openingRevision/clock.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import { openingMasteryStore } from '../repertoire/OpeningMasteryStore.ts';
import { openingReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import { isReviewActivationReady } from '../repertoire/openingReviewLineActivation.ts';
import { isLineEffectivelyActivatedForReview } from '../repertoire/effectiveReviewActivation.ts';
import { openingLineKey } from '../repertoire/openingMastery.ts';
import {
  filterEventsByPeriod,
  filterSessionsByPeriod,
} from '../openingStats/aggregate.ts';
import {
  periodPresetToStatsPeriod,
  unifiedDashboardModes,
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
import {
  buildBoardBlindComparison,
  type BoardBlindComparison,
} from './boardBlindComparison.ts';
import {
  buildFrequentErrorCandidates,
  type FrequentErrorCandidate,
} from './frequentErrorCandidates.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  acquiredPercent,
  aggregateFolderPedagogy,
  buildAcquisitionProgression,
  buildActivityMonth,
  buildActivityYear,
  buildModalityPerformance,
  buildPedagogyPerformance,
  buildPeriodComparison,
  buildRepertoireDiscovery,
  buildSoonAcquiredInsight,
  buildTodayWorkBuckets,
  buildVisualExerciseHistory,
  countPedagogicalStates,
  derivePedagogicalStates,
  type AcquisitionProgressionResult,
  type ActivityMonthSummary,
  type ActivityYearSummary,
  type FolderPedagogyRow,
  type ModalityPerformanceComparison,
  type PedagogicalLineState,
  type PedagogicalStateCounts,
  type PedagogyPerformanceSnapshot,
  type PeriodComparison,
  type RepertoireDiscovery,
  type SoonAcquiredInsight,
  type TodayWorkBuckets,
  type VisualExerciseHistory,
} from '../openingPedagogy/index.ts';

export type OpeningStatsDashboardModel = {
  filters: OpeningStatsDashboardFilters;
  lines: DashboardLineRef[];
  overview: OpeningStatsOverview;
  /** Pedagogical repertoire state — independent of the period filter. */
  pedagogy: {
    counts: PedagogicalStateCounts;
    acquiredPercent: number | null;
    states: Map<string, PedagogicalLineState>;
  };
  /**
   * Review activation (Lot 03) — orthogonal to pedagogical knowledge.
   * Effective eligibility = folder+file enabled AND per-line activation
   * (same SoT as Mon entraînement / `listReviewPoolEntries`).
   * When the store is unloaded or not migrated, `available` is false and
   * counts stay at 0 so the UI never invents a false “all activated” state.
   */
  reviewActivation: {
    activatedLines: number;
    totalLines: number;
    available: boolean;
  };
  discovery: RepertoireDiscovery;
  soonAcquired: SoonAcquiredInsight;
  performance: PedagogyPerformanceSnapshot;
  modalityPerformance: ModalityPerformanceComparison;
  periodComparison: PeriodComparison;
  visualHistory: VisualExerciseHistory;
  activityMonth: ActivityMonthSummary;
  activityYear: ActivityYearSummary;
  todayWork: TodayWorkBuckets;
  folderPedagogy: FolderPedagogyRow[];
  frequentErrors: FrequentErrorCandidate[];
  acquisitionProgression: AcquisitionProgressionResult;
  modeComparison: OpeningModeComparisonRow[];
  boardBlind: BoardBlindComparison;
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

function sessionTouchesScope(
  session: OpeningTrainingSession,
  lineKeySet: ReadonlySet<string>,
): boolean {
  for (let i = 0; i < session.lineIds.length; i += 1) {
    const fileId = session.fileIds[i] ?? session.fileIds[0];
    const pathId = session.lineIds[i]!;
    if (fileId && lineKeySet.has(openingStatsLineKey(fileId, pathId))) return true;
  }
  return false;
}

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
  await openingMasteryStore.ensureLoaded().catch(() => {});
  // Yield so the openings hub / stats shell can paint before the heavy parse.
  await Promise.resolve();
  const folderLineKeys = folderLineKeyIndex({
    folders: input.folders,
    files: input.files,
  });
  const { sessions, events } = await openingStatsStore.loadAll({ folderLineKeys });
  await Promise.resolve();
  const nowMs = input.nowMs ?? Date.now();
  const period = periodPresetToStatsPeriod(input.filters.period, nowMs);
  const unified = unifiedDashboardModes();
  const modes = unified.activity;
  const filters: OpeningStatsDashboardFilters = { ...input.filters, mode: 'all' };

  const lines = collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: filters.scope,
    side: filters.side,
    tagIds: filters.tagIds,
    favoritesOnly: filters.favoritesOnly,
  });
  await Promise.resolve();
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
    modes: unified.mastery,
  });

  const currentMastery = new Map<string, OpeningAdaptiveMasteryState>();
  for (const [key, state] of masteryStates) {
    const cur = revisionMap.get(openingStatsLineKey(state.fileId, state.pathId));
    if (cur != null && state.contentRevision !== cur) continue;
    if (!lineKeySet.has(openingStatsLineKey(state.fileId, state.pathId))) continue;
    currentMastery.set(key, state);
  }

  // Legacy binary histories — flag limited data only; never invent RCA credits.
  const legacyBinaryHistoryByLine = new Map<string, readonly unknown[]>();
  const snap = openingMasteryStore.getSnapshot();
  for (const line of lines) {
    const key = openingLineKey(line.fileId, line.pathId);
    const hist = snap.lines[key]?.recent;
    if (hist && hist.length > 0) {
      legacyBinaryHistoryByLine.set(
        openingStatsLineKey(line.fileId, line.pathId),
        hist,
      );
    }
  }

  const pedagogicalStates = derivePedagogicalStates({
    sessions,
    events,
    lines: lines.map((l) => ({
      fileId: l.fileId,
      pathId: l.pathId,
      contentRevision: l.contentRevision,
    })),
    legacyBinaryHistoryByLine,
    modes: ['play', 'recite-line', 'review', 'learn'],
  });

  const pedagogyCounts = countPedagogicalStates(pedagogicalStates.values());
  const discovery = buildRepertoireDiscovery(pedagogicalStates.values());
  const soonAcquired = buildSoonAcquiredInsight(pedagogicalStates.values(), nowMs);

  const periodSessions = filterSessionsByPeriod(sessions, period).filter(
    (s) =>
      (modes as readonly string[]).includes(s.exerciseMode) &&
      sessionTouchesScope(s, lineKeySet),
  );
  const periodEvents = filterEventsByPeriod(events, period).filter((e) =>
    lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );

  const performance = buildPedagogyPerformance({
    sessions: periodSessions,
    events: periodEvents,
    modes: unified.rates,
    lineKeySet,
  });

  const modalityPerformance = buildModalityPerformance({
    sessions: periodSessions,
    events: periodEvents.filter((e) => unified.rates.includes(e.exerciseMode)),
  });

  const periodComparison = buildPeriodComparison({
    sessions: sessions.filter(
      (s) =>
        (modes as readonly string[]).includes(s.exerciseMode) &&
        sessionTouchesScope(s, lineKeySet),
    ),
    events: events.filter((e) =>
      lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
    ),
    period,
    modes: unified.rates,
  });

  const lineMeta = new Map(
    lines.map((l) => [
      openingStatsLineKey(l.fileId, l.pathId),
      {
        displayName: l.displayName,
        folderName: l.folderName,
        side: l.side,
      },
    ] as const),
  );
  const visualHistory = buildVisualExerciseHistory({
    sessions: periodSessions,
    events: periodEvents,
    lineMeta,
    lineKeySet,
    modes: unified.rates,
    limit: 20,
  });

  const activityNow = new Date(nowMs);
  const activityMonth = buildActivityMonth({
    sessions: sessions.filter((s) => sessionTouchesScope(s, lineKeySet)),
    events: events.filter((e) =>
      lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
    ),
    year: activityNow.getFullYear(),
    month: activityNow.getMonth() + 1,
    nowMs,
    modes: unified.rates,
    lineKeySet,
  });
  const activityYear = buildActivityYear({
    sessions: sessions.filter((s) => sessionTouchesScope(s, lineKeySet)),
    events: events.filter((e) =>
      lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
    ),
    year: activityNow.getFullYear(),
    nowMs,
    modes: unified.rates,
    lineKeySet,
  });

  const frequentErrors = buildFrequentErrorCandidates({
    events: periodEvents.filter((e) => unified.rates.includes(e.exerciseMode)),
  });

  const todayWork = buildTodayWorkBuckets({
    pedagogicalStates,
    masteryStates: currentMastery.values(),
    frequentErrors,
  });

  const lineFolderByKey = new Map<string, string>();
  for (const line of lines) {
    lineFolderByKey.set(openingStatsLineKey(line.fileId, line.pathId), line.folderId);
  }
  const dueByLineKey = new Map<string, boolean>();
  for (const s of currentMastery.values()) {
    if (s.status === 'due') {
      dueByLineKey.set(openingStatsLineKey(s.fileId, s.pathId), true);
    }
  }
  await openingReviewLineActivationStore.ensureLoaded().catch(() => {});
  const activationSnap = openingReviewLineActivationStore.isReady()
    ? openingReviewLineActivationStore.getSnapshot()
    : null;
  const activationAvailable = isReviewActivationReady(activationSnap);
  const foldersById = new Map(input.folders.map((folder) => [folder.id, folder]));
  const filesById = new Map(input.files.map((file) => [file.id, file]));
  const activatedByLineKey = new Map<string, boolean>();
  let activatedLines = 0;
  for (const line of lines) {
    const key = openingStatsLineKey(line.fileId, line.pathId);
    const on = activationAvailable
      ? isLineEffectivelyActivatedForReview(
          activationSnap,
          foldersById.get(line.folderId),
          filesById.get(line.fileId),
          line.pathId,
        )
      : false;
    activatedByLineKey.set(key, on);
    if (on) activatedLines += 1;
  }
  const lastActivityByLineKey = new Map<string, string>();
  for (const session of sessions) {
    const at = session.endedAtIso || session.startedAtIso;
    if (!at) continue;
    for (let i = 0; i < session.lineIds.length; i += 1) {
      const fileId = session.fileIds[i] ?? session.fileIds[0];
      const pathId = session.lineIds[i];
      if (!fileId || !pathId) continue;
      const key = openingStatsLineKey(fileId, pathId);
      if (!lineKeySet.has(key)) continue;
      const prev = lastActivityByLineKey.get(key);
      if (!prev || at > prev) lastActivityByLineKey.set(key, at);
    }
  }
  const folderPedagogy = aggregateFolderPedagogy({
    folders: input.folders,
    lineFolderByKey,
    states: pedagogicalStates,
    dueByLineKey,
    activatedByLineKey,
    lastActivityByLineKey,
  });

  const acquisitionProgression = buildAcquisitionProgression({
    sessions: sessions.filter((session) => sessionTouchesScope(session, lineKeySet)),
    events,
    lines: lines.map((l) => ({
      fileId: l.fileId,
      pathId: l.pathId,
      contentRevision: l.contentRevision,
    })),
    modes: ['play', 'recite-line', 'review', 'learn'],
    period,
    nowMs,
  });

  const progression = buildOpeningProgression({
    sessions,
    events,
    period,
    periodPreset: filters.period as OpeningStatsPeriodPreset,
    modes: unified.rates,
    lineKeySet,
    nowMs,
    masterySampleEvery: filters.period === 'all' ? 2 : 1,
  });

  const overview = buildOpeningStatsOverview({
    lines,
    sessions,
    events,
    masteryStates: [...currentMastery.values()],
    period,
    modes: unified.mastery,
    periodFirstTrySeries: progression.map((p) => (p.empty ? null : p.firstTryRate)),
  });

  const modeComparison = buildOpeningModeComparison({
    sessions,
    events,
    period,
    modes: unified.rates,
    lineKeySet,
  });

  const boardBlind = buildBoardBlindComparison({
    events,
    period,
    lineKeySet,
  });

  const modeProgression = buildModeProgressionSeries({
    sessions,
    events,
    period,
    periodPreset: filters.period as OpeningStatsPeriodPreset,
    modes: ['play', 'recite-line'],
    lineKeySet,
    nowMs,
    masterySampleEvery: filters.period === 'all' ? 3 : 2,
  });

  const lineRows = buildOpeningStatsLineRows({
    lines,
    sessions,
    events,
    masteryStates: currentMastery,
    pedagogicalStates,
    period,
    modes: unified.mastery,
    sort: input.sort ?? 'name',
    search: input.search,
  });

  const weakPlies = buildWeakPlyRows({
    events,
    period,
    modes: unified.rates,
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
    filters,
    lines,
    overview,
    pedagogy: {
      counts: pedagogyCounts,
      acquiredPercent: acquiredPercent(pedagogyCounts),
      states: pedagogicalStates,
    },
    reviewActivation: {
      activatedLines,
      totalLines: lines.length,
      available: activationAvailable,
    },
    discovery,
    soonAcquired,
    performance,
    modalityPerformance,
    periodComparison,
    visualHistory,
    activityMonth,
    activityYear,
    todayWork,
    folderPedagogy,
    frequentErrors,
    acquisitionProgression,
    modeComparison,
    boardBlind,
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
