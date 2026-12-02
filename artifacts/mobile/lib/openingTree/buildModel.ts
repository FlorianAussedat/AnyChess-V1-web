/**
 * Offline facade: repertoire → tree forest + mastery projection (PR08).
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
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import {
  folderLineKeyIndex,
  currentRevisionMap,
} from '../openingStatsDashboard/scope.ts';
import type {
  OpeningStatsScopeFilter,
  OpeningStatsSideFilter,
} from '../openingStatsDashboard/filters.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { collectOpeningTreeLines } from './fromRepertoire.ts';
import { buildOpeningTree } from './buildTree.ts';
import type { OpeningTreeForest } from './types.ts';

export type OpeningTreeModel = {
  forest: OpeningTreeForest;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  durationMs: number;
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
  nowMs?: number;
}): Promise<OpeningTreeModel> {
  const t0 = Date.now();
  await openingEnrichmentStore.ensureLoaded().catch(() => {});
  const folderLineKeys = folderLineKeyIndex({
    folders: input.folders,
    files: input.files,
  });
  const { sessions, events } = await openingStatsStore.loadAll({ folderLineKeys });

  const lines = collectOpeningTreeLines({
    folders: input.folders,
    files: input.files,
    scope: input.scope ?? { kind: 'all' },
    side: input.side ?? 'all',
    tagIds: input.tagIds,
    favoritesOnly: input.favoritesOnly,
  });

  const forest = buildOpeningTree({ lines, nowMs: input.nowMs });
  const mode = input.mode ?? 'recite-line';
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
    const cur = revisionMap.get(openingStatsLineKey(state.fileId, state.pathId));
    if (cur != null && state.contentRevision !== cur) continue;
    current.set(key, state);
  }

  return {
    forest,
    masteryStates: current,
    mode,
    durationMs: Date.now() - t0,
    sessions,
    events,
  };
}
