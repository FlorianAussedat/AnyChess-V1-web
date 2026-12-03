/**
 * Offline facade: repertoire → tree forest + mastery projection (PR08).
 *
 * Forest construction is intentionally filter-scoped and must NOT re-run on
 * every active-node navigation gesture — only when the repertoire scope or
 * mastery mode changes.
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { reconstructAdaptiveMastery } from '../openingRevision/reconstruct.ts';
import { systemOpeningRevisionClock } from '../openingRevision/clock.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import type {
  RepertoireFolder,
  StoredPgnFile,
} from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import {
  collectDashboardLines,
  currentRevisionMap,
} from '../openingStatsDashboard/scope.ts';
import type {
  OpeningStatsScopeFilter,
  OpeningStatsSideFilter,
} from '../openingStatsDashboard/filters.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  derivePedagogicalStates,
  type PedagogicalLineState,
} from '../openingPedagogy/index.ts';
import { collectOpeningTreeLines } from './fromRepertoire.ts';
import { buildOpeningTree } from './buildTree.ts';
import type { OpeningTreeForest } from './types.ts';

export type OpeningTreeBuildTimings = {
  parseMs: number;
  forestMs: number;
  transposeMs: number;
  statsLoadMs: number;
  statsMs: number;
  totalMs: number;
};

export type OpeningTreeModel = {
  forest: OpeningTreeForest;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  pedagogicalStates: Map<string, PedagogicalLineState>;
  mode: OpeningExerciseModeId;
  durationMs: number;
  timings: OpeningTreeBuildTimings;
  sessions: OpeningTrainingSession[];
  events: OpeningMoveAttemptEvent[];
};

export async function buildOpeningTreeModel(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  scope?: OpeningStatsScopeFilter;
  side?: OpeningStatsSideFilter;
  tagIds?: readonly string[];
  favoritesOnly?: boolean;
  mode?: OpeningExerciseModeId;
  showMastery?: boolean;
  reuseForest?: OpeningTreeForest;
  nowMs?: number;
}): Promise<OpeningTreeModel> {
  const t0 = Date.now();
  await openingEnrichmentStore.ensureLoaded().catch(() => {});
  const tLines = performance.now();
  const lines =
    input.reuseForest?.lines ??
    collectOpeningTreeLines({
      folders: input.folders,
      files: input.files,
      scope: input.scope ?? { kind: 'all' },
      side: input.side ?? 'all',
      tagIds: input.tagIds,
      favoritesOnly: input.favoritesOnly,
    });
  const parseMs = performance.now() - tLines;
  const tForest = performance.now();
  const forest =
    input.reuseForest ?? buildOpeningTree({ lines, nowMs: input.nowMs });
  const transposeMs = input.reuseForest ? 0 : (forest.transposeMs ?? 0);
  const forestMs = input.reuseForest
    ? 0
    : performance.now() - tForest - transposeMs;
  const mode = input.mode ?? 'recite-line';
  if (input.showMastery === false) {
    const totalMs = Date.now() - t0;
    return {
      forest,
      mode,
      durationMs: totalMs,
      masteryStates: new Map(),
      pedagogicalStates: new Map(),
      sessions: [],
      events: [],
      timings: {
        parseMs,
        forestMs,
        transposeMs,
        statsLoadMs: 0,
        statsMs: 0,
        totalMs,
      },
    };
  }

  const tLoad = performance.now();
  const parents = new Map(
    input.folders.map((folder) => [folder.id, folder.parentId]),
  );
  const folderLineKeys = new Map(
    input.folders.map((folder) => [folder.id, new Set<string>()]),
  );
  const allLines = collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: { kind: 'all' },
    side: 'all',
  });
  for (const line of allLines) {
    let id: string | null | undefined = line.folderId;
    const key = openingStatsLineKey(line.fileId, line.pathId);
    while (id) {
      const keys = folderLineKeys.get(id);
      if (!keys || keys.has(key)) break;
      keys.add(key);
      id = parents.get(id);
    }
  }
  const { sessions, events } = await openingStatsStore.loadAll({
    folderLineKeys,
  });
  const statsLoadMs = performance.now() - tLoad;
  const tStats = performance.now();
  const revisionMap = currentRevisionMap(
    lines.map((l) => ({
      fileId: l.fileId,
      pathId: l.pathId,
      folderId: l.folderId,
      side: l.side,
      displayName: l.displayName,
      folderName: l.folderName,
      pathSans: l.pathSans,
      contentRevision: l.contentRevision,
      favorite: l.favorite,
      tags: l.tags,
    })),
  );

  const clock =
    input.nowMs != null
      ? {
          nowMs: () => input.nowMs!,
          nowIso: () => new Date(input.nowMs!).toISOString(),
        }
      : systemOpeningRevisionClock();

  const masteryStates = reconstructAdaptiveMastery({
    sessions,
    events,
    currentRevisionByLine: revisionMap,
    clock,
    modes: [mode],
  });

  // Keep current revision only
  const current = new Map<string, OpeningAdaptiveMasteryState>();
  for (const [key, state] of masteryStates) {
    const cur = revisionMap.get(
      openingStatsLineKey(state.fileId, state.pathId),
    );
    if (cur != null && state.contentRevision !== cur) continue;
    current.set(key, state);
  }
  const pedagogicalStates = derivePedagogicalStates({
    sessions,
    events,
    lines: lines.map((l) => ({
      fileId: l.fileId,
      pathId: l.pathId,
      contentRevision: l.contentRevision,
    })),
    modes: ['play', 'recite-line', 'review', 'learn'],
  });
  const statsMs = performance.now() - tStats;
  const totalMs = Date.now() - t0;

  return {
    forest,
    masteryStates: current,
    pedagogicalStates,
    mode,
    durationMs: totalMs,
    timings: {
      parseMs,
      statsLoadMs,
      forestMs,
      transposeMs,
      statsMs,
      totalMs,
    },
    sessions,
    events,
  };
}
