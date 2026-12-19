/**
 * Read-only Android/native file probe.
 * Never opens SQLite through a provider that can recreate or delete a database.
 * getInfoAsync is always called with the Expo arity (uri, options).
 */
import { OPENINGS_DB_NAME } from '../openingsSqlite/schema.ts';
import {
  decodeBase64Bytes,
  parseSqliteHeader,
  type SqliteHeaderFacts,
} from './sqliteHeader.ts';

export const SCORE_DB_NAME = 'anychess-opening-score-41.db';
export const ASYNC_STORAGE_DB_NAMES = ['RKStorage', 'AsyncStorage'] as const;

export type ProbeStatus = 'measured' | 'absent' | 'unavailable' | 'corrupt' | 'api_error';

export type FileMeasure = {
  status: ProbeStatus;
  bytes?: number;
};

export type DatabaseMeasure = {
  name: string;
  directoryKind: 'asyncStorage' | 'expoSqlite';
  file: FileMeasure;
  wal: FileMeasure;
  shm: FileMeasure;
  journal: FileMeasure;
  header: SqliteHeaderFacts;
  opened: false;
};

export type NativeFileApi = {
  documentDirectory?: string | null;
  getInfoAsync?: (
    uri: string,
    options: object,
  ) => Promise<{ exists: boolean; size?: number; isDirectory?: boolean }>;
  readAsStringAsync?: (
    uri: string,
    options: { encoding: 'base64'; position: number; length: number },
  ) => Promise<string>;
  readDirectoryAsync?: (uri: string) => Promise<string[]>;
  getFreeDiskStorageAsync?: () => Promise<number>;
};

export type SqliteDirectorySource = {
  defaultDatabaseDirectory?: string | null;
  openDatabaseAsync?: (...args: unknown[]) => Promise<unknown>;
  deleteDatabaseAsync?: (...args: unknown[]) => Promise<unknown>;
};

export type PhysicalProbeReport = {
  status: 'measured' | 'partial' | 'unavailable';
  freeBytes: number | null;
  freeStatus: ProbeStatus;
  configuredQuotaBytes: number;
  measuredQuotaBytes: number | null;
  quotaKind: 'configured' | 'measured' | 'unknown';
  asyncStorage: DatabaseMeasure[];
  expoSqlite: DatabaseMeasure[];
  probedDirectories: string[];
  sqliteOpenCalls: 0;
  errors: Array<{ source: string; status: ProbeStatus }>;
};

function withSlash(path: string): string {
  return path.endsWith('/') ? path : `${path}/`;
}

function stripFile(path: string): string {
  return path.replace(/^file:\/\//, '');
}

export function androidDatabasesDirectory(documentDirectory: string): string | null {
  const trimmed = documentDirectory.endsWith('/')
    ? documentDirectory.slice(0, -1)
    : documentDirectory;
  const slash = trimmed.lastIndexOf('/');
  if (slash < 0) return null;
  return `${trimmed.slice(0, slash)}/databases/`;
}

export function expoSqliteDirectory(documentDirectory: string): string {
  return `${withSlash(documentDirectory)}SQLite/`;
}

function fileUri(directory: string, name: string): string {
  const dir = withSlash(directory);
  if (dir.startsWith('file:') || dir.startsWith('content:')) return `${dir}${name}`;
  if (dir.startsWith('/')) return `file://${dir}${name}`;
  return `${dir}${name}`;
}

function directoryUri(directory: string): string {
  const dir = withSlash(directory);
  if (dir.startsWith('file:') || dir.startsWith('content:')) return dir;
  if (dir.startsWith('/')) return `file://${dir}`;
  return dir;
}

function isMeasuredExpoDatabase(name: string): boolean {
  return (
    name === OPENINGS_DB_NAME ||
    name === SCORE_DB_NAME ||
    (name.endsWith('.db') &&
      (name.startsWith('anychess_openings') || name.startsWith('anychess-opening-score-')))
  );
}

async function measureFile(api: NativeFileApi, uri: string): Promise<FileMeasure> {
  if (!api.getInfoAsync) return { status: 'unavailable' };
  try {
    const info = await api.getInfoAsync(uri, {});
    if (!info.exists) return { status: 'absent' };
    if (typeof info.size !== 'number' || !Number.isFinite(info.size)) {
      return { status: 'unavailable' };
    }
    return { status: 'measured', bytes: info.size };
  } catch {
    return { status: 'api_error' };
  }
}

async function readHeader(
  api: NativeFileApi,
  uri: string,
  file: FileMeasure,
): Promise<SqliteHeaderFacts> {
  if (file.status !== 'measured' || !api.readAsStringAsync) {
    return { status: 'unavailable', maxPageCount: null };
  }
  try {
    const base64 = await api.readAsStringAsync(uri, {
      encoding: 'base64',
      position: 0,
      length: 100,
    });
    return parseSqliteHeader(decodeBase64Bytes(base64));
  } catch {
    return { status: 'unavailable', maxPageCount: null };
  }
}

async function measureDatabase(
  api: NativeFileApi,
  directory: string,
  name: string,
  directoryKind: DatabaseMeasure['directoryKind'],
): Promise<DatabaseMeasure> {
  const uri = fileUri(directory, name);
  const file = await measureFile(api, uri);
  const wal = await measureFile(api, `${uri}-wal`);
  const shm = await measureFile(api, `${uri}-shm`);
  const journal = await measureFile(api, `${uri}-journal`);
  const header = await readHeader(api, uri, file);
  return { name, directoryKind, file, wal, shm, journal, header, opened: false };
}

export async function probePhysicalStorage(input: {
  files: NativeFileApi;
  sqlite?: SqliteDirectorySource | null;
  configuredQuotaBytes: number;
}): Promise<PhysicalProbeReport> {
  const errors: PhysicalProbeReport['errors'] = [];
  const probedDirectories: string[] = [];
  const asyncStorage: DatabaseMeasure[] = [];
  const expoSqlite: DatabaseMeasure[] = [];

  let freeBytes: number | null = null;
  let freeStatus: ProbeStatus = 'unavailable';
  if (input.files.getFreeDiskStorageAsync) {
    try {
      const free = await input.files.getFreeDiskStorageAsync();
      if (typeof free === 'number' && Number.isFinite(free) && free >= 0) {
        freeBytes = free;
        freeStatus = 'measured';
      } else {
        errors.push({ source: 'freeDisk', status: 'unavailable' });
      }
    } catch {
      freeStatus = 'api_error';
      errors.push({ source: 'freeDisk', status: 'api_error' });
    }
  } else {
    errors.push({ source: 'freeDisk', status: 'unavailable' });
  }

  const documentDirectory = input.files.documentDirectory ?? null;
  if (!documentDirectory || !input.files.getInfoAsync) {
    errors.push({ source: 'nativeFiles', status: 'unavailable' });
    return {
      status: 'unavailable',
      freeBytes,
      freeStatus,
      configuredQuotaBytes: input.configuredQuotaBytes,
      measuredQuotaBytes: null,
      quotaKind: input.configuredQuotaBytes > 0 ? 'configured' : 'unknown',
      asyncStorage,
      expoSqlite,
      probedDirectories,
      sqliteOpenCalls: 0,
      errors,
    };
  }

  const databases = androidDatabasesDirectory(documentDirectory);
  if (databases) {
    probedDirectories.push(stripFile(databases));
    for (const name of ASYNC_STORAGE_DB_NAMES) {
      asyncStorage.push(await measureDatabase(input.files, databases, name, 'asyncStorage'));
    }
  } else {
    errors.push({ source: 'asyncStorageDirectory', status: 'unavailable' });
  }

  const sqliteDirs: string[] = [];
  const pushDir = (dir: string | null | undefined) => {
    if (!dir) return;
    const normalized = withSlash(dir);
    if (!sqliteDirs.includes(normalized)) sqliteDirs.push(normalized);
  };
  pushDir(input.sqlite?.defaultDatabaseDirectory ?? null);
  pushDir(expoSqliteDirectory(documentDirectory));

  for (const dir of sqliteDirs) {
    probedDirectories.push(stripFile(dir));
    const names = new Set<string>([OPENINGS_DB_NAME, SCORE_DB_NAME]);
    if (input.files.readDirectoryAsync) {
      try {
        for (const entry of await input.files.readDirectoryAsync(directoryUri(dir))) {
          if (isMeasuredExpoDatabase(entry)) names.add(entry);
        }
      } catch {
        errors.push({ source: 'expoSqliteDirectory', status: 'api_error' });
      }
    } else {
      errors.push({ source: 'expoSqliteDirectory', status: 'unavailable' });
    }
    for (const name of names) {
      const measured = await measureDatabase(input.files, dir, name, 'expoSqlite');
      const existing = expoSqlite.findIndex((row) => row.name === name);
      if (existing < 0) expoSqlite.push(measured);
      else if (measured.file.status === 'measured') expoSqlite[existing] = measured;
    }
  }

  for (const db of [...asyncStorage, ...expoSqlite]) {
    if (db.file.status === 'api_error') {
      errors.push({ source: db.directoryKind, status: 'api_error' });
    }
    if (db.header.status === 'corrupt') {
      errors.push({ source: db.directoryKind, status: 'corrupt' });
    }
  }

  const measuredAny =
    asyncStorage.some((db) => db.file.status === 'measured') ||
    expoSqlite.some((db) => db.file.status === 'measured') ||
    freeStatus === 'measured';

  return {
    status: measuredAny ? (errors.length ? 'partial' : 'measured') : 'unavailable',
    freeBytes,
    freeStatus,
    configuredQuotaBytes: input.configuredQuotaBytes,
    measuredQuotaBytes: null,
    quotaKind: input.configuredQuotaBytes > 0 ? 'configured' : 'unknown',
    asyncStorage,
    expoSqlite,
    probedDirectories,
    sqliteOpenCalls: 0,
    errors,
  };
}

export async function loadNativePhysicalProbe(
  configuredQuotaBytes: number,
): Promise<PhysicalProbeReport> {
  let files: NativeFileApi = {};
  try {
    const legacy = await import('expo-file-system/legacy');
    files = {
      documentDirectory: legacy.documentDirectory,
      getInfoAsync: (uri, options) => legacy.getInfoAsync(uri, options),
      readAsStringAsync: (uri, options) => legacy.readAsStringAsync(uri, options),
      readDirectoryAsync: legacy.readDirectoryAsync,
      getFreeDiskStorageAsync: legacy.getFreeDiskStorageAsync,
    };
  } catch {
    files = {};
  }
  let sqlite: SqliteDirectorySource | null = null;
  try {
    const mod = await import('expo-sqlite');
    sqlite = {
      defaultDatabaseDirectory:
        (mod as SqliteDirectorySource).defaultDatabaseDirectory ?? null,
    };
  } catch {
    sqlite = null;
  }
  return probePhysicalStorage({ files, sqlite, configuredQuotaBytes });
}
