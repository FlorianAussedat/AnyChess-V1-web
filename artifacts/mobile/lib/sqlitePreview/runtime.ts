/**
 * SQLite Essai runtime detection.
 * Distributed Stable / Preview / Dev never set extra.sqlitePreview.
 */
export function isSqlitePreviewRuntime(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { extra?: { sqlitePreview?: boolean } } };
      expoConfig?: { extra?: { sqlitePreview?: boolean } };
    };
    const extra = (mod.default ?? mod).expoConfig?.extra;
    if (extra?.sqlitePreview === true) return true;
  } catch {
    /* Node tests without Expo Constants */
  }
  const client = String(process.env.EXPO_PUBLIC_APP_CLIENT ?? '')
    .trim()
    .toLowerCase();
  const variant = String(process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? process.env.ANYCHESS_VARIANT ?? '')
    .trim()
    .toLowerCase();
  return client === 'sqlitepreview' || variant === 'sqlitepreview';
}
