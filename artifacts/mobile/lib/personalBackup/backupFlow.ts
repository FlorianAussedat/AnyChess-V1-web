/**
 * Create, preserve, then offer export.
 * Metadata is recorded after the file is recoverable and never blocks transfer.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { createPersonalBackup } from './createBackup.ts';
import { decodeAndValidateBackup } from './format.ts';
import {
  readRecoverablePersonalBackup,
  writePersonalBackupCreateArtifact,
  type PersonalBackupCreateArtifact,
} from './artifactStore.ts';
import { writeLastPersonalBackupMeta } from './lastBackupMeta.ts';
import {
  transferPersonalBackupFile,
  type PersonalBackupFileResult,
} from './fileIo.ts';
import type { LastPersonalBackupMeta } from './types.ts';

export type BackupTransferOutcome =
  | PersonalBackupFileResult['kind']
  | 'idle'
  | 'pending'
  | 'skipped';

export type PersonalBackupFlowResult = {
  create: 'ok' | 'failed';
  metadata: 'ok' | 'failed' | 'skipped';
  export: BackupTransferOutcome;
  share: BackupTransferOutcome;
  transferStarted: boolean;
  artifact: PersonalBackupCreateArtifact | null;
  fileText: string | null;
  filename: string | null;
  meta: LastPersonalBackupMeta | null;
  error: unknown;
};

export async function createAndOfferPersonalBackup(input: {
  storage: KeyValueStorage;
  requireArtifact: boolean;
  includeScore?: boolean;
  onProgress?: (phase: 'collect' | 'encode' | 'write' | 'export') => void;
}): Promise<PersonalBackupFlowResult> {
  const result: PersonalBackupFlowResult = {
    create: 'failed',
    metadata: 'skipped',
    export: 'idle',
    share: 'idle',
    transferStarted: false,
    artifact: null,
    fileText: null,
    filename: null,
    meta: null,
    error: null,
  };
  try {
    const created = await createPersonalBackup({
      storage: input.storage,
      includeScore: input.includeScore ?? true,
      onProgress: (progress) => {
        if (progress.phase === 'collect' || progress.phase === 'encode' || progress.phase === 'write') {
          input.onProgress?.(progress.phase);
        }
      },
    });
    const decoded = await decodeAndValidateBackup(created.fileText);
    if (!decoded.ok) throw new Error(`export_self_invalid:${decoded.issue}`);
    const artifact = await writePersonalBackupCreateArtifact(
      created.filename,
      created.fileText,
      created.meta.ownerId,
    );
    if (input.requireArtifact && !artifact) throw new Error('create_artifact_missing');
    result.create = 'ok';
    result.artifact = artifact;
    result.fileText = created.fileText;
    result.filename = created.filename;
    result.meta = {
      ...created.meta,
      byteSize: artifact?.byteSize ?? created.byteSize,
    };
    try {
      await writeLastPersonalBackupMeta(input.storage, result.meta);
      result.metadata = 'ok';
    } catch (error) {
      result.metadata = 'failed';
      result.error = error;
    }
    return offerPersonalBackupTransfer(result, input.onProgress);
  } catch (error) {
    result.create = result.create === 'ok' ? 'ok' : 'failed';
    result.error = error;
    return result;
  }
}

export async function recoverAndOfferPersonalBackup(input: {
  ownerId: string;
  onProgress?: (phase: 'export') => void;
}): Promise<PersonalBackupFlowResult> {
  const recovered = await readRecoverablePersonalBackup(input.ownerId);
  const result: PersonalBackupFlowResult = {
    create: recovered ? 'ok' : 'failed',
    metadata: 'skipped',
    export: 'idle',
    share: 'idle',
    transferStarted: false,
    artifact: recovered,
    fileText: recovered?.fileText ?? null,
    filename: recovered?.filename ?? null,
    meta: null,
    error: recovered ? null : new Error('create_artifact_missing'),
  };
  if (!recovered) return result;
  return offerPersonalBackupTransfer(result, input.onProgress);
}

async function offerPersonalBackupTransfer(
  result: PersonalBackupFlowResult,
  onProgress?: (phase: 'export') => void,
): Promise<PersonalBackupFlowResult> {
  if (!result.fileText || !result.filename) return result;
  result.transferStarted = true;
  result.export = 'pending';
  onProgress?.('export');
  const exported = await transferPersonalBackupFile(
    'file',
    result.filename,
    result.fileText,
  );
  result.export = exported.kind;
  if (exported.kind === 'saved' || exported.kind === 'cancelled' || exported.kind === 'downloadStarted') {
    result.share = 'skipped';
    return result;
  }
  const shared = await transferPersonalBackupFile(
    'share',
    result.filename,
    result.fileText,
  );
  result.share = shared.kind;
  if (shared.kind !== 'sharedFile' && shared.kind !== 'cancelled') {
    result.error = result.error ?? new Error(
      exported.kind === 'unavailable' || shared.kind === 'unavailable'
        ? 'transfer_unavailable'
        : 'transfer_failed',
    );
  }
  return result;
}
