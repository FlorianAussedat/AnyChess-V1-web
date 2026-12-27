/**
 * Business sync spaces follow the Android data space.
 * Production is reserved and is never inferred from Preview or Dev.
 */
export type SyncAppId = 'preview' | 'dev' | 'production';

export function syncAppIdFromEnv(
  // Static process.env reads are required so the release bundle inlines them.
  variant = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? process.env.ANYCHESS_VARIANT,
  client = process.env.EXPO_PUBLIC_APP_CLIENT,
): SyncAppId {
  const value = String(variant ?? '').trim().toLowerCase();
  const app = String(client ?? '').trim().toLowerCase();
  if (value === 'dev' || value === 'development' || app === 'dev' || app === 'development') return 'dev';
  if (value === 'production' || value === 'prod' || app === 'production' || app === 'prod') return 'production';
  return 'preview';
}
