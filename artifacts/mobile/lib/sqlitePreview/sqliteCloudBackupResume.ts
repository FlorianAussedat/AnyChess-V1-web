/**
 * Finish or roll back a cloud restore interrupted by process death.
 * A completed swap updates the session space id before local backup resume.
 */
import { joinBackupPath } from './backupFs.ts';
import { adoptRestoredNativeAccountSpace } from './nativeAccountSession.ts';
import {
  createNativeGenerationBackupRuntime,
  nativeOwnerBackupRoot,
  nativeOwnerDatabasePath,
} from './nativeBackupRuntime.ts';
import { recoverCloudRestore, recoverLocalRestore } from './restoreRecovery.ts';
import { readCloudRestoreJournal } from './sqliteCloudRestoreProtocol.ts';
import { syncReconcilePending, syncRestoreInFlight } from './sync/restore.ts';

export async function resumeSqliteCloudRestoreState(identity: {
  owner: string;
  spaceId: string;
  generation: string;
}): Promise<string | null> {
  const root = await nativeOwnerBackupRoot(identity.owner);
  const runtime = createNativeGenerationBackupRuntime();
  return recoverCloudRestore(runtime, root, await nativeOwnerDatabasePath(identity.owner), identity, (spaceId) =>
    adoptRestoredNativeAccountSpace(identity.owner, spaceId),
  );
}

/**
 * Settle an interrupted restore of an owner that is opened by an account
 * change. The session row is written afterwards from the settled file.
 */
export async function resumeNativeOwnerRestoreBeforeOpen(owner: string): Promise<void> {
  const root = await nativeOwnerBackupRoot(owner);
  const runtime = createNativeGenerationBackupRuntime();
  const activeDb = await nativeOwnerDatabasePath(owner);
  const syncPending = await syncReconcilePending(runtime, root, activeDb);
  if (!syncPending && !(await runtime.fs.exists(root))) return;
  if (syncRestoreInFlight(activeDb)) throw new Error('sqlitepreview_restore_in_progress');
  const localPath = joinBackupPath(root, 'restore.journal.json');
  const localPending = await runtime.fs.exists(localPath);
  const cloudPending = owner !== 'guest' && (await runtime.fs.exists(joinBackupPath(root, 'cloud-restore.journal.json')));
  if (!localPending && !cloudPending && !syncPending) return;
  if (cloudPending) {
    const journal = await readCloudRestoreJournal(runtime, root);
    if (journal) {
      const identity = { owner, spaceId: journal.currentSpaceId, generation: journal.currentGeneration };
      await recoverCloudRestore(runtime, root, activeDb, identity, async () => undefined);
    }
  }
  let identity = { owner, spaceId: '', generation: '' };
  if (localPending) {
    try {
      const parsed = JSON.parse((await runtime.fs.readText(localPath)) ?? '') as {
        expectedSpaceId?: string;
        expectedGeneration?: string;
      };
      identity = { owner, spaceId: parsed.expectedSpaceId ?? '', generation: parsed.expectedGeneration ?? '' };
    } catch {
      throw new Error('sqlitepreview_restore_journal_unreadable');
    }
  }
  await recoverLocalRestore(runtime, root, activeDb, identity);
}
