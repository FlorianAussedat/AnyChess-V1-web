/**
 * Finish or roll back a cloud restore interrupted by process death.
 * A completed swap updates the session space id before local backup resume.
 */
import { adoptRestoredNativeAccountSpace } from './nativeAccountSession.ts';
import {
  createNativeGenerationBackupRuntime,
  nativeOwnerBackupRoot,
} from './nativeBackupRuntime.ts';
import {
  finishCloudRestoreJournal,
  readCloudRestoreJournal,
  resumeInterruptedCloudRestore,
} from './sqliteCloudRestoreProtocol.ts';

export async function resumeSqliteCloudRestoreState(identity: {
  owner: string;
  spaceId: string;
  generation: string;
}): Promise<string | null> {
  const root = await nativeOwnerBackupRoot(identity.owner);
  const runtime = createNativeGenerationBackupRuntime();
  const journal = await readCloudRestoreJournal(runtime, root);
  if (!journal) return null;
  const outcome = await resumeInterruptedCloudRestore(runtime, root, identity);
  if (outcome !== 'completed') return null;
  const { nativeOwnerDatabasePath } = await import('./nativeBackupRuntime.ts');
  const { resumeSyncReconcileJournal } = await import('./sync/restore.ts');
  await resumeSyncReconcileJournal(await nativeOwnerDatabasePath(identity.owner));
  await adoptRestoredNativeAccountSpace(identity.owner, journal.backupSpaceId);
  await finishCloudRestoreJournal(runtime, root);
  return journal.backupSpaceId;
}
