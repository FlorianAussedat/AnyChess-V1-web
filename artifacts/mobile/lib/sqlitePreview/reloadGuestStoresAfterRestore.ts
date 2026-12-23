/**
 * Drop in-memory product caches and re-read the restored guest database.
 * Backup publication and quarantine restore stay unchanged.
 */
import { publishGuestProductReload, rememberGuestRestoreRoute } from './guestProductReload.ts';

async function reloadProductStores(): Promise<void> {
  const { invalidateTrainingPathsCache } = await import('../repertoire/trainingPathsCache.ts');
  const { invalidateAllGameRepertoireReports } = await import('../gameRepertoireAnalysis/reportCache.ts');
  invalidateTrainingPathsCache();
  invalidateAllGameRepertoireReports();

  const { repertoireService } = await import('../repertoire/RepertoireService.ts');
  repertoireService.discardCachedSnapshot();
  const { openingEnrichmentStore } = await import('../repertoire/OpeningEnrichmentStore.ts');
  openingEnrichmentStore.discardCachedSnapshot();
  const { openingFolderSheetStore } = await import('../repertoire/OpeningFolderSheetStore.ts');
  openingFolderSheetStore.discardCachedSnapshot();
  const { openingReviewLineActivationStore } = await import('../repertoire/OpeningReviewLineActivationStore.ts');
  openingReviewLineActivationStore.discardCachedSnapshot();
  const { openingMasteryStore } = await import('../repertoire/OpeningMasteryStore.ts');
  openingMasteryStore.discardCachedSnapshot();
  const { openingStatsStore } = await import('../openingStats/OpeningStatsStore.ts');
  openingStatsStore.discardCached();
  const { pgnCommentTranslationStore } = await import('../pgnComments/PgnCommentTranslationStore.ts');
  pgnCommentTranslationStore.discardCachedSnapshot();
  const { pgnTranslationQueue } = await import('../pgnComments/PgnTranslationQueue.ts');
  pgnTranslationQueue.discardHeldWork();
  await pgnTranslationQueue.reloadFromStorage();

  const { preferencesStore } = await import('../preferences/PreferencesStore.ts');
  await preferencesStore.reloadFromStorage();
  const { profileStore } = await import('../profile/ProfileStore.ts');
  await profileStore.reloadFromStorage();

  const { reloadActivitySessionsFromStorage } = await import('../activitySessions/ActivitySessionsStore.ts');
  await reloadActivitySessionsFromStorage();

  await repertoireService.ensureLoaded();
  await openingMasteryStore.ensureLoaded();

  const { getActiveGameLibraryStore } = await import('../gameLibrary/activeLibraryStore.ts');
  const library = getActiveGameLibraryStore();
  library.discardCachedSnapshot();
  await library.getSnapshot();
}

export async function reloadGuestStoresAfterRestore(): Promise<void> {
  await reloadProductStores();
  rememberGuestRestoreRoute('/sauvegardes');
  publishGuestProductReload();
}

/** Drop the previous owner caches and remount screens. Stay on the current route. */
export async function reloadGuestStoresAfterOwnerChange(): Promise<void> {
  await reloadProductStores();
  publishGuestProductReload();
}
