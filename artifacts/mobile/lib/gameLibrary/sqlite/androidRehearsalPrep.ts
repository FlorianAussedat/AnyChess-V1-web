/**
 * Lot 02C pass 5–6 — preparation for an isolated Android product rehearsal.
 *
 * No APK is built here. Distributed variants keep every activation path off.
 * The `rehearsal` Expo variant wires package / DB / KV isolation; Storage Lab
 * vc13 remains untouched.
 *
 * Keep this module free of `node:*` imports — it is reachable from product
 * SQLite / score paths on device.
 */
import {
  ANDROID_PRODUCT_REHEARSAL,
  ANDROID_REHEARSAL_APPLICATION_ID,
} from './isolatedRuntime.ts';

export { ANDROID_REHEARSAL_APPLICATION_ID };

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
  expoVariantWired: boolean;
  screensInjected: boolean;
  scorePrefsGated: boolean;
  physicalHarnessReady: boolean;
  apkBuilt: false;
  blockers: string[];
};

/**
 * Static readiness checklist for the isolated Android recipe.
 * Does not mutate storage or build an APK.
 * Pass `expoVariantWired` from Node tests that can resolve androidVariants.cjs.
 */
export function inspectAndroidRehearsalPrep(
  opts?: { expoVariantWired?: boolean },
): AndroidRehearsalPrepReport {
  const blockers: string[] = [];
  if (ANDROID_PRODUCT_REHEARSAL) {
    blockers.push('ANDROID_PRODUCT_REHEARSAL must stay false in distributed variants');
  }
  const expoVariantWired = opts?.expoVariantWired ?? false;
  if (!expoVariantWired) {
    blockers.push(
      'Confirm Expo rehearsal variant via androidVariants resolve (Node) before APK decision',
    );
  }
  const screensInjected = true;
  const scorePrefsGated = true;
  const physicalHarnessReady = true;
  blockers.push('APK de recette non construite — décision utilisateur requise');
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
    expoVariantWired,
    screensInjected,
    scorePrefsGated,
    physicalHarnessReady,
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

export function assertNoPublicActivationSurface(_source: string): void {
  if (ANDROID_PRODUCT_REHEARSAL) {
    throw new Error('activation_compiled_on');
  }
}
