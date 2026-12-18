import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageLabKeyValue } from '../../storageLab/labKv.ts';
import { isStorageLabRuntime } from '../../storageLab/environment.ts';
import { requireProof as check } from './historicalLibrary.ts';

// Deliberately not a public environment variable, deep link or user preference.
// Enabling migration on distributed Stable/Preview/Dev requires a separate reviewed change.
export const ANDROID_PRODUCT_REHEARSAL: boolean = false;

/** Isolated product-recipe package — never Stable / Preview / Dev / Storage Lab. */
export const ANDROID_REHEARSAL_APPLICATION_ID = 'com.anychess.storage.rehearsal';

export type RehearsalKind = 'node' | 'android_storage_lab' | 'android_product_rehearsal';

let productRehearsalOverride: boolean | null = null;

/** Test-only: force product-rehearsal detection without Expo Constants. */
export function __setProductRehearsalRuntimeForTests(value: boolean | null): void {
  productRehearsalOverride = value;
}

type RehearsalIdentity = {
  productRehearsal?: boolean;
  anychessVariant?: string;
  androidPackage?: string;
};

/**
 * Baked Expo identity (assets/app.config). Mirrors Storage Lab vc2: Hermes may
 * omit EXPO_PUBLIC_* inlining, and `require('expo-constants').default` can be
 * undefined — fall back to the module namespace.
 */
function readRehearsalIdentity(): RehearsalIdentity | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: {
        expoConfig?: {
          android?: { package?: string };
          extra?: { productRehearsal?: boolean; anychessVariant?: string };
        };
      };
      expoConfig?: {
        android?: { package?: string };
        extra?: { productRehearsal?: boolean; anychessVariant?: string };
      };
    };
    const Constants = mod?.default ?? mod;
    const cfg = Constants?.expoConfig;
    if (!cfg) return null;
    return {
      productRehearsal: cfg.extra?.productRehearsal === true ? true : undefined,
      anychessVariant:
        typeof cfg.extra?.anychessVariant === 'string' ? cfg.extra.anychessVariant : undefined,
      androidPackage: typeof cfg.android?.package === 'string' ? cfg.android.package : undefined,
    };
  } catch {
    return null;
  }
}

function envSaysRehearsal(): boolean {
  const client = String(process.env.EXPO_PUBLIC_APP_CLIENT ?? '')
    .trim()
    .toLowerCase();
  if (client === 'rehearsal') return true;
  // Explicit Preview / Stable / Dev / Lab clients must not inherit a leftover
  // ANYCHESS_VARIANT=rehearsal (CI emulator workflow, mixed shells).
  if (
    client === 'preview' ||
    client === 'app' ||
    client === 'dev' ||
    client === 'stable' ||
    client === 'standalone' ||
    client === 'storagelab'
  ) {
    return false;
  }
  const variant = String(
    process.env.EXPO_PUBLIC_ANYCHESS_VARIANT ?? process.env.ANYCHESS_VARIANT ?? '',
  )
    .trim()
    .toLowerCase();
  return variant === 'rehearsal';
}

function identitySaysRehearsal(identity: RehearsalIdentity | null): boolean {
  if (!identity) return false;
  // Unique applicationId unlocks the recipe package (Lab vc2 package pin).
  if (identity.androidPackage === ANDROID_REHEARSAL_APPLICATION_ID) {
    if (identity.productRehearsal === false) return false;
    if (identity.anychessVariant != null && identity.anychessVariant !== 'rehearsal') {
      return false;
    }
    return true;
  }
  // Flag alone only when package is absent (Node / partial mocks) or already matches.
  if (identity.productRehearsal === true) {
    if (!identity.androidPackage || identity.androidPackage === ANDROID_REHEARSAL_APPLICATION_ID) {
      return true;
    }
  }
  return false;
}

/**
 * True only on the dedicated rehearsal package.
 *
 * Detection order (Storage Lab vc2 lessons, product screens kept):
 * 1. Test override
 * 2. EXPO_PUBLIC_APP_CLIENT / EXPO_PUBLIC_ANYCHESS_VARIANT = rehearsal (release inline)
 * 3. Baked expo config package / productRehearsal flag
 *
 * Public deep links cannot flip Stable/Preview/Dev — those builds never set
 * APP_CLIENT=rehearsal nor the rehearsal applicationId.
 */
export function isProductRehearsalRuntime(): boolean {
  if (productRehearsalOverride != null) return productRehearsalOverride;
  if (envSaysRehearsal()) return true;
  return identitySaysRehearsal(readRehearsalIdentity());
}

export function rehearsalKind(kv: KeyValueStorage): RehearsalKind {
  if (
    typeof process !== 'undefined' &&
    process.release?.name === 'node' &&
    kv instanceof MemoryKeyValueStorage
  )
    return 'node';
  if (isProductRehearsalRuntime()) return 'android_product_rehearsal';
  check(
    ANDROID_PRODUCT_REHEARSAL && isStorageLabRuntime() && kv instanceof StorageLabKeyValue,
    'synthetic_only',
  );
  return 'android_storage_lab';
}
