/**
 * Node facade over the generation backup protocol.
 * Android calls the same protocol with Online Backup adapters.
 * This module keeps the PR #248 entry points used by the C2 tests.
 */
import {
  catalogState as readCatalogState,
  publishGenerationBackup as publishWithRuntime,
  readPublishedBackup as readWithRuntime,
  removeFailedCandidate as removeWithRuntime,
  resumeInterruptedPublication as resumePublicationWithRuntime,
  resumeInterruptedRestore as resumeRestoreWithRuntime,
  restoreGenerationToActive as restoreActiveWithRuntime,
  restoreGenerationToQuarantine as restoreQuarantineWithRuntime,
  type BackupFaults,
  type BackupManifest,
  type Catalog,
} from './generationBackupProtocol.ts';
import { createNodeGenerationBackupRuntime } from './nodeBackupRuntime.ts';

export type { BackupFaults, BackupManifest };

const runtime = createNodeGenerationBackupRuntime();

export async function publishGenerationBackup(input: {
  root: string;
  sourceDb: string;
  spaceId: string;
  generation: string;
  id: string;
  faults?: BackupFaults;
}): Promise<BackupManifest> {
  return publishWithRuntime(runtime, input);
}

export async function readPublishedBackup(root: string, id: string): Promise<BackupManifest> {
  return readWithRuntime(runtime, root, id);
}

export async function restoreGenerationToQuarantine(input: {
  root: string;
  backupId: string;
  quarantineDb: string;
  expectedSpaceId?: string;
  expectedGeneration?: string;
  forbiddenPaths?: string[];
}): Promise<BackupManifest> {
  return restoreQuarantineWithRuntime(runtime, input);
}

export async function restoreGenerationToActive(input: {
  root: string;
  backupId: string;
  activeDb: string;
  expectedSpaceId: string;
  expectedGeneration: string;
  faults?: BackupFaults;
}): Promise<BackupManifest> {
  return restoreActiveWithRuntime(runtime, input);
}

export async function catalogState(root: string): Promise<Catalog> {
  return readCatalogState(runtime, root);
}

export async function resumeInterruptedPublication(root: string): Promise<Catalog> {
  await runtime.fs.remove(`${root.replace(/\/+$/, '')}/publish.lock`);
  return resumePublicationWithRuntime(runtime, root);
}

export async function resumeInterruptedRestore(root: string, activeDb?: string) {
  await runtime.fs.remove(`${root.replace(/\/+$/, '')}/publish.lock`);
  return resumeRestoreWithRuntime(runtime, root, activeDb);
}

export async function recoverActiveFromRollback(input: {
  activeDb: string;
  expectedSpaceId: string;
  expectedGeneration: string;
}): Promise<void> {
  const { recoverActiveFromRollback: recover } = await import('./generationBackupProtocol.ts');
  return recover(runtime, input);
}

export async function removeFailedCandidate(root: string, id: string): Promise<void> {
  return removeWithRuntime(runtime, root, id);
}
