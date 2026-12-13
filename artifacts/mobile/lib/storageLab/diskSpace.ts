/**
 * Real free disk on device (native). Distinct from injected disk_full simulation.
 * SQLite/WAL/SHM sizes: best-effort probe across known Expo directories.
 */
import { STORAGE_LAB_DB_NAME } from './constants.ts';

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

function asDir(uri: string | null | undefined): string | null {
  if (!uri || typeof uri !== 'string') return null;
  const cleaned = uri.replace(/^file:\/\//, '');
  return cleaned.replace(/\/?$/, '/');
}

async function fileSize(
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>,
  root: string,
  name: string,
): Promise<number | null> {
  try {
    const info = await getInfoAsync(root + name);
    if (info.exists && typeof info.size === 'number') return info.size;
  } catch {
    /* absent */
  }
  return null;
}

/**
 * Best-effort physical size of the lab SQLite file (+ WAL/SHM/journal siblings).
 * Point samples only — not a memory peak / PSS probe.
 * Tries expo-sqlite defaultDatabaseDirectory, then documentDirectory variants.
 */
export async function readLabSqliteFileBytes(dbName: string = STORAGE_LAB_DB_NAME): Promise<{
  dbBytes: number | null;
  walBytes: number | null;
  shmBytes: number | null;
  journalBytes: number | null;
  probedRoots: string[];
  note: string;
}> {
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const sqlite = await import('expo-sqlite');
    if (typeof FileSystem.getInfoAsync !== 'function') {
      return {
        dbBytes: null,
        walBytes: null,
        shmBytes: null,
        journalBytes: null,
        probedRoots: [],
        note: 'getInfoAsync unavailable',
      };
    }
    const roots: string[] = [];
    const push = (u: string | null | undefined) => {
      const d = asDir(u);
      if (d && !roots.includes(d)) roots.push(d);
    };
    push((sqlite as { defaultDatabaseDirectory?: string }).defaultDatabaseDirectory);
    push(FileSystem.documentDirectory);
    push(
      FileSystem.documentDirectory
        ? FileSystem.documentDirectory.replace(/\/?$/, '/') + 'SQLite/'
        : null,
    );
    // Android often stores expo-sqlite under files/SQLite relative to document dir.
    push(
      FileSystem.documentDirectory
        ? FileSystem.documentDirectory.replace(/\/?$/, '/') + '../databases/'
        : null,
    );

    let dbBytes: number | null = null;
    let walBytes: number | null = null;
    let shmBytes: number | null = null;
    let journalBytes: number | null = null;
    let hitRoot: string | null = null;
    for (const root of roots) {
      const db = await fileSize(FileSystem.getInfoAsync, root, dbName);
      if (db != null) {
        hitRoot = root;
        dbBytes = db;
        walBytes = await fileSize(FileSystem.getInfoAsync, root, `${dbName}-wal`);
        shmBytes = await fileSize(FileSystem.getInfoAsync, root, `${dbName}-shm`);
        journalBytes = await fileSize(FileSystem.getInfoAsync, root, `${dbName}-journal`);
        break;
      }
    }
    return {
      dbBytes,
      walBytes,
      shmBytes,
      journalBytes,
      probedRoots: roots,
      note:
        dbBytes == null
          ? `SQLite file size unavailable (probed ${roots.length} roots)`
          : `Point sample under ${hitRoot} — SQLite/WAL/SHM/journal sizes (not a memory peak)`,
    };
  } catch (e) {
    return {
      dbBytes: null,
      walBytes: null,
      shmBytes: null,
      journalBytes: null,
      probedRoots: [],
      note: e instanceof Error ? e.message : String(e),
    };
  }
}
