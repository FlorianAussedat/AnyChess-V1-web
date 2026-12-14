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

export type FileSizeProbe = {
  /** Byte size when the file exists and size is readable. */
  bytes: number | null;
  /**
   * `present` — file exists with a size.
   * `absent` — probed roots and the sibling was not found (expected for missing WAL/SHM).
   * `unavailable` — filesystem probe failed (cannot distinguish present/absent).
   */
  status: 'present' | 'absent' | 'unavailable';
};

async function fileSizeProbe(
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>,
  root: string,
  name: string,
): Promise<FileSizeProbe> {
  let sawProbe = false;
  try {
    const candidates = [
      root.startsWith('/') && !root.startsWith('file:') ? `file://${root}${name}` : `${root}${name}`,
      `${root}${name}`,
    ];
    for (const uri of candidates) {
      try {
        const info = await getInfoAsync(uri);
        sawProbe = true;
        if (info.exists && typeof info.size === 'number') {
          return { bytes: info.size, status: 'present' };
        }
        if (info.exists && typeof info.size !== 'number') {
          return { bytes: null, status: 'unavailable' };
        }
      } catch {
        /* try next */
      }
    }
  } catch {
    return { bytes: null, status: 'unavailable' };
  }
  return { bytes: null, status: sawProbe ? 'absent' : 'unavailable' };
}

/** @deprecated Prefer fileSizeProbe — kept for callers that only need bytes. */
async function fileSize(
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>,
  root: string,
  name: string,
): Promise<number | null> {
  return (await fileSizeProbe(getInfoAsync, root, name)).bytes;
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
  dbStatus: FileSizeProbe['status'];
  walStatus: FileSizeProbe['status'];
  shmStatus: FileSizeProbe['status'];
  journalStatus: FileSizeProbe['status'];
  probedRoots: string[];
  nativeDirectory: string | null;
  note: string;
}> {
  const unavailable = (note: string) => ({
    dbBytes: null as number | null,
    walBytes: null as number | null,
    shmBytes: null as number | null,
    journalBytes: null as number | null,
    dbStatus: 'unavailable' as const,
    walStatus: 'unavailable' as const,
    shmStatus: 'unavailable' as const,
    journalStatus: 'unavailable' as const,
    probedRoots: [] as string[],
    nativeDirectory: null as string | null,
    note,
  });
  try {
    const FileSystem = await import('expo-file-system/legacy');
    const sqlite = await import('expo-sqlite');
    if (typeof FileSystem.getInfoAsync !== 'function') {
      return unavailable('getInfoAsync unavailable');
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

    let dbProbe: FileSizeProbe = { bytes: null, status: 'unavailable' };
    let walProbe: FileSizeProbe = { bytes: null, status: 'unavailable' };
    let shmProbe: FileSizeProbe = { bytes: null, status: 'unavailable' };
    let journalProbe: FileSizeProbe = { bytes: null, status: 'unavailable' };
    let hitRoot: string | null = null;
    for (const root of roots) {
      const db = await fileSizeProbe(FileSystem.getInfoAsync, root, dbName);
      if (db.status === 'present') {
        hitRoot = root;
        dbProbe = db;
        walProbe = await fileSizeProbe(FileSystem.getInfoAsync, root, `${dbName}-wal`);
        shmProbe = await fileSizeProbe(FileSystem.getInfoAsync, root, `${dbName}-shm`);
        journalProbe = await fileSizeProbe(FileSystem.getInfoAsync, root, `${dbName}-journal`);
        break;
      }
      if (db.status === 'absent' && dbProbe.status === 'unavailable') {
        dbProbe = db;
      }
    }
    return {
      dbBytes: dbProbe.bytes,
      walBytes: walProbe.bytes,
      shmBytes: shmProbe.bytes,
      journalBytes: journalProbe.bytes,
      dbStatus: dbProbe.status,
      walStatus: walProbe.status,
      shmStatus: shmProbe.status,
      journalStatus: journalProbe.status,
      probedRoots: roots,
      nativeDirectory: defaultDir ? asDir(defaultDir) : null,
      note:
        dbProbe.status !== 'present'
          ? `SQLite file ${dbProbe.status} (probed ${roots.length} roots; nativeDir=${defaultDir ?? 'n/a'})`
          : `Point sample under ${hitRoot} — db=${dbProbe.bytes} wal=${walProbe.status}:${walProbe.bytes ?? '—'} shm=${shmProbe.status}:${shmProbe.bytes ?? '—'} journal=${journalProbe.status}:${journalProbe.bytes ?? '—'}`,
    };
  } catch (e) {
    return unavailable(e instanceof Error ? e.message : String(e));
  }
}
