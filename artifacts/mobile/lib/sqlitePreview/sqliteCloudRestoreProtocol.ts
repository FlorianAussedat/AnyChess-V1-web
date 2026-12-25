/**
 * Replace the active owner database with a verified cloud snapshot.
 * The previous file stays recoverable until the restored file matches its digest.
 * A different space id is accepted only when the owner and generation match.
 */
import type { BackupFs } from './backupFs.ts';
import { backupDirname, joinBackupPath } from './backupFs.ts';
import type { GenerationBackupRuntime } from './generationBackupProtocol.ts';

const SIDECARS = ['', '-wal', '-shm', '-journal'] as const;

export type CloudRestoreJournal = {
  phase: 'candidate' | 'active-moved' | 'swapped';
  activeDb: string;
  candidateDb: string;
  rollbackDb: string;
  hadActive: boolean;
  currentOwner: string;
  currentSpaceId: string;
  currentGeneration: string;
  backupOwner: string;
  backupSpaceId: string;
  backupGeneration: string;
  sha256: string;
};

export type CloudRestoreFaults = {
  afterCandidate?: () => Promise<void> | void;
  afterActiveMoved?: () => Promise<void> | void;
  afterSwap?: () => Promise<void> | void;
};

function journalPath(root: string): string {
  return joinBackupPath(root, 'cloud-restore.journal.json');
}

async function familyPresent(fs: BackupFs, path: string): Promise<boolean> {
  for (const suffix of SIDECARS) {
    if (await fs.exists(`${path}${suffix}`)) return true;
  }
  return false;
}

async function moveFamily(fs: BackupFs, from: string, to: string): Promise<void> {
  for (const suffix of SIDECARS) {
    const source = `${from}${suffix}`;
    if (!(await fs.exists(source))) continue;
    if (await fs.exists(`${to}${suffix}`)) throw new Error('sqlite_cloud_restore_target_exists');
    await fs.rename(source, `${to}${suffix}`);
  }
}

async function removeFamily(fs: BackupFs, path: string): Promise<void> {
  for (const suffix of SIDECARS) {
    await fs.remove(`${path}${suffix}`);
  }
}

async function readJournal(fs: BackupFs, root: string): Promise<CloudRestoreJournal | null> {
  const raw = await fs.readText(journalPath(root));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CloudRestoreJournal;
  } catch {
    throw new Error('sqlite_cloud_restore_journal_unreadable');
  }
}

async function writeJournal(fs: BackupFs, root: string, journal: CloudRestoreJournal): Promise<void> {
  await fs.mkdir(root);
  await fs.writeText(journalPath(root), JSON.stringify(journal));
  await fs.syncFile?.(journalPath(root));
}

async function clearJournal(fs: BackupFs, root: string): Promise<void> {
  await fs.remove(journalPath(root));
}

async function digestOf(runtime: GenerationBackupRuntime, path: string): Promise<string> {
  return runtime.sha256(await runtime.fs.readBytes(path));
}

async function rotatePreviousCloudRollback(
  runtime: GenerationBackupRuntime,
  activeDb: string,
  current: { owner: string; spaceId: string; generation: string },
): Promise<void> {
  const fs = runtime.fs;
  const rollbackDb = `${activeDb}.cloud-pre-restore`;
  if (!(await familyPresent(fs, rollbackDb))) return;
  if (!(await fs.exists(activeDb))) throw new Error('sqlite_cloud_restore_rollback_failed');
  await runtime.validateSnapshot(activeDb, current.spaceId, current.generation, current.owner);
  const retained = `${rollbackDb}.retained`;
  if (await familyPresent(fs, retained)) await removeFamily(fs, retained);
  await moveFamily(fs, rollbackDb, retained);
}

async function rollback(runtime: GenerationBackupRuntime, journal: CloudRestoreJournal): Promise<void> {
  const fs = runtime.fs;
  if (journal.hadActive) {
    if (await familyPresent(fs, journal.rollbackDb)) {
      if (await fs.exists(journal.activeDb)) await removeFamily(fs, journal.activeDb);
      await moveFamily(fs, journal.rollbackDb, journal.activeDb);
    }
    await runtime.validateSnapshot(
      journal.activeDb,
      journal.currentSpaceId,
      journal.currentGeneration,
      journal.currentOwner,
    );
  } else if (await fs.exists(journal.activeDb)) {
    await removeFamily(fs, journal.activeDb);
  }
  if (await fs.exists(journal.candidateDb)) await removeFamily(fs, journal.candidateDb);
}

export async function restoreVerifiedCloudSnapshot(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    activeDb: string;
    bytes: Uint8Array;
    sha256: string;
    current: { owner: string; spaceId: string; generation: string };
    backup: { owner: string; spaceId: string; generation: string };
    faults?: CloudRestoreFaults;
  },
): Promise<void> {
  if (input.current.owner !== input.backup.owner) throw new Error('sqlite_cloud_restore_owner_mismatch');
  if (input.current.generation !== input.backup.generation) {
    throw new Error('sqlite_cloud_restore_generation_mismatch');
  }
  if ((await runtime.sha256(input.bytes)) !== input.sha256) {
    throw new Error('sqlite_cloud_restore_digest_mismatch');
  }
  const existing = await readJournal(runtime.fs, input.root);
  if (existing) throw new Error('sqlite_cloud_restore_interrupted');

  await rotatePreviousCloudRollback(runtime, input.activeDb, input.current);

  const candidateDb = `${input.activeDb}.cloud-candidate`;
  const rollbackDb = `${input.activeDb}.cloud-pre-restore`;
  if (await familyPresent(runtime.fs, rollbackDb)) throw new Error('sqlite_cloud_restore_rollback_exists');
  if (await familyPresent(runtime.fs, candidateDb)) await removeFamily(runtime.fs, candidateDb);

  await runtime.fs.mkdir(backupDirname(candidateDb));
  await runtime.fs.writeExclusive(candidateDb, input.bytes);
  await runtime.fs.syncFile?.(candidateDb);
  await runtime.validateSnapshot(candidateDb, input.backup.spaceId, input.backup.generation, input.backup.owner);
  if ((await digestOf(runtime, candidateDb)) !== input.sha256) {
    await removeFamily(runtime.fs, candidateDb);
    throw new Error('sqlite_cloud_restore_digest_mismatch');
  }

  const hadActive = await runtime.fs.exists(input.activeDb);
  if (hadActive) {
    await runtime.validateSnapshot(
      input.activeDb,
      input.current.spaceId,
      input.current.generation,
      input.current.owner,
    );
  }
  const journal: CloudRestoreJournal = {
    phase: 'candidate',
    activeDb: input.activeDb,
    candidateDb,
    rollbackDb,
    hadActive,
    currentOwner: input.current.owner,
    currentSpaceId: input.current.spaceId,
    currentGeneration: input.current.generation,
    backupOwner: input.backup.owner,
    backupSpaceId: input.backup.spaceId,
    backupGeneration: input.backup.generation,
    sha256: input.sha256,
  };
  await writeJournal(runtime.fs, input.root, journal);
  await input.faults?.afterCandidate?.();
  try {
    if (hadActive) {
      await moveFamily(runtime.fs, input.activeDb, rollbackDb);
      journal.phase = 'active-moved';
      await writeJournal(runtime.fs, input.root, journal);
      await input.faults?.afterActiveMoved?.();
    }
    await moveFamily(runtime.fs, candidateDb, input.activeDb);
    journal.phase = 'swapped';
    await writeJournal(runtime.fs, input.root, journal);
    await input.faults?.afterSwap?.();
    await runtime.validateSnapshot(input.activeDb, input.backup.spaceId, input.backup.generation, input.backup.owner);
    if ((await digestOf(runtime, input.activeDb)) !== input.sha256) {
      throw new Error('sqlite_cloud_restore_digest_mismatch');
    }
  } catch (error) {
    await rollback(runtime, journal);
    await clearJournal(runtime.fs, input.root);
    throw error;
  }
}

export async function finishCloudRestoreJournal(runtime: GenerationBackupRuntime, root: string): Promise<void> {
  await clearJournal(runtime.fs, root);
}

export async function resumeInterruptedCloudRestore(
  runtime: GenerationBackupRuntime,
  root: string,
  identity: { owner: string; spaceId: string; generation: string },
): Promise<'idle' | 'rolled-back' | 'completed'> {
  if (!(await runtime.fs.exists(root))) return 'idle';
  const journal = await readJournal(runtime.fs, root);
  if (!journal) return 'idle';
  if (journal.currentOwner !== identity.owner || journal.currentGeneration !== identity.generation) {
    throw new Error('sqlite_cloud_restore_identity_mismatch');
  }
  if (journal.phase !== 'swapped') {
    await rollback(runtime, journal);
    await clearJournal(runtime.fs, root);
    return 'rolled-back';
  }
  try {
    await runtime.validateSnapshot(
      journal.activeDb,
      journal.backupSpaceId,
      journal.backupGeneration,
      journal.backupOwner,
    );
    if ((await digestOf(runtime, journal.activeDb)) !== journal.sha256) {
      throw new Error('sqlite_cloud_restore_digest_mismatch');
    }
    return 'completed';
  } catch (error) {
    await rollback(runtime, journal);
    await clearJournal(runtime.fs, root);
    throw error;
  }
}

export async function readCloudRestoreJournal(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<CloudRestoreJournal | null> {
  if (!(await runtime.fs.exists(root))) return null;
  return readJournal(runtime.fs, root);
}
