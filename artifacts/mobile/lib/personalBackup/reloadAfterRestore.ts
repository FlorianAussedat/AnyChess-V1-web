/**
 * Discard in-memory caches and reload durable stores after a personal restore.
 */
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { invalidateAllGameRepertoireReports } from '../gameRepertoireAnalysis/reportCache.ts';
import { invalidateTrainingPathsCache } from '../repertoire/trainingPathsCache.ts';

export async function reloadStoresAfterPersonalRestore(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  invalidateTrainingPathsCache();
  invalidateAllGameRepertoireReports();

  try {
    const { repertoireService } = await import('../repertoire/index.ts');
    repertoireService.discardCachedSnapshot();
  } catch {
    /* next screen reload */
  }
  try {
    const { openingEnrichmentStore } = await import(
      '../repertoire/OpeningEnrichmentStore.ts'
    );
    openingEnrichmentStore.discardCachedSnapshot();
  } catch {
    /* ignore */
  }
  try {
    const { openingFolderSheetStore } = await import(
      '../repertoire/OpeningFolderSheetStore.ts'
    );
    openingFolderSheetStore.discardCachedSnapshot();
  } catch {
    /* ignore */
  }
  try {
    const { openingReviewLineActivationStore } = await import(
      '../repertoire/OpeningReviewLineActivationStore.ts'
    );
    openingReviewLineActivationStore.discardCachedSnapshot();
  } catch {
    /* ignore */
  }
  try {
    const { openingMasteryStore } = await import(
      '../repertoire/OpeningMasteryStore.ts'
    );
    openingMasteryStore.resetForTests();
    await openingMasteryStore.ensureLoaded();
  } catch {
    /* ignore */
  }
  try {
    const { openingStatsStore } = await import(
      '../openingStats/OpeningStatsStore.ts'
    );
    openingStatsStore.discardCached();
  } catch {
    /* ignore */
  }
  try {
    const { preferencesStore } = await import(
      '../preferences/PreferencesStore.ts'
    );
    if (preferencesStore.usesStorage(storage)) {
      await preferencesStore.reloadFromStorage();
    }
  } catch {
    /* ignore */
  }
  try {
    const { profileStore } = await import('../profile/ProfileStore.ts');
    if (profileStore.usesStorage(storage)) {
      await profileStore.reloadFromStorage();
    }
  } catch {
    /* ignore */
  }
  try {
    const { pgnCommentTranslationStore } = await import(
      '../pgnComments/PgnCommentTranslationStore.ts'
    );
    pgnCommentTranslationStore.discardCachedSnapshot();
  } catch {
    /* ignore */
  }
  try {
    const { pgnTranslationQueue } = await import(
      '../pgnComments/PgnTranslationQueue.ts'
    );
    if (pgnTranslationQueue.matchesStorage?.(storage)) {
      pgnTranslationQueue.discardHeldWork();
      await pgnTranslationQueue.reloadFromStorage();
    }
  } catch {
    /* ignore */
  }
  try {
    const { gameLibraryStore } = await import('../gameLibrary/GameLibraryStore.ts');
    await gameLibraryStore.getSnapshot();
  } catch {
    /* ignore */
  }
}
