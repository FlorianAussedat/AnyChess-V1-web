import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_DIR } from './constants.ts';
import type { SqlitePreviewFs, SqlitePreviewFileStat, SqlitePreviewPresence } from './filesystem.ts';
import { assertSqlitePreviewDatabaseName } from './historicalGuard.ts';
import { SqlitePreviewError } from './errors.ts';

type ExpoFs = {
  documentDirectory: string | null;
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number }>;
  readAsStringAsync: (uri: string) => Promise<string>;
  writeAsStringAsync: (uri: string, contents: string) => Promise<void>;
  deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  makeDirectoryAsync: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
};

function joinUri(root: string, name: string): string {
  return `${root.replace(/\/?$/, '/')}${name}`;
}

async function loadFs(): Promise<ExpoFs> {
  return (await import('expo-file-system/legacy')) as unknown as ExpoFs;
}

function statFromInfo(info: { exists: boolean; size?: number }): SqlitePreviewFileStat {
  return {
    present: info.exists,
    bytes: typeof info.size === 'number' ? info.size : null,
    readable: true,
    presence: info.exists ? 'present' : 'absent',
  };
}

const UNKNOWN_STAT: SqlitePreviewFileStat = {
  present: false,
  bytes: null,
  readable: false,
  presence: 'unknown',
};

async function canonicalDatabaseUri(name: string): Promise<string> {
  const sqlite = await import('expo-sqlite');
  const directory =
    typeof sqlite.defaultDatabaseDirectory === 'string' ? sqlite.defaultDatabaseDirectory : null;
  if (!directory) throw new SqlitePreviewError('sqlitepreview_canonical_path_unknown');
  return joinUri(directory, name);
}

/** Marker directory probe. Does not create the directory. */
export async function createNativeSqlitePreviewFs(options?: {
  createDirectory?: boolean;
}): Promise<SqlitePreviewFs> {
  const FileSystem = await loadFs();
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error('sqlitepreview_document_directory_missing');
  const dir = joinUri(root, SQLITE_PREVIEW_DIR);
  if (options?.createDirectory) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
  const uriFor = (name: string) => joinUri(dir, name);
  return {
    async exists(name) {
      return (await FileSystem.getInfoAsync(uriFor(name))).exists;
    },
    async readText(name) {
      const info = await FileSystem.getInfoAsync(uriFor(name));
      if (!info.exists) return null;
      return FileSystem.readAsStringAsync(uriFor(name));
    },
    async writeText(name, contents) {
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      await FileSystem.writeAsStringAsync(uriFor(name), contents);
    },
    async removeSidecar(name) {
      if (name.endsWith('.db') || name.includes(SQLITE_PREVIEW_DB_NAME)) {
        throw new Error('sqlitepreview_refuse_database_delete');
      }
      await FileSystem.deleteAsync(uriFor(name), { idempotent: true });
    },
    async stat(name) {
      try {
        return statFromInfo(await FileSystem.getInfoAsync(uriFor(name)));
      } catch {
        return UNKNOWN_STAT;
      }
    },
  };
}

export async function statNativeSqlitePreviewFile(name: string): Promise<SqlitePreviewFileStat> {
  try {
    const FileSystem = await loadFs();
    const uri = await canonicalDatabaseUri(name);
    const candidates = uri.startsWith('file:') ? [uri] : [uri, uri.startsWith('/') ? `file://${uri}` : uri];
    let sawAbsent = false;
    for (const candidate of candidates) {
      const info = await FileSystem.getInfoAsync(candidate);
      if (info.exists) return statFromInfo(info);
      sawAbsent = true;
    }
    return sawAbsent
      ? { present: false, bytes: null, readable: true, presence: 'absent' }
      : UNKNOWN_STAT;
  } catch {
    return UNKNOWN_STAT;
  }
}

export async function nativeSqlitePreviewDatabasePresence(): Promise<SqlitePreviewPresence> {
  const stat = await statNativeSqlitePreviewFile(SQLITE_PREVIEW_DB_NAME);
  return stat.presence;
}

export async function nativeSqlitePreviewSidecarPresence(
  suffix: '-wal' | '-shm' | '-journal',
): Promise<SqlitePreviewPresence> {
  const stat = await statNativeSqlitePreviewFile(`${SQLITE_PREVIEW_DB_NAME}${suffix}`);
  return stat.presence;
}

/** Delete one incomplete account database family. The guest file is never removed. */
export async function removeIncompleteAccountDatabase(databaseName: string): Promise<void> {
  if (!databaseName.startsWith('sqlitepreview-account-') || !databaseName.endsWith('.db')) {
    throw new Error('sqlitepreview_refuse_guest_delete');
  }
  const FileSystem = await loadFs();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const uri = await canonicalDatabaseUri(`${databaseName}${suffix}`);
    const candidates = uri.startsWith('file:') ? [uri] : [uri, uri.startsWith('/') ? `file://${uri}` : uri];
    for (const candidate of candidates) {
      await FileSystem.deleteAsync(candidate, { idempotent: true });
    }
  }
}

async function openNamedDatabase(databaseName: string) {
  assertSqlitePreviewDatabaseName(databaseName);
  const { ExpoSqlDatabase } = await import('../openingsSqlite/ExpoSqlDatabase.ts');
  const db = await ExpoSqlDatabase.openExplicit(databaseName);
  await db.exec('PRAGMA journal_mode = WAL');
  await db.exec('PRAGMA busy_timeout = 5000');
  return db;
}

/** Business acquisition. Refused while a restore or owner transition holds the previous session. */
export async function openNativeSqlitePreviewNamedDatabase(databaseName: string) {
  const { guestRestoreInProgress } = await import('./guestAccess.ts');
  if (guestRestoreInProgress()) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
  return openNamedDatabase(databaseName);
}

/** Coordinator open for session catalog, owner transition, and adoption. Not a business acquisition. */
export async function openNativeSqlitePreviewCoordinatorDatabase(databaseName: string) {
  return openNamedDatabase(databaseName);
}

export async function openNativeSqlitePreviewDatabase() {
  return openNativeSqlitePreviewNamedDatabase(SQLITE_PREVIEW_DB_NAME);
}

export async function createNativeSpaceId(): Promise<string> {
  const Crypto = await import('expo-crypto');
  const id = Crypto.randomUUID();
  if (!id) throw new SqlitePreviewError('sqlitepreview_uuid_unavailable');
  return `guest-${id}`;
}
