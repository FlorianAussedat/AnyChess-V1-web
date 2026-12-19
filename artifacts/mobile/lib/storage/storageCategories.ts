import { SYNCABLE_STORAGE_KEYS } from '../cloud/syncableKeys.ts';
import { COMMUNITY_DOWNLOADS_KEY } from '../communityRepertoires/provenance.ts';
import { COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY } from '../communityRepertoires/downloadCounterRetry.ts';
import { StorageKeys } from './StorageKeys.ts';

/** Stable category ids. Names never come from array position. */
export const STORAGE_CATEGORY_BY_KEY: Readonly<Record<string, string>> = {
  [StorageKeys.repertoires.key]: 'openings',
  [StorageKeys.gameLibrary.key]: 'gameLibrary',
  [StorageKeys.pgnCommentTranslations.key]: 'commentTranslations',
  [StorageKeys.pgnTranslationQueue.key]: 'translationQueue',
  [StorageKeys.openingLineMastery.key]: 'openingMastery',
  [StorageKeys.openingEnrichments.key]: 'openingEnrichments',
  [StorageKeys.openingFolderSheets.key]: 'folderSheets',
  [StorageKeys.openingReviewLineActivation.key]: 'openingReviewActivation',
  [StorageKeys.openingStatsMeta.key]: 'openingStats',
  [StorageKeys.userPreferences.key]: 'preferences',
  [StorageKeys.userProfile.key]: 'profile',
  [StorageKeys.openingQuizRecords.key]: 'openingQuizRecords',
  [StorageKeys.moveNamingSession60.key]: 'moveNaming',
  [StorageKeys.playMoveSession60.key]: 'playMove',
  [StorageKeys.blindMemoryRecords.key]: 'blindRecords',
  [StorageKeys.puzzleHistory.key]: 'puzzleHistory',
  [StorageKeys.puzzleStreaks.key]: 'puzzleStreaks',
  [StorageKeys.chessCultureHistory.key]: 'cultureHistory',
  [StorageKeys.chessCultureFeedback.key]: 'cultureFeedback',
  [StorageKeys.endgameTrainingV2.key]: 'endgameTraining',
  [StorageKeys.theoreticalEndgameV2.key]: 'theoreticalEndgame',
  [StorageKeys.continueLineRecent.key]: 'continueLine',
  [COMMUNITY_DOWNLOADS_KEY]: 'communityDownloads',
  [COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY]: 'communityPendingDownloads',
};

export function storageCategoryIds(): string[] {
  return SYNCABLE_STORAGE_KEYS.map((key) => {
    const category = STORAGE_CATEGORY_BY_KEY[key];
    if (!category) throw new Error('storage_category_unmapped');
    return category;
  });
}

export function storageCategoryForKey(key: string): string | null {
  return STORAGE_CATEGORY_BY_KEY[key] ?? null;
}
