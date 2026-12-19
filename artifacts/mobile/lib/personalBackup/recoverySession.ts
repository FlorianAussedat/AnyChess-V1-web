/**
 * Personal backup recovery session.
 * Export and share use the last validated file and never require an
 * AsyncStorage write. Metadata persistence is a separate, best-effort step.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import { createPersonalBackup } from './createBackup.ts';
import { decodeAndValidateBackup } from './format.ts';
import {
  recoverPersonalBackupArtifact,
  publishPersonalBackupArtifact,
  type RecoveredBackupArtifact,
} from './artifactStore.ts';
import {
  resolveBackupArtifactFs,
  type BackupArtifactFs,
} from './artifactFs.ts';
import {
  readLastPersonalBackupMeta,
  writeLastPersonalBackupMeta,
} from './lastBackupMeta.ts';
import {
  transferPersonalBackupFile,
  type PersonalBackupFileResult,
} from './fileIo.ts';
import type { LastPersonalBackupMeta } from './types.ts';

export type BackupMetadataState = 'idle' | 'ok' | 'failed' | 'skipped';

export async function resolveBackupOwnerId(
  storage: KeyValueStorage,
): Promise<string | null> {
  try {
    return (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  } catch {
    return null;
  }
}

export async function recoverLastValidatedBackup(input: {
  storage: KeyValueStorage;
  ownerId?: string | null;
  fs?: BackupArtifactFs | null;
}): Promise<RecoveredBackupArtifact | null> {
  const ownerId =
    input.ownerId === undefined
      ? await resolveBackupOwnerId(input.storage)
      : input.ownerId;
  if (!ownerId) return null;
  const fs = input.fs === undefined ? resolveBackupArtifactFs() : input.fs;
  return recoverPersonalBackupArtifact(ownerId, fs);
}

export async function persistBackupMetadataBestEffort(
  storage: KeyValueStorage,
  meta: LastPersonalBackupMeta,
): Promise<BackupMetadataState> {
  try {
    await writeLastPersonalBackupMeta(storage, meta);
    return 'ok';
  } catch {
    return 'failed';
  }
}

export async function createAndPublishPersonalBackup(input: {
  storage: KeyValueStorage;
  fs?: BackupArtifactFs | null;
  includeScore?: boolean;
}): Promise<{
  artifact: RecoveredBackupArtifact;
  meta: LastPersonalBackupMeta;
  metadata: BackupMetadataState;
}> {
  const created = await createPersonalBackup({
    storage: input.storage,
    includeScore: input.includeScore ?? true,
  });
  const decoded = await decodeAndValidateBackup(created.fileText);
  if (!decoded.ok) {
    throw new Error(`export_self_invalid:${decoded.issue}`);
  }
  const fs = input.fs === undefined ? resolveBackupArtifactFs() : input.fs;
  if (!fs) throw new Error('create_artifact_missing');
  const artifact = await publishPersonalBackupArtifact({
    ownerId: created.meta.ownerId,
    filename: created.filename,
    fileText: created.fileText,
    fs,
  });
  const meta = {
    ...created.meta,
    byteSize: artifact.byteSize,
  };
  const metadata = await persistBackupMetadataBestEffort(input.storage, meta);
  return { artifact, meta, metadata };
}

export async function recoverOwnedBackupForTransfer(input: {
  storage: KeyValueStorage;
  fs?: BackupArtifactFs | null;
}): Promise<{ ownerId: string; artifact: RecoveredBackupArtifact } | null> {
  const ownerId = await resolveBackupOwnerId(input.storage);
  if (!ownerId) return null;
  const artifact = await recoverLastValidatedBackup({
    storage: input.storage,
    ownerId,
    fs: input.fs,
  });
  if (!artifact || artifact.ownerId !== ownerId) return null;
  return { ownerId, artifact };
}

export async function transferRecoveredBackup(
  action: 'file' | 'share',
  artifact: RecoveredBackupArtifact,
  ownerId: string,
): Promise<PersonalBackupFileResult> {
  if (!ownerId || artifact.ownerId !== ownerId) {
    return { kind: 'failed' };
  }
  const decoded = await decodeAndValidateBackup(artifact.fileText);
  if (!decoded.ok || decoded.envelope.accountScope.ownerId !== ownerId) {
    return { kind: 'failed' };
  }
  return transferPersonalBackupFile(action, artifact.filename, artifact.fileText);
}

export async function readBackupMetaBestEffort(
  storage: KeyValueStorage,
): Promise<LastPersonalBackupMeta | null> {
  try {
    return await readLastPersonalBackupMeta(storage);
  } catch {
    return null;
  }
}
