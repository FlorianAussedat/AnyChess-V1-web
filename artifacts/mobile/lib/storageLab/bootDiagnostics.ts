import Constants from 'expo-constants';
import { STORAGE_LAB_PACKAGE } from './constants.ts';

export type StorageLabBootDiagnostics = {
  entry: 'storageLab/entry';
  androidPackage: string | null;
  anychessVariant: string | null;
  storageLabFlag: boolean | null;
  versionCode: number | null;
  gitSha: string | null;
  clientEnv: string;
};

/**
 * Visible boot identity for Pixel recipe. Reads baked app.config via Expo Constants
 * (native module) — not the product AsyncStorage / migration path.
 */
export function readStorageLabBootDiagnostics(): StorageLabBootDiagnostics {
  const cfg = Constants.expoConfig;
  const extra = (cfg?.extra ?? {}) as {
    storageLab?: boolean;
    anychessVariant?: string;
    gitSha?: string;
  };
  return {
    entry: 'storageLab/entry',
    androidPackage: cfg?.android?.package ?? null,
    anychessVariant:
      typeof extra.anychessVariant === 'string' ? extra.anychessVariant : null,
    storageLabFlag: typeof extra.storageLab === 'boolean' ? extra.storageLab : null,
    versionCode: typeof cfg?.android?.versionCode === 'number' ? cfg.android.versionCode : null,
    gitSha: typeof extra.gitSha === 'string' ? extra.gitSha : null,
    clientEnv: String(process.env.EXPO_PUBLIC_APP_CLIENT ?? ''),
  };
}

export function assertLabEntryPackage(): void {
  const pkg = Constants.expoConfig?.android?.package;
  if (pkg !== STORAGE_LAB_PACKAGE) {
    throw new Error(`storage_lab_entry_package_mismatch:${pkg ?? 'null'}`);
  }
}
