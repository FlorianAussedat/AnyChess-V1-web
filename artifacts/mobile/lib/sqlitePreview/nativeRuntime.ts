import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_DIR } from './constants.ts';
import type { SqlitePreviewFs, SqlitePreviewFileStat } from './filesystem.ts';
import { assertSqlitePreviewDatabaseName } from './historicalGuard.ts';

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

export async function createNativeSqlitePreviewFs(): Promise<SqlitePreviewFs> {
  const FileSystem = await loadFs();
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error('sqlitepreview_document_directory_missing');
  const dir = joinUri(root, SQLITE_PREVIEW_DIR);
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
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
      await FileSystem.writeAsStringAsync(uriFor(name), contents);
    },
    async removeSidecar(name) {
      if (name.endsWith('.db') || name.includes(SQLITE_PREVIEW_DB_NAME)) {
        throw new Error('sqlitepreview_refuse_database_delete');
      }
      await FileSystem.deleteAsync(uriFor(name), { idempotent: true });
    },
    async stat(name) {
      const info = await FileSystem.getInfoAsync(uriFor(name));
      return {
        present: info.exists,
        bytes: typeof info.size === 'number' ? info.size : null,
        readable: true,
      };
    },
  };
}

export async function nativeSqlitePreviewDatabasePresent(): Promise<boolean> {
  const stat = await statNativeSqlitePreviewFile(SQLITE_PREVIEW_DB_NAME);
  return stat.present;
}

export async function statNativeSqlitePreviewFile(name: string): Promise<SqlitePreviewFileStat> {
  try {
    const FileSystem = await loadFs();
    const sqlite = await import('expo-sqlite');
    const directory =
      typeof sqlite.defaultDatabaseDirectory === 'string' ? sqlite.defaultDatabaseDirectory : null;
    const candidates: string[] = [];
    if (directory) candidates.push(joinUri(directory, name));
    if (FileSystem.documentDirectory) {
      candidates.push(joinUri(FileSystem.documentDirectory, name));
      candidates.push(joinUri(joinUri(FileSystem.documentDirectory, 'SQLite'), name));
    }
    for (const candidate of candidates) {
      const uris = candidate.startsWith('file:')
        ? [candidate]
        : [candidate, candidate.startsWith('/') ? `file://${candidate}` : candidate];
      for (const uri of uris) {
        const info = await FileSystem.getInfoAsync(uri);
        if (info.exists) {
          return {
            present: true,
            bytes: typeof info.size === 'number' ? info.size : null,
            readable: true,
          };
        }
      }
    }
    return { present: false, bytes: null, readable: true };
  } catch {
    return { present: false, bytes: null, readable: false };
  }
}

export async function openNativeSqlitePreviewDatabase() {
  assertSqlitePreviewDatabaseName(SQLITE_PREVIEW_DB_NAME);
  const { ExpoOpeningsSqlDatabase } = await import('../openingsSqlite/ExpoOpeningsSqlDatabase.ts');
  return ExpoOpeningsSqlDatabase.open(SQLITE_PREVIEW_DB_NAME);
}
