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

/**
 * True only on the dedicated rehearsal package (`extra.productRehearsal`) or
 * under an explicit Node test override. Public EXPO_PUBLIC_* cannot flip this.
 */
export function isProductRehearsalRuntime(): boolean {
  if (productRehearsalOverride != null) return productRehearsalOverride;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants').default as {
      expoConfig?: {
        extra?: { productRehearsal?: boolean };
        android?: { package?: string };
      };
    };
    const extra = Constants.expoConfig?.extra;
    if (extra?.productRehearsal !== true) return false;
    const pkg = Constants.expoConfig?.android?.package ?? null;
    if (pkg && pkg !== ANDROID_REHEARSAL_APPLICATION_ID) return false;
    return true;
  } catch {
    return false;
  }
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
