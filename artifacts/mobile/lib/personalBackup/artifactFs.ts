/**
 * App-local filesystem used by personal backup artifacts.
 * Independent of AsyncStorage: recovery must work when key-value writes fail.
 */
import {
  fileTransferRuntime,
  type FileTransferRuntime,
} from '../files/chessFileTransfer.ts';

export type BackupArtifactFs = {
  base: string;
  read(uri: string): Promise<string>;
  write(uri: string, text: string): Promise<void>;
  list?(uri: string): Promise<string[]>;
  info?(uri: string): Promise<{ exists: boolean; size?: number }>;
  mkdir?(uri: string): Promise<void>;
  move?(from: string, to: string): Promise<void>;
};

let injected: BackupArtifactFs | null | undefined;

export function setBackupArtifactFsForTests(
  fs: BackupArtifactFs | null | undefined,
): void {
  injected = fs;
}

export function createMemoryBackupFs(
  disk: Map<string, string> = new Map(),
  base = 'file:///docs/',
): BackupArtifactFs & { disk: Map<string, string>; writes: number } {
  const state = {
    disk,
    writes: 0,
    base,
    async read(uri: string) {
      if (!disk.has(uri)) throw new Error('enoent');
      return disk.get(uri) as string;
    },
    async write(uri: string, text: string) {
      state.writes += 1;
      disk.set(uri, text);
    },
    async list(uri: string) {
      const prefix = uri.endsWith('/') ? uri : `${uri}/`;
      const names = new Set<string>();
      for (const key of disk.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const name = rest.split('/')[0];
        if (name) names.add(name);
      }
      return [...names];
    },
    async info(uri: string) {
      const value = disk.get(uri);
      return value == null
        ? { exists: false }
        : { exists: true, size: Buffer.byteLength(value, 'utf8') };
    },
    async mkdir() {
      /* memory store has no directories */
    },
    async move(from: string, to: string) {
      const value = disk.get(from);
      if (value == null) throw new Error('enoent');
      disk.set(to, value);
      disk.delete(from);
    },
  };
  return state;
}

type NativeFs = {
  documentDirectory?: string | null;
  cacheDirectory?: string | null;
  readAsStringAsync?: (
    uri: string,
    options: { encoding: string },
  ) => Promise<string>;
  writeAsStringAsync?: (
    uri: string,
    text: string,
    options: { encoding: string },
  ) => Promise<void>;
  readDirectoryAsync?: (uri: string) => Promise<string[]>;
  getInfoAsync?: (uri: string) => Promise<{ exists: boolean; size?: number }>;
  makeDirectoryAsync?: (
    uri: string,
    options?: { intermediates?: boolean },
  ) => Promise<void>;
  moveAsync?: (options: { from: string; to: string }) => Promise<void>;
};

export function resolveBackupArtifactFs(): BackupArtifactFs | null {
  if (injected !== undefined) return injected;
  let runtime: FileTransferRuntime | null = null;
  try {
    runtime = fileTransferRuntime();
  } catch {
    runtime = null;
  }
  const native = (runtime?.files ?? null) as
    | (NonNullable<FileTransferRuntime['files']> & NativeFs)
    | null;
  let readAsStringAsync = native?.readAsStringAsync;
  let writeAsStringAsync = native?.writeAsStringAsync;
  let readDirectoryAsync = native?.readDirectoryAsync;
  let getInfoAsync = native?.getInfoAsync;
  let makeDirectoryAsync = native?.makeDirectoryAsync;
  let moveAsync = native?.moveAsync;
  let base = native?.documentDirectory ?? native?.cacheDirectory ?? null;
  try {
    const expoFs = require('expo-file-system') as NativeFs;
    base = base ?? expoFs.documentDirectory ?? expoFs.cacheDirectory ?? null;
    readAsStringAsync = readAsStringAsync ?? expoFs.readAsStringAsync;
    writeAsStringAsync = writeAsStringAsync ?? expoFs.writeAsStringAsync;
    readDirectoryAsync = readDirectoryAsync ?? expoFs.readDirectoryAsync;
    getInfoAsync = getInfoAsync ?? expoFs.getInfoAsync;
    makeDirectoryAsync = makeDirectoryAsync ?? expoFs.makeDirectoryAsync;
    moveAsync = moveAsync ?? expoFs.moveAsync;
  } catch {
    /* optional native fs */
  }
  if (!base || !readAsStringAsync || !writeAsStringAsync) return null;
  return {
    base,
    read: (uri) => readAsStringAsync!(uri, { encoding: 'utf8' }),
    write: (uri, text) => writeAsStringAsync!(uri, text, { encoding: 'utf8' }),
    list: readDirectoryAsync ? (uri) => readDirectoryAsync!(uri) : undefined,
    info: getInfoAsync ? (uri) => getInfoAsync!(uri) : undefined,
    mkdir: makeDirectoryAsync
      ? (uri) => makeDirectoryAsync!(uri, { intermediates: true })
      : undefined,
    move: moveAsync ? (from, to) => moveAsync!({ from, to }) : undefined,
  };
}
