/**
 * Real free disk on device (native). Distinct from injected disk_full simulation.
 * SQLite/WAL/SHM sizes: probe from expo-sqlite defaultDatabaseDirectory first
 * (the native path Expo uses for deleteDatabaseAsync), then documentDirectory fallbacks.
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
  // If a full file path was passed (…/name.db), use its directory.
  if (/\.db$/i.test(cleaned)) {
    const idx = cleaned.lastIndexOf('/');
    return idx >= 0 ? cleaned.slice(0, idx + 1) : null;
  }
  return cleaned.replace(/\/?$/, '/');
}

async function fileSize(
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>,
  root: string,
  name: string,
): Promise<number | null> {
  try {
    // getInfoAsync accepts file:// or absolute paths depending on platform.
    const candidates = [
      root.startsWith('/') && !root.startsWith('file:') ? `file://${root}${name}` : `${root}${name}`,
      `${root}${name}`,
    ];
    for (const uri of candidates) {
      try {
        const info = await getInfoAsync(uri);
        if (info.exists && typeof info.size === 'number') return info.size;
      } catch {
        /* try next */
      }
    }
  } catch {
    /* absent */
  }
  return null;
}

/**
 * Physical size of the lab SQLite file (+ WAL/SHM/journal siblings).
 * Point samples only — not a memory peak / PSS probe.
 * Prefer the native expo-sqlite directory (same path deleteDatabaseAsync uses).
 */
export async function readLabSqliteFileBytes(
  dbName: string = STORAGE_LAB_DB_NAME,
  opts?: { nativeDatabasePath?: string | null },
): Promise<{
  dbBytes: number | null;
  walBytes: number | null;
  shmBytes: number | null;
  journalBytes: number | null;
  probedRoots: string[];
  nativeDirectory: string | null;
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
        nativeDirectory: null,
        note: 'getInfoAsync unavailable',
      };
    }
    const roots: string[] = [];
    const push = (u: string | null | undefined) => {
      const d = asDir(u);
      if (d && !roots.includes(d)) roots.push(d);
    };
    // Prefer the exact native path from an open handle, then Expo default dir.
    push(opts?.nativeDatabasePath ?? null);
    const defaultDir = (sqlite as { defaultDatabaseDirectory?: string | null })
      .defaultDatabaseDirectory;
    push(defaultDir ?? null);
    push(FileSystem.documentDirectory);
    push(
      FileSystem.documentDirectory
        ? FileSystem.documentDirectory.replace(/\/?$/, '/') + 'SQLite/'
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
      nativeDirectory: defaultDir ? asDir(defaultDir) : null,
      note:
        dbBytes == null
          ? `SQLite file size unavailable (probed ${roots.length} roots; nativeDir=${defaultDir ?? 'n/a'})`
          : `Point sample under ${hitRoot} — SQLite/WAL/SHM/journal (native Expo path preferred)`,
    };
  } catch (e) {
    return {
      dbBytes: null,
      walBytes: null,
      shmBytes: null,
      journalBytes: null,
      probedRoots: [],
      nativeDirectory: null,
      note: e instanceof Error ? e.message : String(e),
    };
  }
}
