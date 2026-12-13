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

/**
 * Best-effort physical size of the lab SQLite file (+ WAL/journal siblings when present).
 * Point samples only — not a memory peak / PSS probe.
 */
export async function readLabSqliteFileBytes(dbName: string): Promise<{
  dbBytes: number | null;
  walBytes: number | null;
  shmBytes: number | null;
  journalBytes: number | null;
  note: string;
}> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const sqlite = await import('expo-sqlite');
    const baseDir =
      (sqlite as { defaultDatabaseDirectory?: string }).defaultDatabaseDirectory ??
      FileSystem.documentDirectory;
    if (!baseDir || typeof FileSystem.getInfoAsync !== 'function') {
      return {
        dbBytes: null,
        walBytes: null,
        shmBytes: null,
        journalBytes: null,
        note: 'SQLite directory / getInfoAsync unavailable',
      };
    }
    const root = baseDir.replace(/\/?$/, '/');
    const sizes: Record<string, number | null> = {
      db: null,
      wal: null,
      shm: null,
      journal: null,
    };
    for (const [key, name] of [
      ['db', dbName],
      ['wal', `${dbName}-wal`],
      ['shm', `${dbName}-shm`],
      ['journal', `${dbName}-journal`],
    ] as const) {
      try {
        const info = (await FileSystem.getInfoAsync(root + name)) as {
          exists: boolean;
          size?: number;
        };
        if (info.exists && typeof info.size === 'number') {
          sizes[key] = info.size;
        }
      } catch {
        // sibling may be absent
      }
    }
    return {
      dbBytes: sizes.db,
      walBytes: sizes.wal,
      shmBytes: sizes.shm,
      journalBytes: sizes.journal,
      note:
        sizes.db == null
          ? 'SQLite file size unavailable (path probe failed)'
          : 'Point sample of SQLite/WAL/SHM/journal file sizes (not a memory peak)',
    };
  } catch (e) {
    return {
      dbBytes: null,
      walBytes: null,
      shmBytes: null,
      journalBytes: null,
      note: e instanceof Error ? e.message : String(e),
    };
  }
}
