import { STORAGE_LAB_CLIENT, STORAGE_LAB_VARIANT } from './constants.ts';

/**
 * Hard gate for the Android Storage Lab. Must stay false for every distributed
 * client (app, preview, dev, standalone). Never infer from __DEV__ alone.
 */
export function isStorageLabRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return readClient(env) === STORAGE_LAB_CLIENT;
}

export function readClient(env: NodeJS.ProcessEnv = process.env): string {
  return String(env.EXPO_PUBLIC_APP_CLIENT ?? '')
    .trim()
    .toLowerCase();
}

export function readVariant(env: NodeJS.ProcessEnv = process.env): string {
  return String(env.ANYCHESS_VARIANT ?? '')
    .trim()
    .toLowerCase();
}

/** Build-time / boot consistency: client and variant must both name storagelab. */
export function assertStorageLabBuildIdentity(env: NodeJS.ProcessEnv = process.env): void {
  if (readClient(env) !== STORAGE_LAB_CLIENT) {
    throw new Error('storage_lab_client_required');
  }
  const variant = readVariant(env);
  if (variant && variant !== STORAGE_LAB_VARIANT) {
    throw new Error('storage_lab_variant_mismatch');
  }
}

export function storageLabOfflinePolicy() {
  return {
    supabaseDisabled: true,
    cloudSyncDisabled: true,
    realAccountsForbidden: true,
    networkRequired: false,
  } as const;
}
