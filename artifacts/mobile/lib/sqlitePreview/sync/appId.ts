/**
 * Business sync spaces follow the Android data space.
 * Production is reserved and is never inferred from Preview or Dev.
 */
export type SyncAppId = 'preview' | 'dev' | 'production';

export function syncAppIdFromEnv(
  variant = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT,
  client = process.env.EXPO_PUBLIC_APP_CLIENT,
): SyncAppId {
  const value = String(variant || client || '').trim().toLowerCase();
  if (value === 'dev' || value === 'development') return 'dev';
  if (value === 'production' || value === 'prod') return 'production';
  return 'preview';
}
