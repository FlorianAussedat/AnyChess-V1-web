import { buildScoreAttachment, type ScoreAttachment } from './scoreAttachment.ts';
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import { docsEqual, readSyncableDocs } from '../cloud/accountSpace.ts';
import { profileStore } from '../profile/ProfileStore.ts';
import { isPersonalBackupAdmissionSuspended } from './backupFailure.ts';
import { buildBackupInventory } from './inventory.ts';
import { backupFilename, buildEnvelope, encodeBackupFile } from './format.ts';
import { canonicalDocsJson, utf8ByteLength } from './integrity.ts';
import { validateBackupBusinessDocs } from './validateBusiness.ts';
import { ANYCHESS_BACKUP_LIMITS } from './types.ts';
import type {
  AnyChessBackupEnvelope,
  BackupCreateProgress,
  LastPersonalBackupMeta,
} from './types.ts';

export type CreatePersonalBackupResult = {
  envelope: AnyChessBackupEnvelope;
  fileText: string;
  filename: string;
  byteSize: number;
  meta: LastPersonalBackupMeta;
};

export class PersonalBackupConcurrentMutationError extends Error {
  readonly code = 'concurrent-mutation' as const;
  constructor(message = 'concurrent_mutation_during_export') {
    super(message);
    this.name = 'PersonalBackupConcurrentMutationError';
  }
}

async function collectCoherentDocs(
  storage: KeyValueStorage,
  onProgress?: (p: BackupCreateProgress) => void,
  includeScore = false,
): Promise<{
  ownerId: string;
  scoreJournal?: ScoreAttachment;
  docs: Record<string, string | null>;
}> {
  const maxAttempts = 3;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    onProgress?.({
      phase: 'collect',
      ratio: 0.05 + attempt * 0.15,
    });
    const ownerA =
      (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
    const docsA = await readSyncableDocs(storage);
    const fingerprintA = canonicalDocsJson(docsA);
    const scoreJournal = includeScore ? await buildScoreAttachment(ownerA,
      await (await import('../openingScore/store.ts')).snapshotScoreForBackup(ownerA)) : undefined;

    // Second pass detects concurrent PGN/stats/account mutations mid-collect.
    const docsB = await readSyncableDocs(storage);
    const ownerB =
      (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
    const fingerprintB = canonicalDocsJson(docsB);

    if (ownerA !== ownerB) {
      lastError = new PersonalBackupConcurrentMutationError('account_changed');
      continue;
    }
    if (fingerprintA !== fingerprintB || !docsEqual(docsA, docsB)) {
      lastError = new PersonalBackupConcurrentMutationError(
        'docs_changed_during_collect',
      );
      continue;
    }
    return { ownerId: ownerA, docs: docsB, scoreJournal };
  }
  throw lastError ?? new PersonalBackupConcurrentMutationError();
}

/**
 * When the live corpus facade suspends document writers (published SQLite
 * library), route through the rehearsal RecoveryPort → workspaceBackup path.
 * Isolated Memory fixtures used by backupPublishedFixture have no
 * withLibraryDocuments and never enter this branch.
 */
export async function createPersonalBackup(
  ...args: Parameters<typeof createPersonalBackupAdmitted>
): Promise<CreatePersonalBackupResult> {
  const storage = args[0]?.storage ?? defaultKeyValueStorage;
  const action = () => createPersonalBackupAdmitted(...args);
  if (!storage.withLibraryDocuments) return action();
  try {
    return await storage.withLibraryDocuments(action);
  } catch (error) {
    // Match admission across CloudOperationError wrappers (cause chain), not
    // an exact top-level message === 'consumer_suspended' compare.
    if (!isPersonalBackupAdmissionSuspended(error)) throw error;
    // Published SQLite library: only the rehearsal RecoveryPort may export.
    // Isolated Memory fixtures used by backupPublishedFixture have no
    // withLibraryDocuments and never reach this catch.
    const { getPublishedWorkspacePort } = await import(
      '../gameLibrary/sqlite/previewPublishedSession.ts'
    );
    const port = await getPublishedWorkspacePort();
    if (!port) {
      throw Object.assign(new Error('library_published_backup_requires_workspace_port'), {
        code: 'library_published_backup_requires_workspace_port',
        cause: error,
      });
    }
    const { workspaceBackup } = await import(
      '../gameLibrary/sqlite/workspaceRecovery.ts'
    );
    const backup = await workspaceBackup(port);
    return {
      envelope: backup.envelope,
      fileText: backup.fileText,
      filename: backup.filename,
      byteSize: backup.byteSize,
      meta: backup.meta,
    };
  }
}

async function createPersonalBackupAdmitted(input?: {
  storage?: KeyValueStorage;
  onProgress?: (p: BackupCreateProgress) => void;
  compression?: 'none' | 'gzip';
  now?: Date;
  includeScore?: boolean;
  /** Isolated workspaces must not inherit the global profile. */
  omitProfile?: boolean;
  isolatedScoreEvents?: import('../openingScore/score.ts').ScoreEvent[];
}): Promise<CreatePersonalBackupResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  const onProgress = input?.onProgress;

  const {
    ownerId,
    docs,
    scoreJournal: collected,
  } = await collectCoherentDocs(storage, onProgress, input?.includeScore);
  if (input?.isolatedScoreEvents && (storage === defaultKeyValueStorage || collected))
    throw Error('synthetic_only');
  const scoreJournal = input?.isolatedScoreEvents
    ? await buildScoreAttachment(ownerId, input.isolatedScoreEvents)
    : collected;

  let username: string | null = null;
  try {
    if (!input?.omitProfile) username = profileStore.getProfile()?.username ?? null;
  } catch {
    username = null;
  }

  onProgress?.({ phase: 'collect', ratio: 0.55 });
  const inventory = buildBackupInventory(docs);
  onProgress?.({ phase: 'encode', ratio: 0.7 });

  const now = input?.now ?? new Date();
  const envelope = await buildEnvelope({
    docs,
    inventory,
    scoreJournal,
    accountScope: { ownerId, username },
    createdAtIso: now.toISOString(),
    compression: input?.compression ?? 'gzip',
  });
  // An AnyChess export must pass its own business validation (restorable).
  const selfCheck = validateBackupBusinessDocs(envelope);
  if (!selfCheck.ok) {
    throw new Error(
      `export_self_invalid:${selfCheck.issue}:${selfCheck.detail ?? ''}`,
    );
  }
  if (scoreJournal && utf8ByteLength(JSON.stringify(envelope)) > ANYCHESS_BACKUP_LIMITS.maxUncompressedBytes) {
    throw new Error('score_attachment_too_large');
  }
  const fileText = encodeBackupFile(envelope);
  const filename = backupFilename(now);
  const byteSize = utf8ByteLength(fileText);
  if (scoreJournal && (byteSize > ANYCHESS_BACKUP_LIMITS.maxWireBytes ||
    (envelope.compression === 'gzip' && byteSize > Math.floor(ANYCHESS_BACKUP_LIMITS.maxCompressedBytes / 3) * 4))) {
    throw new Error('score_attachment_too_large');
  }
  onProgress?.({ phase: 'write', ratio: 0.9 });

  // Meta is written only after the file is successfully saved/shared (UI).
  const meta: LastPersonalBackupMeta = {
    version: 1,
    backupId: envelope.backupId,
    createdAtIso: envelope.createdAtIso,
    filename,
    byteSize,
    inventory: envelope.inventory,
    ownerId,
  };
  onProgress?.({ phase: 'done', ratio: 1 });

  return { envelope, fileText, filename, byteSize, meta };
}
