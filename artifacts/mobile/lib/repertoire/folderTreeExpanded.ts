/**
 * Device-local expand/collapse state for the openings folder tree.
 * Survives leaving the screen and restarting the app. Not synced.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { SqlitePreviewError } from '../sqlitePreview/errors.ts';

const KEY = StorageKeys.openingsTreeExpanded.key;

export async function loadExpandedFolderIds(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<string[]> {
  try {
    const bound = captureOperationStorage(storage);
    const raw = await bound.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch (error) {
    if (error instanceof SqlitePreviewError) throw error;
    return [];
  }
}

export async function saveExpandedFolderIds(
  ids: readonly string[],
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  const unique = [...new Set(ids)];
  await captureOperationStorage(storage).setItem(KEY, JSON.stringify(unique));
}
