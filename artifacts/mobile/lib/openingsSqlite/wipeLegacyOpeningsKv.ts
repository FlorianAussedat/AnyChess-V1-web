/**
 * One-shot local reset of AsyncStorage openings corpus keys.
 * Does not touch Vosk assets, preferences, cloud session, or remote data.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { OPENING_STATS_META_KEY, isOpeningStatsBatchKey } from '../openingStats/types.ts';
import { isRepertoireBodyKey } from '../repertoire/storage/repertoireBodyShards.ts';

const MASTERY_KEY = 'anychess.openingLineMastery.v1';
const ENRICHMENT_KEY = 'anychess.openingEnrichments.v1';

export function isLegacyOpeningsWipeKey(key: string): boolean {
  if (key === StorageKeys.repertoires.key) return true;
  if (key === StorageKeys.repertoiresLegacyV1.key) return true;
  if (isRepertoireBodyKey(key)) return true;
  if (key === OPENING_STATS_META_KEY) return true;
  if (isOpeningStatsBatchKey(key)) return true;
  if (key === MASTERY_KEY) return true;
  if (key === ENRICHMENT_KEY) return true;
  return false;
}

export async function wipeLegacyOpeningsAsyncStorageKeys(
  storage: KeyValueStorage,
): Promise<{ removed: number }> {
  const keys = [...((await storage.getAllKeys?.()) ?? [])];
  const targets = keys.filter(isLegacyOpeningsWipeKey);
  if (targets.length === 0) return { removed: 0 };
  if (storage.multiRemove) {
    await storage.multiRemove(targets);
  } else {
    for (const key of targets) await storage.removeItem(key);
  }
  return { removed: targets.length };
}
