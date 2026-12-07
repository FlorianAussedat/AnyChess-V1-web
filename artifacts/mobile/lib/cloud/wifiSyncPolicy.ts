/** Transfer transport classification and Wi-Fi-only deferral (Lot 10). */
export type SyncTransport = 'wifi' | 'cellular' | 'offline' | 'unknown';

export function transportFromExpoState(state: {
  type?: string;
  isConnected?: boolean;
}): SyncTransport {
  if (state.isConnected === false || state.type === 'NONE') return 'offline';
  if (state.type === 'WIFI' || state.type === 'ETHERNET') return 'wifi';
  if (state.type === 'CELLULAR' || state.type === 'WIMAX') return 'cellular';
  return 'unknown';
}

/**
 * Automatic sync may defer on cellular when Wi-Fi-only is enabled.
 * Manual sync can pass `allowCellular: true` to proceed explicitly.
 */
export function shouldDeferCloudTransfer(input: {
  wifiOnly: boolean;
  transport: SyncTransport;
  allowCellular?: boolean;
}): boolean {
  if (!input.wifiOnly) return false;
  if (input.allowCellular) return false;
  if (input.transport === 'offline') return false;
  return input.transport === 'cellular';
}
