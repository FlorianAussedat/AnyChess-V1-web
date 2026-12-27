/**
 * Single recovery order for an owner's restore journals:
 * cloud file journal, local file journal, then sync reconciliation.
 */
import { joinBackupPath } from './backupFs.ts';
import {
  pendingRestoreSyncId,
  resumeInterruptedRestore,
  type GenerationBackupRuntime,
} from './generationBackupProtocol.ts';
import {
  finishCloudRestoreJournal,
  prepareCloudRestoreRecovery,
  resumeInterruptedCloudRestore,
} from './sqliteCloudRestoreProtocol.ts';
import { assertSyncReconcileLinked, resumeSyncReconcileJournal } from './sync/restore.ts';

type Identity = { owner: string; spaceId: string; generation: string };

export async function recoverCloudRestore(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string,
  identity: Identity,
  adopt: (spaceId: string) => Promise<void>,
): Promise<string | null> {
  const journal = await prepareCloudRestoreRecovery(runtime, root, activeDb, identity);
  if (!journal) return null;
  await assertSyncReconcileLinked(runtime, root, journal.syncReconcileId);
  const outcome = await resumeInterruptedCloudRestore(runtime, root, identity);
  if (outcome !== 'completed') return null;
  await adopt(journal.backupSpaceId);
  await finishCloudRestoreJournal(runtime, root);
  return journal.backupSpaceId;
}

export async function recoverLocalRestore(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string,
  identity: Identity,
): Promise<'idle' | 'discarded' | 'reconciled'> {
  if (!(await runtime.fs.exists(root))) return resumeSyncReconcileJournal(runtime, root, activeDb, identity.owner);
  await runtime.fs.remove(joinBackupPath(root, 'publish.lock'));
  await assertSyncReconcileLinked(runtime, root, await pendingRestoreSyncId(runtime, root));
  await resumeInterruptedRestore(runtime, root, activeDb, identity);
  return resumeSyncReconcileJournal(runtime, root, activeDb, identity.owner);
}
