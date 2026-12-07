/**
 * Lot 05 — load Mon entraînement programme from live stores.
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import {
  eligibleReviewLines,
  listReviewPoolEntries,
} from '../repertoire/pickReviewLine.ts';
import { openingReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import { repertoireService } from '../repertoire/RepertoireService.ts';
import {
  reconstructAdaptiveMastery,
  buildRevisionCandidates,
  adaptiveStateKey,
} from '../openingRevision/index.ts';
import { derivePedagogicalStates } from '../openingPedagogy/derivePedagogicalState.ts';
import { buildIntelligentTrainingProgramme } from './buildProgramme.ts';
import { buildLearningSuggestions } from './learningSuggestions.ts';
import type { IntelligentTrainingProgramme, TrainingScopeFilter } from './types.ts';

export async function loadIntelligentTrainingProgramme(input?: {
  scope?: TrainingScopeFilter;
  preferFolderId?: string | null;
}): Promise<IntelligentTrainingProgramme> {
  const scope = input?.scope ?? { side: 'all' as const };
  await openingEnrichmentStore.ensureLoaded().catch(() => {});
  await repertoireService.migrateReviewLineActivation().catch(() => {});

  const folders = repertoireService.getFolders();
  const files = repertoireService.getAllFiles();
  const activation = openingReviewLineActivationStore.isReady()
    ? openingReviewLineActivationStore.getSnapshot()
    : null;

  const { sessions, events } = await openingStatsStore.loadAll();
  const reconstructed = reconstructAdaptiveMastery({
    sessions,
    events,
    modes: ['play', 'recite-line', 'review'],
  });

  const entries = activation
    ? listReviewPoolEntries(folders, files, { activation })
    : [];
  const sideFilter =
    scope.side === 'all' ? undefined : (scope.side as 'white' | 'black');
  let picks = eligibleReviewLines(entries, { side: sideFilter });
  if (scope.folderId) {
    picks = picks.filter((p) => p.folder.id === scope.folderId);
  }

  const candidatesPlay = buildRevisionCandidates(picks, reconstructed, 'play');
  const candidates = candidatesPlay.map((c) => {
    if (c.state.outcomeHistory.length > 0 || c.state.scorePercent != null) return c;
    for (const mode of ['recite-line', 'review'] as const) {
      const key = adaptiveStateKey(c.fileId, c.pathId, mode, c.contentRevision);
      const alt = reconstructed.get(key);
      if (alt && (alt.outcomeHistory.length > 0 || alt.scorePercent != null)) {
        return { ...c, state: alt };
      }
    }
    return c;
  });

  const pedagogicalStates = derivePedagogicalStates({
    sessions,
    events,
    lines: candidates.map((c) => ({
      fileId: c.fileId,
      pathId: c.pathId,
      contentRevision: c.contentRevision,
    })),
    modes: ['play', 'recite-line', 'review', 'learn'],
  });

  const folderNames = new Map(folders.map((f) => [f.id, f.name]));
  const learning = buildLearningSuggestions({
    folders,
    files,
    activation,
    pedagogicalStates,
    preferFolderId: input?.preferFolderId ?? scope.folderId,
    side: scope.side,
  });

  return buildIntelligentTrainingProgramme({
    candidates,
    events,
    pedagogicalStates,
    scope,
    folderNames,
    learningSuggestions: learning,
    noActivation: !activation?.migratedAt || entries.length === 0,
  });
}
