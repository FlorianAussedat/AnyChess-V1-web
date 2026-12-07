/**
 * One-shot local reset of AsyncStorage openings corpus keys.
 * Does not touch Vosk assets, preferences, cloud session, or remote data.
 * Uses native AsyncStorage APIs so removals do NOT emit cloud mutation notifies
 * (would otherwise push empty tombstones / empty repertoire to the server).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { OPENING_STATS_META_KEY, isOpeningStatsBatchKey } from '../openingStats/types.ts';
import { isRepertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';

export function isLegacyOpeningsWipeKey(key: string): boolean {
  if (key === StorageKeys.repertoires.key) return true;
  if (key === StorageKeys.repertoiresLegacyV1.key) return true;
  if (isRepertoireBodyKey(key)) return true;
  if (key === OPENING_STATS_META_KEY) return true;
  if (isOpeningStatsBatchKey(key)) return true;
  if (key === StorageKeys.openingLineMastery.key) return true;
  if (key === StorageKeys.openingEnrichments.key) return true;
  if (key === StorageKeys.openingFolderSheets.key) return true;
  if (key === StorageKeys.openingReviewLineActivation.key) return true;
  return false;
}

/** Silent wipe against a KeyValueStorage handle (tests / Memory). */
export async function wipeLegacyOpeningsAsyncStorageKeys(
  storage: KeyValueStorage,
): Promise<{ removed: number }> {
  const keys = [...((await storage.getAllKeys?.()) ?? [])];
  const targets = keys.filter(isLegacyOpeningsWipeKey);
  if (targets.length === 0) return { removed: 0 };
  // Prefer direct map deletes when possible — avoid notify paths.
  for (const key of targets) {
    if (storage.updateItem) {
      // Memory backends: updateItem does not notify cloud.
      await storage.updateItem(key, () => null);
    } else {
      await storage.removeItem(key);
    }
  }
  return { removed: targets.length };
}

/**
 * Device wipe: talk to AsyncStorage native module only (no KeyValue notifyWrite).
 */
export async function wipeLegacyOpeningsFromNativeAsyncStorage(): Promise<{
  removed: number;
}> {
  try {
    const keys = [...(await AsyncStorage.getAllKeys())];
    const targets = keys.filter(isLegacyOpeningsWipeKey);
    if (targets.length === 0) return { removed: 0 };
    await AsyncStorage.multiRemove(targets);
    return { removed: targets.length };
  } catch {
    return { removed: 0 };
  }
}
