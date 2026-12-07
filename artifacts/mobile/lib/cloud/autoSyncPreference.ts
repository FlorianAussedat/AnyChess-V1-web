/**
 * Device-local automatic cloud sync preference (Lot 10).
 * Not synced to the account document — stays on the phone like Wi-Fi-only.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';

export const CLOUD_AUTO_SYNC_PREF_KEY = 'anychess.cloud.autoSyncEnabled.v1';

export async function readCloudAutoSyncEnabled(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<boolean> {
  const raw = await storage.getItem(CLOUD_AUTO_SYNC_PREF_KEY);
  if (raw == null) return true;
  return raw !== '0' && raw !== 'false';
}

export async function writeCloudAutoSyncEnabled(
  enabled: boolean,
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  await storage.setItem(CLOUD_AUTO_SYNC_PREF_KEY, enabled ? '1' : '0');
}
