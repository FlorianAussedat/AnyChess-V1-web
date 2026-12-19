/**
 * Create, preserve, then offer export.
 * Metadata is recorded after the file is recoverable and never blocks transfer.
 * External handoff is bound to one account session and aborted if that session changes.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  readBoundAccountSession,
  sameAccountSession,
  type BoundAccountSession,
} from '../cloud/accountSession.ts';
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

const DEFAULT_METADATA_TIMEOUT_MS = 2000;

async function settleMetadata(
  write: Promise<void>,
  timeoutMs: number,
): Promise<'ok' | 'failed'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const outcome = await Promise.race([
      write.then(() => 'ok' as const),
      new Promise<'failed'>((resolve) => {
        timer = setTimeout(() => resolve('failed'), timeoutMs);
      }),
    ]);
    return outcome;
  } catch {
    return 'failed';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function createAndOfferPersonalBackup(input: {
  storage: KeyValueStorage;
  requireArtifact: boolean;
  includeScore?: boolean;
  metadataTimeoutMs?: number;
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
    const bound = await readBoundAccountSession(input.storage);
    if (!bound) throw new Error('account_session_unknown');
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
    if (decoded.envelope.accountScope.ownerId !== bound.ownerId) {
      throw new Error('create_artifact_owner_mismatch');
    }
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
    const offered = await offerPersonalBackupTransfer(result, input.storage, bound, input.onProgress);
    const metadata = await settleMetadata(
      writeLastPersonalBackupMeta(input.storage, offered.meta!),
      input.metadataTimeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS,
    );
    offered.metadata = metadata;
    if (metadata === 'failed') offered.error = offered.error ?? new Error('backup_metadata_unconfirmed');
    return offered;
  } catch (error) {
    result.create = result.create === 'ok' ? 'ok' : 'failed';
    result.error = error;
    return result;
  }
}

export async function recoverAndOfferPersonalBackup(input: {
  ownerId: string;
  storage: KeyValueStorage;
  onProgress?: (phase: 'export') => void;
}): Promise<PersonalBackupFlowResult> {
  const bound = await readBoundAccountSession(input.storage);
  const empty = (error: unknown): PersonalBackupFlowResult => ({
    create: 'failed',
    metadata: 'skipped',
    export: 'idle',
    share: 'idle',
    transferStarted: false,
    artifact: null,
    fileText: null,
    filename: null,
    meta: null,
    error,
  });
  if (!bound) return empty(new Error('account_session_unknown'));
  if (bound.ownerId !== input.ownerId) return empty(new Error('account_changed'));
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
  const afterRead = await readBoundAccountSession(input.storage);
  if (!sameAccountSession(bound, afterRead) || recovered.ownerId !== bound.ownerId) {
    return { ...result, create: 'failed', error: new Error('account_changed') };
  }
  return offerPersonalBackupTransfer(result, input.storage, bound, input.onProgress);
}

async function offerPersonalBackupTransfer(
  result: PersonalBackupFlowResult,
  storage: KeyValueStorage,
  bound: BoundAccountSession,
  onProgress?: (phase: 'export') => void,
): Promise<PersonalBackupFlowResult> {
  if (!result.fileText || !result.filename) return result;
  const stillAuthorized = async () => {
    const current = await Promise.race([
      readBoundAccountSession(storage),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), 2000);
      }),
    ]);
    return sameAccountSession(bound, current);
  };
  if (!(await stillAuthorized())) {
    result.error = new Error('account_changed');
    result.export = 'failed';
    result.share = 'skipped';
    return result;
  }
  result.transferStarted = true;
  result.export = 'pending';
  onProgress?.('export');
  const exported = await transferPersonalBackupFile(
    'file',
    result.filename,
    result.fileText,
    stillAuthorized,
  );
  result.export = exported.kind;
  if (exported.kind === 'saved' || exported.kind === 'cancelled' || exported.kind === 'downloadStarted') {
    result.share = 'skipped';
    return result;
  }
  if (!(await stillAuthorized())) {
    result.share = 'skipped';
    result.error = new Error('account_changed');
    return result;
  }
  const shared = await transferPersonalBackupFile(
    'share',
    result.filename,
    result.fileText,
    stillAuthorized,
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
