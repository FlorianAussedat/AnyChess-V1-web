/**
 * Lot 05 — load Mon entraînement programme from live stores.
 *
 * Mode purity: candidates / plan / due dates use exactly one exercise mode
 * (`play` or `recite-line`). Pedagogical knowledge for learning suggestions
 * is shared across modes and includes deactivated lines in the scoped
 * repertoire. SRS due dates remain mode-specific.
 */
import { openingStatsStore } from '../openingStats/OpeningStatsStore.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import {
  eligibleReviewLines,
  listReviewPoolEntries,
} from '../repertoire/pickReviewLine.ts';
import { openingReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import { repertoireService } from '../repertoire/RepertoireService.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import {
  reconstructAdaptiveMastery,
  buildRevisionCandidates,
} from '../openingRevision/index.ts';
import { derivePedagogicalStates } from '../openingPedagogy/derivePedagogicalState.ts';
import { buildIntelligentTrainingProgramme } from './buildProgramme.ts';
import { buildLearningSuggestions } from './learningSuggestions.ts';
import { filterFilesByScope, filterFoldersByScope, folderIdsInScope } from './scopeHelpers.ts';
import type { IntelligentTrainingProgramme, TrainingScopeFilter } from './types.ts';

export type LoadIntelligentTrainingInput = {
  scope?: TrainingScopeFilter;
  preferFolderId?: string | null;
  /** Dashboard / launch mode — defaults to play. */
  exerciseMode?: 'play' | 'recite-line';
};

function collectAllScopedLines(
  folders: ReturnType<typeof repertoireService.getFolders>,
  files: ReturnType<typeof repertoireService.getAllFiles>,
  scope: TrainingScopeFilter,
): { fileId: string; pathId: string; contentRevision: number }[] {
  const scopedFiles = filterFilesByScope(folders, files, scope);
  const lines: { fileId: string; pathId: string; contentRevision: number }[] = [];
  for (const file of scopedFiles) {
    if (!file.pgnText?.trim()) continue;
    let paths: { id: string }[] = [];
    try {
      paths = cachedTrainingPathsForPgn(file.pgnText);
    } catch {
      continue;
    }
    const revision =
      openingEnrichmentStore.contentRevisionFor?.(file.id) ??
      openingEnrichmentStore.getFileMeta(file.id)?.contentRevision ??
      0;
    for (const path of paths) {
      lines.push({ fileId: file.id, pathId: path.id, contentRevision: revision });
    }
  }
  return lines;
}

export async function loadIntelligentTrainingProgramme(
  input?: LoadIntelligentTrainingInput,
): Promise<IntelligentTrainingProgramme> {
  const scope = input?.scope ?? { side: 'all' as const };
  const exerciseMode: OpeningExerciseModeId = input?.exerciseMode ?? 'play';
  let loadError: string | null = null;

  try {
    await openingEnrichmentStore.ensureLoaded();
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }

  try {
    await repertoireService.migrateReviewLineActivation();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    loadError = loadError ? `${loadError}; ${msg}` : msg;
  }

  const folders = repertoireService.getFolders();
  const files = repertoireService.getAllFiles();
  const folderIdSet = folderIdsInScope(folders, scope.folderId);
  const scopedFolders = filterFoldersByScope(folders, scope);
  const scopedFiles = filterFilesByScope(folders, files, scope);

  let activation = openingReviewLineActivationStore.isReady()
    ? openingReviewLineActivationStore.getSnapshot()
    : null;

  let sessions: Awaited<ReturnType<typeof openingStatsStore.loadAll>>['sessions'] = [];
  let events: Awaited<ReturnType<typeof openingStatsStore.loadAll>>['events'] = [];
  try {
    const all = await openingStatsStore.loadAll();
    sessions = all.sessions;
    events = all.events;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    loadError = loadError ? `${loadError}; ${msg}` : msg;
  }

  // Mode-pure SRS reconstruction — do not graft recite/review states onto play.
  const reconstructed = reconstructAdaptiveMastery({
    sessions,
    events,
    modes: [exerciseMode],
  });

  const entries = activation
    ? listReviewPoolEntries(scopedFolders, scopedFiles, { activation })
    : [];
  const sideFilter =
    scope.side === 'all' ? undefined : (scope.side as 'white' | 'black');
  const picks = eligibleReviewLines(entries, { side: sideFilter });
  const candidates = buildRevisionCandidates(picks, reconstructed, exerciseMode);

  // Full-repertoire pedagogy (includes deactivated lines in scope).
  const allLines = collectAllScopedLines(folders, files, scope);
  const pedagogicalStates = derivePedagogicalStates({
    sessions,
    events,
    lines: allLines,
    modes: ['play', 'recite-line', 'review', 'learn'],
  });

  const folderNames = new Map(folders.map((f) => [f.id, f.name]));
  const learning = buildLearningSuggestions({
    folders: scopedFolders.length ? scopedFolders : folders,
    files: scopedFiles.length ? scopedFiles : files,
    activation,
    pedagogicalStates,
    sessions,
    preferFolderId: input?.preferFolderId ?? scope.folderId,
    side: scope.side,
    folderIdSet,
  });

  const activationReady = !!activation?.migratedAt;
  const noActivation =
    !loadError && (!activationReady || (activationReady && entries.length === 0 && candidates.length === 0));

  return buildIntelligentTrainingProgramme({
    candidates,
    events,
    pedagogicalStates,
    scope,
    folderIdSet,
    folderNames,
    learningSuggestions: learning,
    noActivation,
    exerciseMode,
    loadError,
  });
}
