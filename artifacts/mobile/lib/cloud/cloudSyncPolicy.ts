/** Lot 03 keeps business data local. Cloud backup and sync stay closed. */
export function isCloudSyncDisabled(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants').default as {
      expoConfig?: { extra?: { cloudSyncDisabled?: boolean } };
    };
    if (Constants.expoConfig?.extra?.cloudSyncDisabled === true) return true;
  } catch {
    /* Node tests without Expo Constants */
  }
  return false;
}
