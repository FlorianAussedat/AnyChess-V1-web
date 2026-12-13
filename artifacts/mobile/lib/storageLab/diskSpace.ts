/**
 * Real free disk on device (native). Distinct from injected disk_full simulation.
 */
export async function readNativeFreeDiskBytes(): Promise<{
  freeBytes: number | null;
  availability: 'native' | 'unavailable';
  note: string;
}> {
  try {
    // SDK 54: free-disk lives on the legacy module; the root export throws on use.
    const FileSystem = await import('expo-file-system/legacy');
    const free =
      typeof FileSystem.getFreeDiskStorageAsync === 'function'
        ? await FileSystem.getFreeDiskStorageAsync()
        : null;
    if (typeof free !== 'number' || !Number.isFinite(free) || free < 0) {
      return {
        freeBytes: null,
        availability: 'unavailable',
        note: 'getFreeDiskStorageAsync returned no usable value',
      };
    }
    return {
      freeBytes: free,
      availability: 'native',
      note: 'Native free disk (independent of freeBytes injection used for disk_full simulation)',
    };
  } catch (e) {
    return {
      freeBytes: null,
      availability: 'unavailable',
      note: e instanceof Error ? e.message : String(e),
    };
  }
}
