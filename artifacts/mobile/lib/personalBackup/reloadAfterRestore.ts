/**
 * Discard in-memory caches and reload durable stores after a personal restore.
 * Uses production discard/reload paths — not test-only helpers.
 */
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { invalidateAllGameRepertoireReports } from '../gameRepertoireAnalysis/reportCache.ts';
import { invalidateTrainingPathsCache } from '../repertoire/trainingPathsCache.ts';

export type StoreReloadFailure = {
  store: string;
  message: string;
};

export type StoreReloadReport = {
  ok: boolean;
  failures: StoreReloadFailure[];
};

async function runStep(
  store: string,
  failures: StoreReloadFailure[],
  fn: () => Promise<void> | void,
  opts?: { critical?: boolean },
): Promise<void> {
  try {
    await fn();
  } catch (e) {
    failures.push({
      store,
      message: e instanceof Error ? e.message : String(e),
    });
    if (opts?.critical) throw e;
  }
}

export async function reloadStoresAfterPersonalRestore(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<StoreReloadReport> {
  const failures: StoreReloadFailure[] = [];

  invalidateTrainingPathsCache();
  invalidateAllGameRepertoireReports();

  await runStep('repertoireService', failures, async () => {
    const { repertoireService } = await import('../repertoire/index.ts');
    repertoireService.discardCachedSnapshot();
  });
  await runStep('openingEnrichmentStore', failures, async () => {
    const { openingEnrichmentStore } = await import(
      '../repertoire/OpeningEnrichmentStore.ts'
    );
    openingEnrichmentStore.discardCachedSnapshot();
  });
  await runStep('openingFolderSheetStore', failures, async () => {
    const { openingFolderSheetStore } = await import(
      '../repertoire/OpeningFolderSheetStore.ts'
    );
    openingFolderSheetStore.discardCachedSnapshot();
  });
  await runStep('openingReviewLineActivationStore', failures, async () => {
    const { openingReviewLineActivationStore } = await import(
      '../repertoire/OpeningReviewLineActivationStore.ts'
    );
    openingReviewLineActivationStore.discardCachedSnapshot();
  });
  await runStep(
    'openingMasteryStore',
    failures,
    async () => {
      const { openingMasteryStore } = await import(
        '../repertoire/OpeningMasteryStore.ts'
      );
      openingMasteryStore.discardCachedSnapshot();
      await openingMasteryStore.ensureLoaded();
    },
    { critical: true },
  );
  await runStep('openingStatsStore', failures, async () => {
    const { openingStatsStore } = await import(
      '../openingStats/OpeningStatsStore.ts'
    );
    openingStatsStore.discardCached();
  });
  await runStep(
    'preferencesStore',
    failures,
    async () => {
      const { preferencesStore } = await import(
        '../preferences/PreferencesStore.ts'
      );
      if (preferencesStore.usesStorage(storage)) {
        await preferencesStore.reloadFromStorage();
      }
    },
    { critical: true },
  );
  await runStep('profileStore', failures, async () => {
    const { profileStore } = await import('../profile/ProfileStore.ts');
    if (profileStore.usesStorage(storage)) {
      await profileStore.reloadFromStorage();
    }
  });
  await runStep('pgnCommentTranslationStore', failures, async () => {
    const { pgnCommentTranslationStore } = await import(
      '../pgnComments/PgnCommentTranslationStore.ts'
    );
    pgnCommentTranslationStore.discardCachedSnapshot();
  });
  await runStep('pgnTranslationQueue', failures, async () => {
    const { pgnTranslationQueue } = await import(
      '../pgnComments/PgnTranslationQueue.ts'
    );
    if (pgnTranslationQueue.matchesStorage?.(storage)) {
      pgnTranslationQueue.discardHeldWork();
      await pgnTranslationQueue.reloadFromStorage();
    }
  });
  await runStep(
    'gameLibraryStore',
    failures,
    async () => {
      const { getActiveGameLibraryStore } = await import(
        '../gameLibrary/activeLibraryStore.ts'
      );
      const store = getActiveGameLibraryStore();
      store.discardCachedSnapshot();
      await store.getSnapshot();
    },
    { critical: true },
  );

  // Exercise sessions are device-ephemeral and may point at pre-restore IDs.
  await runStep('activitySessions', failures, async () => {
    const { discardAllActivitySessionsAfterRestore } = await import(
      '../activitySessions/ActivitySessionsStore.ts'
    );
    await discardAllActivitySessionsAfterRestore();
  });

  if (failures.some((f) => f.store === 'openingMasteryStore' || f.store === 'preferencesStore' || f.store === 'gameLibraryStore')) {
    const err = new Error(
      `reload_failed:${failures.map((f) => f.store).join(',')}`,
    );
    (err as Error & { failures: StoreReloadFailure[] }).failures = failures;
    throw err;
  }

  return { ok: failures.length === 0, failures };
}
