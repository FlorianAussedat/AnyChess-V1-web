import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { randomBackupHex, sha256Bytes } from './backupDigest.ts';
import type { BackupFs } from './backupFs.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';
import { validateGuestSnapshot } from './guestSnapshotValidate.ts';

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function syncPath(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function createNodeBackupFs(): BackupFs {
  return {
    async mkdir(path) {
      await mkdir(path, { recursive: true });
    },
    exists: pathExists,
    async readBytes(path) {
      return readFile(path);
    },
    async readText(path) {
      try {
        return await readFile(path, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async writeExclusive(path, data) {
      const handle = await open(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
    async writeText(path, text) {
      const handle = await open(path, 'w');
      try {
        await handle.writeFile(text);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
    rename,
    async remove(path, options) {
      await rm(path, { recursive: options?.recursive ?? false, force: true });
    },
    syncFile: syncPath,
    syncDir: syncPath,
    async listDir(path) {
      try {
        return await readdir(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      }
    },
    async size(path) {
      return (await stat(path)).size;
    },
    async readRange(path, offset, length) {
      const handle = await open(path, 'r');
      try {
        const out = new Uint8Array(length);
        const { bytesRead } = await handle.read(out, 0, length, offset);
        return out.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
    async append(path, data) {
      const handle = await open(path, 'a');
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
    },
    async modifiedAt(path) {
      try {
        return (await stat(path)).mtimeMs;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}

/**
 * Node equivalent of SQLite Online Backup.
 * node:sqlite has no sqlite3_backup binding, so the snapshot uses VACUUM INTO
 * after a truncate checkpoint. The published file is a consistent database.
 */
async function snapshotSource(sourceDb: string, candidate: string): Promise<void> {
  if (!(await pathExists(sourceDb))) throw new Error('sqlitepreview_backup_source_missing');
  if (await pathExists(candidate)) throw new Error('sqlitepreview_backup_candidate_exists');
  const source = new DatabaseSync(sourceDb);
  try {
    source.exec('PRAGMA foreign_keys = ON');
    source.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    source.exec(`VACUUM INTO '${candidate.replace(/'/g, "''")}'`);
  } finally {
    source.close();
  }
}

async function validateSnapshot(
  path: string,
  expectedSpaceId: string,
  expectedGeneration: string,
  expectedOwner: string,
) {
  if (!expectedOwner) throw new Error('sqlitepreview_backup_identity_mismatch');
  if (!(await pathExists(path))) throw new Error('sqlitepreview_backup_empty');
  const db = NodeOpeningsSqlDatabase.open(path);
  try {
    return await validateGuestSnapshot(db, expectedSpaceId, expectedGeneration, expectedOwner);
  } finally {
    await db.close();
  }
}

export function createNodeGenerationBackupRuntime(): GenerationBackupRuntime {
  return {
    fs: createNodeBackupFs(),
    snapshotSource,
    validateSnapshot,
    sha256: sha256Bytes,
    hasher: () => {
      const h = createHash('sha256');
      return { update: (b) => void h.update(b), digest: () => h.digest('hex') };
    },
    randomHex: randomBackupHex,
    async openDatabase(path) {
      if (!(await pathExists(path))) throw new Error('sqlitepreview_backup_empty');
      return NodeOpeningsSqlDatabase.open(path);
    },
    async logicalDigestVersion(path) {
      const { sqliteCloudLogicalDigestVersion } = await import('./sqliteCloudLogicalDigest.ts');
      const db = NodeOpeningsSqlDatabase.open(path);
      try {
        return await sqliteCloudLogicalDigestVersion(db);
      } finally {
        await db.close();
      }
    },
    async logicalDigest(path) {
      const { sqliteCloudLogicalDigest } = await import('./sqliteCloudLogicalDigest.ts');
      const db = NodeOpeningsSqlDatabase.open(path);
      try {
        return await sqliteCloudLogicalDigest(db);
      } finally {
        await db.close();
      }
    },
  };
}
