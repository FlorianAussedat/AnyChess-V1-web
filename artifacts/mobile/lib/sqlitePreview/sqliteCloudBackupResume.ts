/**
 * Finish or roll back a cloud restore interrupted by process death.
 * A completed swap updates the session space id before local backup resume.
 */
import { adoptRestoredNativeAccountSpace } from './nativeAccountSession.ts';
import {
  createNativeGenerationBackupRuntime,
  nativeOwnerBackupRoot,
  nativeOwnerDatabasePath,
} from './nativeBackupRuntime.ts';
import { joinBackupPath } from './backupFs.ts';
import { resumeInterruptedRestore } from './generationBackupProtocol.ts';
import { resumeSyncReconcileJournal, syncReconcileJournalPath, syncRestoreInFlight } from './sync/restore.ts';
import {
  readCloudRestoreJournal,
  prepareCloudRestoreRecovery,
  finishCloudRestoreJournal,
  resumeInterruptedCloudRestore,
} from './sqliteCloudRestoreProtocol.ts';

export async function resumeSqliteCloudRestoreState(identity: {
  owner: string;
  spaceId: string;
  generation: string;
}): Promise<string | null> {
  const root = await nativeOwnerBackupRoot(identity.owner);
  const runtime = createNativeGenerationBackupRuntime();
  const journal = await prepareCloudRestoreRecovery(runtime, root, await nativeOwnerDatabasePath(identity.owner), identity);
  if (!journal) return null;
  const outcome = await resumeInterruptedCloudRestore(runtime, root, identity);
  if (outcome !== 'completed') return null;
  await adoptRestoredNativeAccountSpace(identity.owner, journal.backupSpaceId);
  await finishCloudRestoreJournal(runtime, root);
  return journal.backupSpaceId;
}

/**
 * Settle an interrupted restore of an owner that is opened by an account
 * change. The session row is written afterwards from the settled file.
 */
export async function resumeNativeOwnerRestoreBeforeOpen(owner: string): Promise<void> {
  const root = await nativeOwnerBackupRoot(owner);
  const runtime = createNativeGenerationBackupRuntime();
  if (!(await runtime.fs.exists(root))) return;
  const activeDb = await nativeOwnerDatabasePath(owner);
  if (syncRestoreInFlight(activeDb)) throw new Error('sqlitepreview_restore_in_progress');
  const localPending = await runtime.fs.exists(joinBackupPath(root, 'restore.journal.json'));
  const cloudPending = owner !== 'guest' && (await runtime.fs.exists(joinBackupPath(root, 'cloud-restore.journal.json')));
  const syncPending = await runtime.fs.exists(syncReconcileJournalPath(root));
  if (!localPending && !cloudPending && !syncPending) return;
  if (cloudPending) {
    const journal = await readCloudRestoreJournal(runtime, root);
    if (journal) {
      if (journal.activeDb !== activeDb) throw new Error('sqlite_cloud_restore_identity_mismatch');
      const identity = { owner, spaceId: journal.currentSpaceId, generation: journal.currentGeneration };
      const outcome = await resumeInterruptedCloudRestore(runtime, root, identity);
      if (outcome === 'completed') await finishCloudRestoreJournal(runtime, root);
    }
  }
  if (localPending) {
    const raw = await runtime.fs.readText(joinBackupPath(root, 'restore.journal.json'));
    let spaceId = '';
    let generation = '';
    try {
      const parsed = JSON.parse(raw ?? '') as { expectedSpaceId?: string; expectedGeneration?: string };
      spaceId = parsed.expectedSpaceId ?? '';
      generation = parsed.expectedGeneration ?? '';
    } catch {
      throw new Error('sqlitepreview_restore_journal_unreadable');
    }
    await runtime.fs.remove(joinBackupPath(root, 'publish.lock'));
    await resumeInterruptedRestore(runtime, root, activeDb, { owner, spaceId, generation });
  }
  await resumeSyncReconcileJournal(runtime, root, activeDb, owner);
}
