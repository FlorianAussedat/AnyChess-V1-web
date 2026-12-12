import { StorageKeys } from '../storage/StorageKeys.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { isOpeningStatsBatchKey } from '../openingStats/types.ts';
import { listOpeningStatsBatchKeysFromStorage } from '../openingStats/batchKeys.ts';
import { isRepertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';
import { WORKSPACE_GENERATION_DOC_KEY } from './workspaceGeneration.ts';
import { COMMUNITY_DOWNLOADS_KEY } from '../communityRepertoires/provenance.ts';
import { COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY } from '../communityRepertoires/downloadCounterRetry.ts';

/**
 * User-owned documents that follow a device across sign-in.
 * Ephemeral sessions (lecteur en cours, activités ouvertes) stay local.
 *
 * Opening-stats monthly batches are discovered dynamically from meta (and from
 * remote doc keys) so history is not forced into a single LWW JSON blob.
 */
export const SYNCABLE_STORAGE_KEYS = [
  StorageKeys.repertoires.key,
  StorageKeys.gameLibrary.key,
  StorageKeys.pgnCommentTranslations.key,
  StorageKeys.pgnTranslationQueue.key,
  StorageKeys.openingLineMastery.key,
  StorageKeys.openingEnrichments.key,
  StorageKeys.openingFolderSheets.key,
  StorageKeys.openingReviewLineActivation.key,
  StorageKeys.openingStatsMeta.key,
  StorageKeys.userPreferences.key,
  StorageKeys.userProfile.key,
  StorageKeys.openingQuizRecords.key,
  StorageKeys.moveNamingSession60.key,
  StorageKeys.playMoveSession60.key,
  StorageKeys.blindMemoryRecords.key,
  StorageKeys.puzzleHistory.key,
  StorageKeys.puzzleStreaks.key,
  StorageKeys.chessCultureHistory.key,
  StorageKeys.chessCultureFeedback.key,
  StorageKeys.endgameTrainingV2.key,
  StorageKeys.theoreticalEndgameV2.key,
  StorageKeys.continueLineRecent.key,
  COMMUNITY_DOWNLOADS_KEY,
  COMMUNITY_PENDING_DOWNLOAD_COUNTS_KEY,
] as const;

export type SyncableStorageKey = (typeof SYNCABLE_STORAGE_KEYS)[number];

export function isSyncableStorageKey(key: string): key is SyncableStorageKey {
  return (SYNCABLE_STORAGE_KEYS as readonly string[]).includes(key);
}

export function isExtendedSyncableStorageKey(key: string): boolean {
  return (
    isSyncableStorageKey(key) ||
    isOpeningStatsBatchKey(key) ||
    isRepertoireBodyKey(key) ||
    key === WORKSPACE_GENERATION_DOC_KEY
  );
}

async function listRepertoireBodyKeysFromStorage(
  storage: KeyValueStorage,
): Promise<string[]> {
  if (!storage.getAllKeys) return [];
  // A failed enumeration is not an empty document set.
  const keys = await storage.getAllKeys();
  return keys.filter(isRepertoireBodyKey);
}

/**
 * Fixed syncable keys plus opening-stats batch documents and repertoire PGN
 * body shards known locally and/or advertised by the remote document list.
 */
export async function listExtendedSyncableStorageKeys(
  storage: KeyValueStorage,
  remoteDocKeys: readonly string[] = [],
): Promise<string[]> {
  const batchKeys = await listOpeningStatsBatchKeysFromStorage(storage);
  const remoteBatches = remoteDocKeys.filter(isOpeningStatsBatchKey);
  const bodyKeys = await listRepertoireBodyKeysFromStorage(storage);
  const remoteBodies = remoteDocKeys.filter(isRepertoireBodyKey);
  const remoteGeneration = remoteDocKeys.filter(
    (key) => key === WORKSPACE_GENERATION_DOC_KEY,
  );
  return [
    ...new Set([
      ...SYNCABLE_STORAGE_KEYS,
      WORKSPACE_GENERATION_DOC_KEY,
      ...batchKeys,
      ...remoteBatches,
      ...bodyKeys,
      ...remoteBodies,
      ...remoteGeneration,
    ]),
  ];
}

export const CLOUD_ACTIVE_USER_KEY = 'anychess.cloud.activeUser.v1';
export const CLOUD_SESSION_KEY = 'anychess.cloud.session.v1';
export const CLOUD_LAST_BACKUP_KEY = 'anychess.cloud.lastBackup.v1';
export const CLOUD_BACKUP_INDEX_KEY = 'anychess.cloud.backup.index.v1';
export const ACCOUNT_DELETION_PENDING_KEY = 'anychess.account.deletion.pending.v1';
export const CLOUD_STATUS_KEY = 'anychess.cloud.status.v1';
/** Guest snapshot that matched an account and must not be imported or shown as guest. */
export const CLOUD_LEGACY_GUEST_KEY = 'anychess.cloud.legacyGuest.v1';
/** Phone settings that stay put when the account changes. */
export const DEVICE_PREFERENCES_KEY = 'anychess.device.preferences.v1';

export function cloudWorkspaceKey(ownerId: string): string {
  return `anychess.cloud.workspace.${ownerId}.v1`;
}

export function cloudBackupKey(stamp: string): string {
  return `anychess.cloud.backup.${stamp}.v1`;
}

export const GUEST_OWNER_ID = 'guest';
