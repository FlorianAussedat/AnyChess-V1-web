import { StorageKeys } from './StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../cloud/syncableKeys.ts';
import { COMMUNITY_DOWNLOADS_KEY } from '../communityRepertoires/provenance.ts';
import { COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY } from '../communityRepertoires/downloadCounterRetry.ts';
import type { MessageKey } from '../i18n/messages.ts';

/** Explicit key → label map. Never zip labels by array position. */
export const STORAGE_CATEGORY_BY_KEY: Record<string, MessageKey> = {
  [StorageKeys.repertoires.key]: 'storage.openings',
  [StorageKeys.gameLibrary.key]: 'storage.games',
  [StorageKeys.pgnCommentTranslations.key]: 'storage.translations',
  [StorageKeys.pgnTranslationQueue.key]: 'storage.queue',
  [StorageKeys.openingLineMastery.key]: 'storage.mastery',
  [StorageKeys.openingEnrichments.key]: 'storage.enrichments',
  [StorageKeys.openingFolderSheets.key]: 'storage.folderSheets',
  [StorageKeys.openingReviewLineActivation.key]: 'storage.reviewActivation',
  [StorageKeys.openingStatsMeta.key]: 'storage.statsMeta',
  [StorageKeys.userPreferences.key]: 'storage.preferences',
  [StorageKeys.userProfile.key]: 'storage.profile',
  [StorageKeys.openingQuizRecords.key]: 'storage.openingQuiz',
  [StorageKeys.moveNamingSession60.key]: 'storage.moveNaming',
  [StorageKeys.playMoveSession60.key]: 'storage.playMove',
  [StorageKeys.blindMemoryRecords.key]: 'storage.blind',
  [StorageKeys.puzzleHistory.key]: 'storage.puzzleHistory',
  [StorageKeys.puzzleStreaks.key]: 'storage.puzzleStreaks',
  [StorageKeys.chessCultureHistory.key]: 'storage.cultureHistory',
  [StorageKeys.chessCultureFeedback.key]: 'storage.cultureFeedback',
  [StorageKeys.endgameTrainingV2.key]: 'storage.endgames',
  [StorageKeys.theoreticalEndgameV2.key]: 'storage.theoretical',
  [StorageKeys.continueLineRecent.key]: 'storage.continueLine',
  [COMMUNITY_DOWNLOADS_KEY]: 'storage.communityDownloads',
  [COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY]: 'storage.communityPending',
};

export function storageCategoryMessageKey(
  key: string,
  index: number,
): MessageKey {
  return STORAGE_CATEGORY_BY_KEY[key] ?? STORAGE_CATEGORY_BY_KEY[SYNCABLE_STORAGE_KEYS[index] ?? ''] ?? 'storage.recovery';
}
