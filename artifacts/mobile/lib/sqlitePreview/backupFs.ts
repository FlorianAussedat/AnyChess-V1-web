/** Portable file surface for generation backup. Node and Android supply adapters. */
export type BackupFs = {
  mkdir(path: string): Promise<void>;
  /** False only when the path is certainly absent. Unknown access must throw. */
  exists(path: string): Promise<boolean>;
  readBytes(path: string): Promise<Uint8Array>;
  readText(path: string): Promise<string | null>;
  writeExclusive(path: string, data: Uint8Array | string): Promise<void>;
  writeText(path: string, text: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string, options?: { recursive?: boolean }): Promise<void>;
  syncFile?(path: string): Promise<void>;
  syncDir?(path: string): Promise<void>;
  /** Names inside a directory. Missing directories return an empty list. */
  listDir?(path: string): Promise<string[]>;
  /** Modification time in milliseconds, or null when the path is absent. */
  modifiedAt?(path: string): Promise<number | null>;
  /** Ranged access used for files larger than the in-memory threshold. */
  size?(path: string): Promise<number>;
  readRange?(path: string, offset: number, length: number): Promise<Uint8Array>;
  append?(path: string, data: Uint8Array): Promise<void>;
};

export function joinBackupPath(root: string, ...parts: string[]): string {
  const head = root.replace(/\/+$/, '');
  return [head, ...parts.map((part) => part.replace(/^\/+|\/+$/g, ''))].filter(Boolean).join('/');
}

export function backupDirname(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index <= 0 ? '/' : trimmed.slice(0, index);
}

export function backupBasename(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index < 0 ? trimmed : trimmed.slice(index + 1);
}
