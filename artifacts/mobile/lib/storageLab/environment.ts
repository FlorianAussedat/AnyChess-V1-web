import { STORAGE_LAB_CLIENT, STORAGE_LAB_PACKAGE, STORAGE_LAB_VARIANT } from './constants.ts';

/**
 * Baked Expo identity (assets/app.config). Used when EXPO_PUBLIC_* was not
 * inlined into the Hermes bundle — the failure mode of Storage Lab vc1.
 */
export type StorageLabExpoIdentity = {
  storageLab?: boolean;
  anychessVariant?: string;
  androidPackage?: string;
};

let identityReader: () => StorageLabExpoIdentity | null = readExpoIdentityFromConstants;

/** Test seam only — never call from product code. */
export function setStorageLabIdentityReaderForTests(
  reader: (() => StorageLabExpoIdentity | null) | null,
): void {
  identityReader = reader ?? readExpoIdentityFromConstants;
}

function readExpoIdentityFromConstants(): StorageLabExpoIdentity | null {
  try {
    // Metro/Hermes interop: prefer .default, fall back to module namespace (vc2 miss).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: {
        expoConfig?: {
          android?: { package?: string };
          extra?: { storageLab?: boolean; anychessVariant?: string };
        };
      };
      expoConfig?: {
        android?: { package?: string };
        extra?: { storageLab?: boolean; anychessVariant?: string };
      };
    };
    const Constants = mod?.default ?? mod;
    const cfg = Constants?.expoConfig;
    if (!cfg) return null;
    return {
      storageLab: cfg.extra?.storageLab === true ? true : undefined,
      anychessVariant:
        typeof cfg.extra?.anychessVariant === 'string' ? cfg.extra.anychessVariant : undefined,
      androidPackage: typeof cfg.android?.package === 'string' ? cfg.android.package : undefined,
    };
  } catch {
    return null;
  }
}

function identitySaysStorageLab(identity: StorageLabExpoIdentity | null): boolean {
  if (!identity) return false;
  // Only the independent lab applicationId may unlock via baked config.
  // Stable/Preview/Dev packages never match — protections stay closed there.
  if (identity.androidPackage !== STORAGE_LAB_PACKAGE) return false;
  // When flags are present they must agree; absent flags still OK (package is unique).
  if (identity.storageLab === false) return false;
  if (
    identity.anychessVariant != null &&
    identity.anychessVariant !== STORAGE_LAB_VARIANT
  ) {
    return false;
  }
  return true;
}

/**
 * Hard gate for the Android Storage Lab. Must stay false for every distributed
 * client (app, preview, dev, standalone). Never infer from __DEV__ alone.
 *
 * Detection order:
 * 1. EXPO_PUBLIC_APP_CLIENT=storagelab (Node harness / correctly inlined builds)
 * 2. Baked expo config (package / storageLab+variant) — required for release APKs
 *    where Metro may omit EXPO_PUBLIC_* inlining.
 */
export function isStorageLabRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  if (readClient(env) === STORAGE_LAB_CLIENT) return true;
  return identitySaysStorageLab(identityReader());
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

/** Build-time / boot consistency for lab sessions. */
export function assertStorageLabBuildIdentity(env: NodeJS.ProcessEnv = process.env): void {
  if (isStorageLabRuntime(env)) {
    const variant = readVariant(env);
    if (variant && variant !== STORAGE_LAB_VARIANT) {
      throw new Error('storage_lab_variant_mismatch');
    }
    return;
  }
  throw new Error('storage_lab_client_required');
}

export function storageLabOfflinePolicy() {
  return {
    supabaseDisabled: true,
    cloudSyncDisabled: true,
    realAccountsForbidden: true,
    networkRequired: false,
  } as const;
}

/** True when product bootstrap (migrations / splash / cloud) must be skipped. */
export function shouldBypassProductBootstrap(env: NodeJS.ProcessEnv = process.env): boolean {
  return isStorageLabRuntime(env);
}
