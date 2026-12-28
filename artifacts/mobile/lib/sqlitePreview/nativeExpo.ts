/**
 * Expo SQLite and file-system access for the Android adapters.
 * Tests may inject simulated interfaces. Production loads the native modules.
 */

export type NativeExpoFs = {
  documentDirectory: string | null;
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number; isDirectory?: boolean; modificationTime?: number }>;
  readDirectoryAsync?: (uri: string) => Promise<string[]>;
  readAsStringAsync: (uri: string, options?: { encoding?: 'utf8' | 'base64' }) => Promise<string>;
  writeAsStringAsync: (
    uri: string,
    contents: string,
    options?: { encoding?: 'utf8' | 'base64' },
  ) => Promise<void>;
  deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  makeDirectoryAsync: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
  moveAsync?: (options: { from: string; to: string }) => Promise<void>;
};

export type NativeExpoSqliteDb = {
  databasePath?: string;
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params?: unknown): Promise<unknown>;
  getFirstAsync<T>(source: string, params?: unknown): Promise<T | null>;
  getAllAsync<T>(source: string, params?: unknown): Promise<T[]>;
  closeAsync(): Promise<void>;
};

export type NativeExpoSqlite = {
  defaultDatabaseDirectory?: string;
  openDatabaseAsync: (
    name: string,
    options?: { useNewConnection?: boolean },
    directory?: string,
  ) => Promise<NativeExpoSqliteDb>;
  backupDatabaseAsync?: (options: unknown) => Promise<void>;
};

let injectedFs: NativeExpoFs | null = null;
let injectedSqlite: NativeExpoSqlite | null = null;

export function setNativeSqlitePreviewExpoForTests(next: {
  fs?: NativeExpoFs | null;
  sqlite?: NativeExpoSqlite | null;
} | null): void {
  injectedFs = next?.fs ?? null;
  injectedSqlite = next?.sqlite ?? null;
}

export function nativeSqlitePreviewFsInjected(): boolean {
  return injectedFs !== null;
}

export async function loadNativeSqlitePreviewFs(): Promise<NativeExpoFs> {
  if (injectedFs) return injectedFs;
  return (await import('expo-file-system/legacy')) as unknown as NativeExpoFs;
}

export async function loadNativeSqlitePreviewSqlite(): Promise<NativeExpoSqlite> {
  if (injectedSqlite) return injectedSqlite;
  return (await import('expo-sqlite')) as unknown as NativeExpoSqlite;
}

/** Android file APIs require a file URI. Bare absolute paths are normalized first. */
export function normalizeAndroidFileUri(uri: string): string {
  const value = uri.trim();
  if (value.startsWith('file://')) return value;
  if (value.startsWith('file:/')) return `file://${value.slice('file:'.length)}`;
  if (value.startsWith('/')) return `file://${value}`;
  return value;
}
