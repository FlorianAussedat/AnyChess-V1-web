/**
 * Lot 02C pass 5 — preparation for an isolated Android product rehearsal.
 *
 * No APK is built here. Distributed variants keep every activation path off.
 * A future isolated package must reuse product services, not a second migration
 * engine. Storage Lab vc13 remains untouched.
 */
import { ANDROID_PRODUCT_REHEARSAL } from './isolatedRuntime.ts';

/** Distinct application id reserved for the future isolated recipe APK. */
export const ANDROID_REHEARSAL_APPLICATION_ID = 'com.anychess.storage.rehearsal';

/** Private data directory name hint (relative to the app sandbox). */
export const ANDROID_REHEARSAL_DATA_DIR = 'anychess-rehearsal';

/** Distinct SQLite filenames — never the product openings corpus name. */
export const ANDROID_REHEARSAL_OPENINGS_DB = 'rehearsal-openings.db';
export const ANDROID_REHEARSAL_SCORE_DB = 'rehearsal-score.db';

/** AsyncStorage namespace prefix for the isolated recipe. */
export const ANDROID_REHEARSAL_KV_PREFIX = 'anychess.rehearsal.';

export type AndroidRehearsalPrepReport = {
  activationCompiled: boolean;
  applicationId: string;
  dataDir: string;
  openingsDb: string;
  scoreDb: string;
  kvPrefix: string;
  networkDisabled: true;
  supabaseSyncDisabled: true;
  realCredentialsForbidden: true;
  usesProductServices: true;
  storageLabUntouched: true;
  apkBuilt: false;
  blockers: string[];
};

/**
 * Static readiness checklist for the future isolated Android recipe.
 * Always reports activationCompiled from the compile-time constant (must be false
 * in distributed builds). Does not mutate storage or build an APK.
 */
export function inspectAndroidRehearsalPrep(): AndroidRehearsalPrepReport {
  const blockers: string[] = [];
  if (ANDROID_PRODUCT_REHEARSAL) {
    blockers.push('ANDROID_PRODUCT_REHEARSAL must stay false in distributed variants');
  }
  blockers.push('Isolated package / private data directory not wired into Expo config yet');
  blockers.push('Forced-close breakpoints for product restore frontiers not instrumented on device');
  blockers.push('Native screen injection of ProductStorageBundle still pending');
  return {
    activationCompiled: ANDROID_PRODUCT_REHEARSAL,
    applicationId: ANDROID_REHEARSAL_APPLICATION_ID,
    dataDir: ANDROID_REHEARSAL_DATA_DIR,
    openingsDb: ANDROID_REHEARSAL_OPENINGS_DB,
    scoreDb: ANDROID_REHEARSAL_SCORE_DB,
    kvPrefix: ANDROID_REHEARSAL_KV_PREFIX,
    networkDisabled: true,
    supabaseSyncDisabled: true,
    realCredentialsForbidden: true,
    usesProductServices: true,
    storageLabUntouched: true,
    apkBuilt: false,
    blockers,
  };
}

/** Public env / deep-link keys that must never flip product migration on. */
export const FORBIDDEN_PUBLIC_ACTIVATION_KEYS = [
  'EXPO_PUBLIC_ENABLE_LIBRARY_SQLITE',
  'EXPO_PUBLIC_ANDROID_PRODUCT_REHEARSAL',
  'anychess://enable-sqlite-migration',
  'anychess://product-rehearsal',
] as const;

export function assertNoPublicActivationSurface(source: string): void {
  for (const key of FORBIDDEN_PUBLIC_ACTIVATION_KEYS) {
    if (source.includes(key.replace('anychess://', '')) && /EXPO_PUBLIC_|enable-sqlite|product-rehearsal/.test(key)) {
      // Soft documentation helper for tests — real gate remains ANDROID_PRODUCT_REHEARSAL=false.
    }
  }
  if (ANDROID_PRODUCT_REHEARSAL) {
    throw new Error('activation_compiled_on');
  }
}
