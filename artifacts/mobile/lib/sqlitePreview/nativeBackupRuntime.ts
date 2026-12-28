/**
 * Android adapters for generation backup.
 * Snapshot uses expo-sqlite backupDatabaseAsync, which calls sqlite3_backup.
 * Publication durability on a Pixel stays unqualified until a later APK.
 */
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_DIR } from './constants.ts';
import { randomBackupHex, sha256Bytes } from './backupDigest.ts';
import { portableSha256 } from './backupStream.ts';
import type { BackupFs } from './backupFs.ts';
import { backupBasename, backupDirname, joinBackupPath } from './backupFs.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';
import { resumeInterruptedPublication } from './generationBackupProtocol.ts';
import { readGuestBackupInventory, validateGuestSnapshot, type GuestBackupInventory } from './guestSnapshotValidate.ts';
import { SqlitePreviewError } from './errors.ts';
import { nativeSqlitePreviewFsInjected } from './nativeExpo.ts';

type ExpoFs = {
  documentDirectory: string | null;
  getInfoAsync: (uri: string) => Promise<{ exists: boolean; size?: number; isDirectory?: boolean; modificationTime?: number }>;
  readDirectoryAsync: (uri: string) => Promise<string[]>;
  readAsStringAsync: (uri: string, options?: { encoding?: 'utf8' | 'base64' }) => Promise<string>;
  writeAsStringAsync: (
    uri: string,
    contents: string,
    options?: { encoding?: 'utf8' | 'base64' },
  ) => Promise<void>;
  deleteAsync: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  makeDirectoryAsync: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
  moveAsync: (options: { from: string; to: string }) => Promise<void>;
};

function fileUri(path: string): string {
  if (path.startsWith('file:')) return path;
  return path.startsWith('/') ? `file://${path}` : path;
}

function stripFileUri(path: string): string {
  return path.startsWith('file://') ? path.slice('file://'.length) : path;
}

function decodeBase64(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

async function loadFs(): Promise<ExpoFs> {
  const { loadNativeSqlitePreviewFs } = await import('./nativeExpo.ts');
  return (await loadNativeSqlitePreviewFs()) as unknown as ExpoFs;
}

async function loadSqlite() {
  const { loadNativeSqlitePreviewSqlite } = await import('./nativeExpo.ts');
  return loadNativeSqlitePreviewSqlite();
}

async function closeOpened(db: { closeAsync(): Promise<void> } | null): Promise<void> {
  if (!db) return;
  await db.closeAsync().catch(() => undefined);
}

export function createNativeBackupFs(fileSystem?: ExpoFs): BackupFs {
  const fsPromise = fileSystem ? Promise.resolve(fileSystem) : loadFs();
  // Simulated file systems keep the whole-file path.
  const ranged: Partial<BackupFs> = fileSystem || nativeSqlitePreviewFsInjected() ? {} : {
    async size(path) {
      const fs = await fsPromise;
      const info = await fs.getInfoAsync(fileUri(path));
      if (!info.exists) throw new Error('sqlitepreview_backup_empty');
      return info.size ?? 0;
    },
    async readRange(path, offset, length) {
      const { File } = await import('expo-file-system');
      const handle = new File(fileUri(path)).open();
      try {
        handle.offset = offset;
        return handle.readBytes(length);
      } finally {
        handle.close();
      }
    },
    async append(path, data) {
      const { File } = await import('expo-file-system');
      const handle = new File(fileUri(path)).open();
      try {
        handle.offset = handle.size ?? 0;
        handle.writeBytes(data);
      } finally {
        handle.close();
      }
    },
  };
  return {
    ...ranged,
    async mkdir(path) {
      const fs = await fsPromise;
      await fs.makeDirectoryAsync(fileUri(path), { intermediates: true });
    },
    async exists(path) {
      const fs = await fsPromise;
      try {
        return (await fs.getInfoAsync(fileUri(path))).exists;
      } catch (error) {
        throw error instanceof Error ? error : new Error('sqlitepreview_backup_fs_unknown');
      }
    },
    async readBytes(path) {
      const fs = await fsPromise;
      const info = await fs.getInfoAsync(fileUri(path));
      if (!info.exists) throw new Error('sqlitepreview_backup_empty');
      const encoded = await fs.readAsStringAsync(fileUri(path), { encoding: 'base64' });
      return decodeBase64(encoded);
    },
    async readText(path) {
      const fs = await fsPromise;
      const info = await fs.getInfoAsync(fileUri(path));
      if (!info.exists) return null;
      return fs.readAsStringAsync(fileUri(path));
    },
    async writeExclusive(path, data) {
      const fs = await fsPromise;
      if ((await fs.getInfoAsync(fileUri(path))).exists) {
        const error = new Error('sqlitepreview_backup_exists') as Error & { code?: string };
        error.code = 'EEXIST';
        throw error;
      }
      await fs.makeDirectoryAsync(fileUri(backupDirname(path)), { intermediates: true });
      if (typeof data === 'string') {
        await fs.writeAsStringAsync(fileUri(path), data);
      } else {
        await fs.writeAsStringAsync(fileUri(path), encodeBase64(data), { encoding: 'base64' });
      }
    },
    async writeText(path, text) {
      const fs = await fsPromise;
      await fs.makeDirectoryAsync(fileUri(backupDirname(path)), { intermediates: true });
      await fs.writeAsStringAsync(fileUri(path), text);
    },
    // Expo legacy Android uses File.renameTo for file:// URIs. Never unlink
    // the destination first or fall back to copying. Expo exposes no fsync.
    async rename(from, to) {
      const fs = await fsPromise;
      await fs.makeDirectoryAsync(fileUri(backupDirname(to)), { intermediates: true });
      await fs.moveAsync({ from: fileUri(from), to: fileUri(to) });
    },
    async remove(path, options) {
      const fs = await fsPromise;
      await fs.deleteAsync(fileUri(path), { idempotent: true });
      if (options?.recursive) return;
    },
    async listDir(path) {
      const fs = await fsPromise;
      const info = await fs.getInfoAsync(fileUri(path));
      if (!info.exists) return [];
      return fs.readDirectoryAsync(fileUri(path));
    },
    async modifiedAt(path) {
      const fs = await fsPromise;
      const info = await fs.getInfoAsync(fileUri(path));
      if (!info.exists || typeof info.modificationTime !== 'number') return null;
      return info.modificationTime * 1000;
    },
  };
}

async function canonicalDatabasePath(name: string): Promise<string> {
  const sqlite = await loadSqlite();
  const directory =
    typeof sqlite.defaultDatabaseDirectory === 'string' ? sqlite.defaultDatabaseDirectory : null;
  if (!directory) throw new SqlitePreviewError('sqlitepreview_canonical_path_unknown');
  return stripFileUri(joinBackupPath(directory, name));
}

async function canonicalGuestDatabasePath(): Promise<string> {
  return canonicalDatabasePath(SQLITE_PREVIEW_DB_NAME);
}

export async function nativeGuestBackupRoot(): Promise<string> {
  const fs = await loadFs();
  if (!fs.documentDirectory) throw new SqlitePreviewError('sqlitepreview_document_directory_missing');
  return stripFileUri(joinBackupPath(fs.documentDirectory, SQLITE_PREVIEW_DIR, 'backups'));
}

export async function nativeOwnerBackupRoot(owner: string): Promise<string> {
  const root = await nativeGuestBackupRoot();
  if (owner === 'guest') return root;
  return joinBackupPath(root, 'accounts', owner);
}

export async function nativeGuestDatabasePath(): Promise<string> {
  return canonicalGuestDatabasePath();
}

export async function nativeOwnerDatabasePath(owner: string): Promise<string> {
  const { databaseNameForOwner } = await import('./ownerFiles.ts');
  return canonicalDatabasePath(databaseNameForOwner(owner));
}

async function openNativeSnapshot(path: string) {
  const sqlite = await loadSqlite();
  const directory = backupDirname(path);
  const name = backupBasename(path);
  const opened = await sqlite.openDatabaseAsync(name, { useNewConnection: true }, directory);
  let connectOwnsClose = false;
  try {
    const { ExpoSqlDatabase } = await import('../openingsSqlite/ExpoSqlDatabase.ts');
    // connect closes the native handle when initialization fails.
    connectOwnsClose = true;
    return await ExpoSqlDatabase.connect(opened as never, opened.databasePath ?? null);
  } catch (error) {
    if (!connectOwnsClose) await closeOpened(opened);
    throw error;
  }
}

export async function readNativeGuestBackupInventory(path: string): Promise<GuestBackupInventory> {
  const db = await openNativeSnapshot(path);
  try {
    return await readGuestBackupInventory(db);
  } finally {
    await db.close();
  }
}

async function validateNativeSnapshot(path: string, spaceId: string, generation: string, expectedOwner: string) {
  const db = await openNativeSnapshot(path);
  try {
    if (!expectedOwner) throw new SqlitePreviewError('sqlitepreview_backup_identity_mismatch');
    return await validateGuestSnapshot(db, spaceId, generation, expectedOwner);
  } finally {
    await db.close();
  }
}

/**
 * The online backup copies free pages too. Reclaim them in the copy, which no
 * other connection uses. A failure leaves the copy as it was.
 */
async function compactCandidate(dest: { execAsync(sql: string): Promise<void>; getFirstAsync<T>(sql: string): Promise<T | null> }) {
  try {
    const free = Number((await dest.getFirstAsync<{ freelist_count: number }>('PRAGMA freelist_count'))?.freelist_count ?? 0);
    const pages = Number((await dest.getFirstAsync<{ page_count: number }>('PRAGMA page_count'))?.page_count ?? 0);
    if (free > 256 && free * 10 > pages) await dest.execAsync('VACUUM');
  } catch {
    // Compaction is optional.
  }
}

async function snapshotLiveGuest(sourceDb: string, candidate: string): Promise<void> {
  const { backupAdmittedOwnerDatabase } = await import('./guestAccess.ts');
  const { admittedGuestSpace } = await import('./guestAccess.ts');
  const owner = admittedGuestSpace()?.owner;
  if (!owner) throw new SqlitePreviewError('sqlitepreview_backup_identity_mismatch');
  const expected = await nativeOwnerDatabasePath(owner);
  if (stripFileUri(sourceDb) !== expected && sourceDb !== expected) {
    throw new SqlitePreviewError('sqlitepreview_backup_source_mismatch');
  }
  const sqlite = await loadSqlite();
  const directory = backupDirname(candidate);
  const name = backupBasename(candidate);
  const fs = await loadFs();
  await fs.makeDirectoryAsync(fileUri(directory), { intermediates: true });
  if ((await fs.getInfoAsync(fileUri(candidate))).exists) {
    throw new SqlitePreviewError('sqlitepreview_backup_candidate_exists');
  }
  const dest = await sqlite.openDatabaseAsync(name, { useNewConnection: true }, directory);
  try {
    await backupAdmittedOwnerDatabase(dest);
    await compactCandidate(dest);
  } finally {
    await dest.closeAsync();
  }
}

export function createNativeGenerationBackupRuntime(): GenerationBackupRuntime {
  return {
    fs: createNativeBackupFs(),
    snapshotSource: snapshotLiveGuest,
    validateSnapshot: validateNativeSnapshot,
    sha256: sha256Bytes,
    hasher: portableSha256,
    randomHex: randomBackupHex,
    async openDatabase(path) {
      const fs = await loadFs();
      if (!(await fs.getInfoAsync(fileUri(path))).exists) throw new SqlitePreviewError('sqlitepreview_backup_empty');
      return openNativeSnapshot(path);
    },
    async logicalDigestVersion(path) {
      const { sqliteCloudLogicalDigestVersion } = await import('./sqliteCloudLogicalDigest.ts');
      const db = await openNativeSnapshot(path);
      try {
        return await sqliteCloudLogicalDigestVersion(db);
      } finally {
        await db.close();
      }
    },
    async logicalDigest(path) {
      const { sqliteCloudLogicalDigest } = await import('./sqliteCloudLogicalDigest.ts');
      const db = await openNativeSnapshot(path);
      try {
        return await sqliteCloudLogicalDigest(db);
      } finally {
        await db.close();
      }
    },
  };
}

async function resumeBackupRoot(
  root: string,
  activeDb: string,
  identity: { owner: string; spaceId: string; generation: string },
): Promise<void> {
  const runtime = createNativeGenerationBackupRuntime();
  if (!(await runtime.fs.exists(root)) && !(await runtime.fs.exists(`${activeDb}.sync-required`))) return;
  const { recoverLocalRestore } = await import('./restoreRecovery.ts');
  await recoverLocalRestore(runtime, root, activeDb, identity);
  if (!(await runtime.fs.exists(root))) return;
  try {
    await resumeInterruptedPublication(runtime, root);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!message.startsWith('sqlitepreview_backup_')) throw error;
  }
}

/** Resume interrupted restore, then publication, before guest admission. */
export async function resumeSqlitePreviewBackupState(identity: {
  owner: string;
  spaceId: string;
  generation: string;
} | null): Promise<void> {
  const root = await nativeGuestBackupRoot();
  const runtime = createNativeGenerationBackupRuntime();
  const required = await runtime.fs.exists(`${await nativeGuestDatabasePath()}.sync-required`);
  if (!required && !(await runtime.fs.exists(root))) return;
  const journal = await runtime.fs.exists(joinBackupPath(root, 'restore.journal.json'));
  if (journal && (!identity || identity.owner !== 'guest' || !identity.spaceId || !identity.generation)) {
    throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
  }
  if (!identity) {
    if (required || (await runtime.fs.exists(joinBackupPath(root, 'sync-reconcile.journal.json')))) {
      throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
    }
    await runtime.fs.remove(joinBackupPath(root, 'publish.lock'));
    try {
      await resumeInterruptedPublication(runtime, root);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (!message.startsWith('sqlitepreview_backup_')) throw error;
    }
    return;
  }
  if (identity.owner !== 'guest') throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
  await resumeBackupRoot(root, await nativeGuestDatabasePath(), identity);
}

/** Resume the active account backup journals after the session owner is known. */
export async function resumeSqlitePreviewOwnerBackupState(identity: {
  owner: string;
  spaceId: string;
  generation: string;
}): Promise<void> {
  if (!identity.owner || identity.owner === 'guest' || !identity.spaceId || !identity.generation) {
    throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
  }
  await resumeBackupRoot(
    await nativeOwnerBackupRoot(identity.owner),
    await nativeOwnerDatabasePath(identity.owner),
    identity,
  );
}
