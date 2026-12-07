import {
  shouldDeferCloudTransfer,
  transportFromExpoState,
  type SyncTransport,
} from './wifiSyncPolicy.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { DEVICE_PREFERENCES_KEY } from './syncableKeys.ts';

export type CloudTransferDecision = {
  defer: boolean;
  offline: boolean;
  transport: SyncTransport;
  wifiOnly: boolean;
};

type TransportReader = () => Promise<SyncTransport>;
type WifiOnlyReader = () => Promise<boolean>;

let transportReader: TransportReader | null = null;
let wifiOnlyReader: WifiOnlyReader | null = null;
let loggedMissingNetworkModule = false;

export function setCloudTransferReadersForTests(readers: {
  transport?: TransportReader | null;
  wifiOnly?: WifiOnlyReader | null;
}): void {
  if ('transport' in readers) transportReader = readers.transport ?? null;
  if ('wifiOnly' in readers) wifiOnlyReader = readers.wifiOnly ?? null;
}

/** Reads Expo Network when that native module is in the installed client. */
export async function readSyncTransport(): Promise<SyncTransport> {
  if (transportReader) return transportReader();
  try {
    const core = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => object | null;
    };
    const native = core.requireOptionalNativeModule?.('ExpoNetwork');
    if (!native) {
      if (!loggedMissingNetworkModule) {
        loggedMissingNetworkModule = true;
        console.warn(
          '[AnyChess] ExpoNetwork unavailable; transfers use their existing network error handling.',
        );
      }
      return 'unknown';
    }
    const Network = require('expo-network') as {
      getNetworkStateAsync: () => Promise<{ type?: string; isConnected?: boolean }>;
    };
    const state = await Network.getNetworkStateAsync();
    return transportFromExpoState(state);
  } catch {
    console.warn('[AnyChess] network type unavailable; transfer errors remain authoritative.');
    return 'unknown';
  }
}

/**
 * Device-local Wi-Fi-only preference.
 * Prefer DEVICE_PREFERENCES_KEY, then mirror in user preferences.
 */
export async function readWifiOnlyPreference(): Promise<boolean> {
  if (wifiOnlyReader) return wifiOnlyReader();
  try {
    const deviceRaw = await defaultKeyValueStorage.getItem(DEVICE_PREFERENCES_KEY);
    if (deviceRaw) {
      const parsed = JSON.parse(deviceRaw) as { syncOnWifiOnly?: unknown };
      if (typeof parsed.syncOnWifiOnly === 'boolean') return parsed.syncOnWifiOnly;
    }
    const prefsRaw = await defaultKeyValueStorage.getItem(StorageKeys.userPreferences.key);
    if (prefsRaw) {
      const parsed = JSON.parse(prefsRaw) as { syncOnWifiOnly?: unknown };
      if (typeof parsed.syncOnWifiOnly === 'boolean') return parsed.syncOnWifiOnly;
    }
  } catch {
    /* default false */
  }
  return false;
}

export async function decideCloudTransfer(allowCellular = false): Promise<CloudTransferDecision> {
  const transport = await readSyncTransport();
  const wifiOnly = await readWifiOnlyPreference();
  const offline = transport === 'offline';
  const defer =
    !offline &&
    shouldDeferCloudTransfer({
      wifiOnly,
      transport,
      allowCellular,
    });
  return {
    wifiOnly,
    transport,
    offline,
    defer,
  };
}

export function subscribeSyncTransport(onChange: (transport: SyncTransport) => void): () => void {
  let removed = false;
  let subscription: { remove: () => void } | null = null;
  void (async () => {
    try {
      const core = require('expo-modules-core') as {
        requireOptionalNativeModule?: (name: string) => object | null;
      };
      if (!core.requireOptionalNativeModule?.('ExpoNetwork')) return;
      const Network = require('expo-network') as {
        addNetworkStateListener: (
          listener: (state: { type?: string; isConnected?: boolean }) => void,
        ) => { remove: () => void };
      };
      if (removed) return;
      subscription = Network.addNetworkStateListener((state) => {
        onChange(transportFromExpoState(state));
      });
    } catch {
      console.warn('[AnyChess] network watch unavailable.');
    }
  })();
  return () => {
    removed = true;
    try {
      subscription?.remove();
    } catch {
      /* listener already gone */
    }
  };
}
