/**
 * SQLite product runtime for AnyChess Preview and AnyChess Dev.
 * The baked Expo extra is the device identity. Node SQLite tests still set
 * client or variant `sqlitepreview`. Historical tests that only set client
 * `preview` or `dev` keep exercising the archived Preview/Dev KV path.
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
  if (client === 'sqlitepreview' || variant === 'sqlitepreview') return true;
  // Metro sets the SQLite router root for Preview and Dev. Node tests that only
  // name the historical Preview client do not set this root.
  const routerRoot = String(process.env.EXPO_ROUTER_APP_ROOT ?? '');
  return routerRoot.includes('sqlitePreview/app') || routerRoot.includes('sqlitePreview\\app');
}
