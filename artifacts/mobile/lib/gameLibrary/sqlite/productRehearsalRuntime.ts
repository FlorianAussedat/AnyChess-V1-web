/**
 * Lot 02C pass 6 — detect the isolated product-rehearsal Android variant.
 *
 * Distributed Stable/Preview/Dev never set `extra.productRehearsal`.
 * Public EXPO_PUBLIC_* / deep links cannot flip this on.
 */
import {
  ANDROID_REHEARSAL_APPLICATION_ID,
  isProductRehearsalRuntime,
  __setProductRehearsalRuntimeForTests,
} from './isolatedRuntime.ts';

export {
  ANDROID_REHEARSAL_APPLICATION_ID,
  isProductRehearsalRuntime,
  __setProductRehearsalRuntimeForTests,
};

export type ProductRehearsalExtras = {
  productRehearsal?: boolean;
  openingsDbName?: string;
  scoreDbPrefix?: string;
  rehearsalDataDir?: string;
  rehearsalKvPrefix?: string;
  supabaseDisabled?: boolean;
  cloudSyncDisabled?: boolean;
  anychessVariant?: string;
};

function readExpoExtra(): ProductRehearsalExtras {
  try {
    // Lab vc2: prefer .default, fall back to module namespace under Hermes.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { extra?: ProductRehearsalExtras } };
      expoConfig?: { extra?: ProductRehearsalExtras };
    };
    const Constants = mod?.default ?? mod;
    return Constants?.expoConfig?.extra ?? {};
  } catch {
    return {};
  }
}

export function productRehearsalExtras(): ProductRehearsalExtras {
  return isProductRehearsalRuntime() ? readExpoExtra() : {};
}

export function resolveOpeningsDbName(defaultName: string): string {
  const name = productRehearsalExtras().openingsDbName;
  return typeof name === 'string' && name.endsWith('.db') ? name : defaultName;
}

export function resolveScoreDbFileName(ownerHex: string, defaultName: string): string {
  const prefix = productRehearsalExtras().scoreDbPrefix;
  if (typeof prefix === 'string' && prefix.length > 0) return `${prefix}${ownerHex}.db`;
  return defaultName;
}
