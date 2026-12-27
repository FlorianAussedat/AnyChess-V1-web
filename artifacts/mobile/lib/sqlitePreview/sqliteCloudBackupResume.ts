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
import {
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
