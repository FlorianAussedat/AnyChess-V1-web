/**
 * Replace the active owner database with a verified cloud snapshot.
 * The previous file stays recoverable until the restored file matches its digest.
 * A different space id is accepted only when the owner and generation match.
 * Rollback never deletes the original database before that copy is back in place.
 */
import type { BackupFs } from './backupFs.ts';
import { copyFileExclusive, fileDigest, fileSize } from './backupStream.ts';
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
  /** Reconciliation journal that must survive with this restore. */
  syncReconcileId?: string;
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
  const moved: string[] = [];
  try {
    for (const suffix of SIDECARS) {
      const source = `${from}${suffix}`;
      const target = `${to}${suffix}`;
      if (!(await fs.exists(source))) continue;
      if (await fs.exists(target)) throw new Error('sqlite_cloud_restore_target_exists');
      await fs.rename(source, target);
      moved.push(suffix);
    }
  } catch (error) {
    for (const suffix of moved.reverse()) {
      const source = `${from}${suffix}`;
      const target = `${to}${suffix}`;
      if ((await fs.exists(target)) && !(await fs.exists(source))) {
        await fs.rename(target, source).catch(() => undefined);
      }
    }
    throw error;
  }
}

async function removeFamily(fs: BackupFs, path: string): Promise<void> {
  for (const suffix of SIDECARS) {
    await fs.remove(`${path}${suffix}`);
  }
}

/** Rejoin sidecars with the database file they were moved away from. */
async function reuniteFamily(fs: BackupFs, left: string, right: string): Promise<void> {
  const leftDb = await fs.exists(left);
  const rightDb = await fs.exists(right);
  if (leftDb && !rightDb) {
    for (const suffix of SIDECARS) {
      if (!suffix) continue;
      if ((await fs.exists(`${right}${suffix}`)) && !(await fs.exists(`${left}${suffix}`))) {
        await fs.rename(`${right}${suffix}`, `${left}${suffix}`);
      }
    }
  } else if (rightDb && !leftDb) {
    for (const suffix of SIDECARS) {
      if (!suffix) continue;
      if ((await fs.exists(`${left}${suffix}`)) && !(await fs.exists(`${right}${suffix}`))) {
        await fs.rename(`${left}${suffix}`, `${right}${suffix}`);
      }
    }
  }
}

function parseJournal(raw: string): CloudRestoreJournal {
  if (!raw.trim()) throw new Error('sqlite_cloud_restore_journal_empty');
  try {
    const j = JSON.parse(raw) as CloudRestoreJournal;
    if (
      ['candidate', 'active-moved', 'swapped'].includes(j.phase) &&
      typeof j.hadActive === 'boolean' &&
      [j.activeDb, j.currentOwner, j.currentSpaceId, j.backupSpaceId, j.currentGeneration].every(
        (value) => typeof value === 'string' && value.length > 0,
      ) &&
      j.currentOwner === j.backupOwner &&
      j.currentGeneration === j.backupGeneration &&
      j.candidateDb === j.activeDb + '.cloud-candidate' &&
      j.rollbackDb === j.activeDb + '.cloud-pre-restore' &&
      typeof j.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(j.sha256)
    )
      return j;
  } catch {
    // Never include the journal or account paths in the diagnostic.
  }
  throw new Error('sqlite_cloud_restore_journal_unreadable');
}

async function readJournal(fs: BackupFs, root: string): Promise<CloudRestoreJournal | null> {
  const raw = await fs.readText(journalPath(root));
  return raw === null ? null : parseJournal(raw);
}

// The previous phase remains authoritative until the same-directory rename.
// A staged phase is never replayed: it may describe an uncommitted transition.
async function writeJournal(fs: BackupFs, root: string, journal: CloudRestoreJournal): Promise<void> {
  await fs.mkdir(root);
  const target = journalPath(root);
  const temp = target + '.tmp';
  const bytes = JSON.stringify(journal);
  parseJournal(bytes);
  await fs.writeText(temp, bytes);
  await fs.syncFile?.(temp);
  const staged = await fs.readText(temp);
  if (staged !== bytes) throw new Error('sqlite_cloud_restore_journal_incomplete');
  parseJournal(staged);
  try {
    await fs.rename(temp, target);
    await fs.syncDir?.(root);
  } catch (error) {
    if (await fs.exists(target).catch(() => false)) await fs.remove(temp).catch(() => undefined);
    throw error;
  }
}

/** A published journal stays authoritative. The unpublished temporary is never replayed. */
export async function discardStaleCloudJournalTemp(fs: BackupFs, root: string, activeDb: string): Promise<void> {
  const published = await fs.exists(journalPath(root));
  if (published || (await fs.exists(activeDb))) await fs.remove(journalPath(root) + '.tmp').catch(() => undefined);
}

async function clearJournal(fs: BackupFs, root: string): Promise<void> {
  const target = journalPath(root);
  await fs.remove(target + '.tmp');
  await fs.remove(target);
  await fs.syncDir?.(root);
}

/** Only the owner-derived path is trusted when a vc5 journal was torn.
 * Re-establish a durable rollback decision before moving the original back. */
export async function prepareCloudRestoreRecovery(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string,
  identity: { owner: string; spaceId: string; generation: string },
): Promise<CloudRestoreJournal | null> {
  const fs = runtime.fs;
  let journal: CloudRestoreJournal | null = null;
  let problem = 'sqlite_cloud_restore_journal_missing';
  try {
    journal = await readJournal(fs, root);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !['sqlite_cloud_restore_journal_empty', 'sqlite_cloud_restore_journal_unreadable'].includes(
        error.message,
      )
    )
      throw error;
    problem = error.message;
  }
  if (journal) {
    if (journal.activeDb !== activeDb) throw new Error('sqlite_cloud_restore_identity_mismatch');
    return journal;
  }
  const rollbackDb = activeDb + '.cloud-pre-restore';
  const candidateDb = activeDb + '.cloud-candidate';
  if (await fs.exists(activeDb)) {
    if (problem !== 'sqlite_cloud_restore_journal_missing') throw new Error(problem);
    return null;
  }
  if (!(await fs.exists(rollbackDb))) {
    if (
      problem !== 'sqlite_cloud_restore_journal_missing' ||
      (await familyPresent(fs, rollbackDb)) ||
      (await familyPresent(fs, rollbackDb + '.retained')) ||
      (await familyPresent(fs, candidateDb)) ||
      (await familyPresent(fs, activeDb)) ||
      (await fs.exists(journalPath(root) + '.tmp'))
    )
      throw new Error(problem);
    return null;
  }
  await reuniteFamily(fs, activeDb, rollbackDb);
  await runtime.validateSnapshot(rollbackDb, identity.spaceId, identity.generation, identity.owner);
  const recovery: CloudRestoreJournal = {
    phase: 'active-moved',
    activeDb,
    candidateDb,
    rollbackDb,
    hadActive: true,
    currentOwner: identity.owner,
    currentGeneration: identity.generation,
    currentSpaceId: identity.spaceId,
    backupOwner: identity.owner,
    backupGeneration: identity.generation,
    backupSpaceId: identity.spaceId,
    sha256: await digestOf(runtime, rollbackDb),
  };
  await writeJournal(fs, root, recovery);
  return recovery;
}

async function digestOf(runtime: GenerationBackupRuntime, path: string): Promise<string> {
  return (await fileDigest(runtime, path)).sha256;
}

async function assertOriginalSnapshot(
  runtime: GenerationBackupRuntime,
  path: string,
  journal: CloudRestoreJournal,
): Promise<void> {
  if (!(await runtime.fs.exists(path))) throw new Error('sqlite_cloud_restore_rollback_failed');
  if ((await fileSize(runtime, path)) === 0) throw new Error('sqlite_cloud_restore_rollback_failed');
  await runtime.validateSnapshot(path, journal.currentSpaceId, journal.currentGeneration, journal.currentOwner);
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
  if (!(await fs.exists(rollbackDb))) throw new Error('sqlite_cloud_restore_rollback_failed');
  const retained = `${rollbackDb}.retained`;
  if (await familyPresent(fs, retained)) {
    // Keep the older retained copy until the current active database is verified.
    // It is replaced only after that verification, and never while the active file is missing.
    await removeFamily(fs, retained);
  }
  await moveFamily(fs, rollbackDb, retained);
}

/**
 * Put the original database back.
 * The active file is moved aside first. It is deleted only after the original copy is restored and verified.
 */
async function rollback(runtime: GenerationBackupRuntime, journal: CloudRestoreJournal): Promise<void> {
  const fs = runtime.fs;
  await reuniteFamily(fs, journal.activeDb, journal.rollbackDb);
  await reuniteFamily(fs, journal.candidateDb, journal.activeDb);

  if (!journal.hadActive) {
    if (await fs.exists(journal.activeDb)) {
      const digest = await digestOf(runtime, journal.activeDb).catch(() => null);
      if (digest === journal.sha256) await removeFamily(fs, journal.activeDb);
    }
    if (await fs.exists(journal.candidateDb)) await removeFamily(fs, journal.candidateDb);
    return;
  }

  const rollbackPresent = await fs.exists(journal.rollbackDb);
  if (!rollbackPresent) {
    if (!(await fs.exists(journal.activeDb))) throw new Error('sqlite_cloud_restore_rollback_failed');
    await assertOriginalSnapshot(runtime, journal.activeDb, journal);
    if (await fs.exists(journal.candidateDb)) await removeFamily(fs, journal.candidateDb);
    return;
  }

  await assertOriginalSnapshot(runtime, journal.rollbackDb, journal);

  if (!(await fs.exists(journal.activeDb))) {
    await moveFamily(fs, journal.rollbackDb, journal.activeDb);
    await assertOriginalSnapshot(runtime, journal.activeDb, journal);
    if (await fs.exists(journal.candidateDb)) await removeFamily(fs, journal.candidateDb);
    return;
  }

  const discard = `${journal.activeDb}.cloud-discard-${await runtime.randomHex(3)}`;
  await moveFamily(fs, journal.activeDb, discard);
  try {
    await moveFamily(fs, journal.rollbackDb, journal.activeDb);
    await assertOriginalSnapshot(runtime, journal.activeDb, journal);
  } catch (error) {
    if (!(await fs.exists(journal.activeDb)) && (await fs.exists(discard))) {
      await moveFamily(fs, discard, journal.activeDb);
    }
    throw error;
  }
  if (!(await fs.exists(journal.activeDb))) throw new Error('sqlite_cloud_restore_rollback_failed');
  await removeFamily(fs, discard);
  if (await fs.exists(journal.candidateDb)) await removeFamily(fs, journal.candidateDb);
}

export async function restoreVerifiedCloudSnapshot(
  runtime: GenerationBackupRuntime,
  input: {
    root: string;
    activeDb: string;
    bytes?: Uint8Array;
    /** A verified file assembled on disk, used instead of `bytes` for large snapshots. */
    sourcePath?: string;
    sha256: string;
    current: { owner: string; spaceId: string; generation: string };
    backup: { owner: string; spaceId: string; generation: string };
    faults?: CloudRestoreFaults;
    syncReconcileId?: string;
  },
): Promise<void> {
  if (input.current.owner !== input.backup.owner) throw new Error('sqlite_cloud_restore_owner_mismatch');
  if (input.current.generation !== input.backup.generation) {
    throw new Error('sqlite_cloud_restore_generation_mismatch');
  }
  const given = input.sourcePath ? await digestOf(runtime, input.sourcePath) : await runtime.sha256(input.bytes!);
  if (given !== input.sha256) {
    throw new Error('sqlite_cloud_restore_digest_mismatch');
  }
  const existing = await readJournal(runtime.fs, input.root);
  if (existing) throw new Error('sqlite_cloud_restore_interrupted');


  await rotatePreviousCloudRollback(runtime, input.activeDb, input.current);

  const candidateDb = `${input.activeDb}.cloud-candidate`;
  const rollbackDb = `${input.activeDb}.cloud-pre-restore`;
  if (await familyPresent(runtime.fs, rollbackDb)) throw new Error('sqlite_cloud_restore_rollback_exists');
  if (await familyPresent(runtime.fs, candidateDb)) await removeFamily(runtime.fs, candidateDb);

  let hadActive: boolean;
  let journal: CloudRestoreJournal;
  try {
    await runtime.fs.mkdir(backupDirname(candidateDb));
    if (input.sourcePath) await copyFileExclusive(runtime, input.sourcePath, candidateDb);
    else await runtime.fs.writeExclusive(candidateDb, input.bytes!);
    await runtime.fs.syncFile?.(candidateDb);
    await runtime.validateSnapshot(candidateDb, input.backup.spaceId, input.backup.generation, input.backup.owner);
    if ((await digestOf(runtime, candidateDb)) !== input.sha256) {
      await removeFamily(runtime.fs, candidateDb);
      throw new Error('sqlite_cloud_restore_digest_mismatch');
    }

    hadActive = await runtime.fs.exists(input.activeDb);
    if (hadActive) {
      await runtime.validateSnapshot(
        input.activeDb,
        input.current.spaceId,
        input.current.generation,
        input.current.owner,
      );
    }
    journal = {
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
      ...(input.syncReconcileId ? { syncReconcileId: input.syncReconcileId } : {}),
    };
    await writeJournal(runtime.fs, input.root, journal);
  } catch (error) {
    // No published journal names this candidate yet.
    if (!(await runtime.fs.exists(journalPath(input.root)).catch(() => true))) await removeFamily(runtime.fs, candidateDb).catch(() => undefined);
    throw error;
  }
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
    if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlite_cloud_restore_rollback_failed');
    }
    await clearJournal(runtime.fs, input.root);
    throw error;
  }
}

/** Removes cloud restore copies that no journal refers to, while the active database is present. */
export async function removeOrphanCloudCopies(runtime: GenerationBackupRuntime, root: string, activeDb: string): Promise<void> {
  const fs = runtime.fs;
  await discardStaleCloudJournalTemp(fs, root, activeDb);
  if (!(await fs.exists(activeDb)) || (await fs.exists(journalPath(root)))) return;
  for (const suffix of ['.cloud-candidate', '.cloud-download']) {
    if (await familyPresent(fs, activeDb + suffix)) await removeFamily(fs, activeDb + suffix);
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
  const spaceAccepted =
    journal.currentSpaceId === identity.spaceId ||
    (journal.phase === 'swapped' && journal.backupSpaceId === identity.spaceId);
  if (
    journal.currentOwner !== identity.owner ||
    journal.currentGeneration !== identity.generation ||
    !spaceAccepted
  ) {
    throw new Error('sqlite_cloud_restore_identity_mismatch');
  }
  if (journal.phase !== 'swapped') {
    await rollback(runtime, journal);
    if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlite_cloud_restore_rollback_failed');
    }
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
    if (journal.hadActive && !(await runtime.fs.exists(journal.activeDb))) {
      throw new Error('sqlite_cloud_restore_rollback_failed');
    }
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
