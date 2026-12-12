/**
 * Durable personal-restore journal + persisted cloud hold.
 * Survives forced process death; recovered at app boot.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import {
  docsEqual,
  readSyncableDocs,
  writeSyncableDocs,
} from '../cloud/accountSpace.ts';
import { docsIntegrityDigest } from './integrity.ts';
import type {
  KeepLocalReplaceIntent,
  PersonalCloudHoldRecord,
  PersonalRestoreJournal,
} from './types.ts';

export const PERSONAL_RESTORE_JOURNAL_KEY =
  'anychess.personalBackup.restoreJournal.v1';
export const PERSONAL_RESTORE_STAGING_KEY =
  'anychess.personalBackup.stagingDocs.v1';
export const PERSONAL_CLOUD_HOLD_KEY =
  'anychess.personalBackup.cloudHold.v1';
export const KEEP_LOCAL_REPLACE_INTENT_KEY =
  'anychess.personalBackup.keepLocalReplaceIntent.v1';

export async function readRestoreJournal(
  storage: KeyValueStorage,
): Promise<PersonalRestoreJournal | null> {
  const raw = await storage.getItem(PERSONAL_RESTORE_JOURNAL_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersonalRestoreJournal;
    if (parsed?.version !== 1 || typeof parsed.phase !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeRestoreJournal(
  storage: KeyValueStorage,
  journal: PersonalRestoreJournal,
): Promise<void> {
  await storage.setItem(PERSONAL_RESTORE_JOURNAL_KEY, JSON.stringify(journal));
}

export async function clearRestoreJournal(
  storage: KeyValueStorage,
): Promise<void> {
  await storage.removeItem(PERSONAL_RESTORE_JOURNAL_KEY);
}

export async function writeStagingDocs(
  storage: KeyValueStorage,
  docs: Record<string, string | null>,
): Promise<void> {
  await storage.setItem(
    PERSONAL_RESTORE_STAGING_KEY,
    JSON.stringify({ version: 1, docs }),
  );
}

export async function readStagingDocs(
  storage: KeyValueStorage,
): Promise<Record<string, string | null> | null> {
  const raw = await storage.getItem(PERSONAL_RESTORE_STAGING_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      version?: number;
      docs?: Record<string, string | null>;
    };
    if (
      parsed?.version !== 1 ||
      !parsed.docs ||
      typeof parsed.docs !== 'object' ||
      Array.isArray(parsed.docs)
    ) {
      return null;
    }
    return parsed.docs;
  } catch {
    return null;
  }
}

export async function clearStagingDocs(
  storage: KeyValueStorage,
): Promise<void> {
  await storage.removeItem(PERSONAL_RESTORE_STAGING_KEY);
}

export async function readPersistedCloudHold(
  storage: KeyValueStorage,
): Promise<PersonalCloudHoldRecord | null> {
  const raw = await storage.getItem(PERSONAL_CLOUD_HOLD_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersonalCloudHoldRecord;
    if (parsed?.version !== 1 || typeof parsed.ownerId !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writePersistedCloudHold(
  storage: KeyValueStorage,
  record: PersonalCloudHoldRecord,
): Promise<void> {
  await storage.setItem(PERSONAL_CLOUD_HOLD_KEY, JSON.stringify(record));
}

export async function clearPersistedCloudHold(
  storage: KeyValueStorage,
): Promise<void> {
  await storage.removeItem(PERSONAL_CLOUD_HOLD_KEY);
}

export async function readKeepLocalReplaceIntent(
  storage: KeyValueStorage,
): Promise<KeepLocalReplaceIntent | null> {
  const raw = await storage.getItem(KEEP_LOCAL_REPLACE_INTENT_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as KeepLocalReplaceIntent;
    if (
      parsed?.version !== 1 ||
      typeof parsed.ownerId !== 'string' ||
      typeof parsed.expectedGeneration !== 'number' ||
      typeof parsed.newGeneration !== 'number' ||
      typeof parsed.token !== 'string' ||
      typeof parsed.generationPayload !== 'string' ||
      typeof parsed.docsDigest !== 'string' ||
      typeof parsed.createdAtIso !== 'string' ||
      (parsed.scoreDigest != null && typeof parsed.scoreDigest !== 'string')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function writeKeepLocalReplaceIntent(
  storage: KeyValueStorage,
  intent: KeepLocalReplaceIntent,
): Promise<void> {
  await storage.setItem(KEEP_LOCAL_REPLACE_INTENT_KEY, JSON.stringify(intent));
}

export async function clearKeepLocalReplaceIntent(
  storage: KeyValueStorage,
): Promise<void> {
  await storage.removeItem(KEEP_LOCAL_REPLACE_INTENT_KEY);
}

/** True when journal/recovery must block hold release and normal sync resume. */
export async function hasUnresolvedPersonalBackupRecovery(
  storage: KeyValueStorage,
): Promise<boolean> {
  const journal = await readRestoreJournal(storage);
  if (journal && (journal.phase !== 'completed' || journal.scoreRestoreId)) return true;
  const hold = await readPersistedCloudHold(storage);
  return hold?.reason === 'rollback-failed';
}

export type SafetyBackupReadResult =
  | {
      ok: true;
      ownerId: string;
      docs: Record<string, string | null>;
    }
  | { ok: false; reason: 'missing' | 'corrupt' | 'owner-mismatch' | 'digest-mismatch' };

/**
 * Load docs from a verifiedBackup key with owner + optional digest checks.
 * Never apply a safety copy belonging to another account onto the active space.
 */
export async function readSafetyBackupDocs(
  storage: KeyValueStorage,
  safetyBackupKey: string,
  opts?: {
    expectedOwnerId?: string;
    expectedDocsDigest?: string;
  },
): Promise<SafetyBackupReadResult> {
  const raw = await storage.getItem(safetyBackupKey);
  if (!raw) return { ok: false, reason: 'missing' };
  try {
    const copy = JSON.parse(raw) as {
      ownerId?: string;
      docs?: Record<string, string | null>;
    };
    if (
      typeof copy.ownerId !== 'string' ||
      !copy.ownerId ||
      !copy.docs ||
      typeof copy.docs !== 'object' ||
      Array.isArray(copy.docs)
    ) {
      return { ok: false, reason: 'corrupt' };
    }
    if (
      Object.values(copy.docs).some(
        (value) => value !== null && typeof value !== 'string',
      )
    ) {
      return { ok: false, reason: 'corrupt' };
    }
    if (
      opts?.expectedOwnerId != null &&
      copy.ownerId !== opts.expectedOwnerId
    ) {
      return { ok: false, reason: 'owner-mismatch' };
    }
    if (opts?.expectedDocsDigest != null) {
      const digest = await docsIntegrityDigest(copy.docs);
      if (digest !== opts.expectedDocsDigest) {
        return { ok: false, reason: 'digest-mismatch' };
      }
    }
    return { ok: true, ownerId: copy.ownerId, docs: copy.docs };
  } catch {
    return { ok: false, reason: 'corrupt' };
  }
}

export type ResumeRestoreResult = {
  recovered: boolean;
  action:
    | 'none'
    | 'hold-only'
    | 'cleared-completed'
    | 'aborted-pre-commit'
    | 'rolled-back-to-safety'
    | 'finished-reload'
    | 'rollback-failed'
    | 'owner-mismatch';
  safetyBackupKey: string | null;
  holdKept: boolean;
};

async function currentOwnerId(storage: KeyValueStorage): Promise<string> {
  return (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
}

async function restorePriorOrKeepHold(
  storage: KeyValueStorage,
  journal: PersonalRestoreJournal,
  applyHold?: () => void,
): Promise<boolean> {
  if (journal.priorHold) {
    await writePersistedCloudHold(storage, journal.priorHold);
    applyHold?.();
    return true;
  }
  await clearPersistedCloudHold(storage);
  return false;
}

/**
 * Recover after an interrupted restore. Never exposes a half-applied state
 * to callers: either finish reload of target, or roll back to safety.
 */
export async function resumeInterruptedPersonalRestore(
  storage: KeyValueStorage,
  opts?: {
    applyHold?: () => void;
    releaseHold?: () => void;
    reload?: (storage: KeyValueStorage) => Promise<void>;
  },
): Promise<ResumeRestoreResult> {
  const applyHold = opts?.applyHold;
  const releaseHold = opts?.releaseHold;
  const hold = await readPersistedCloudHold(storage);
  const journal = await readRestoreJournal(storage);

  if (hold) {
    applyHold?.();
  }

  if (!journal) {
    return {
      recovered: Boolean(hold),
      action: hold ? 'hold-only' : 'none',
      safetyBackupKey: hold?.safetyBackupKey ?? null,
      holdKept: Boolean(hold),
    };
  }

  applyHold?.();

  const activeOwner = await currentOwnerId(storage);
  if (activeOwner !== journal.ownerId) {
    // Never apply another account's safety onto the active space.
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'rollback-failed',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: journal.safetyBackupKey,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'owner-mismatch',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  }

  if (journal.phase === 'completed') {
    if (journal.scoreRestoreId) {
      const { commitScoreRestore } = await import('../openingScore/store.ts');
      await commitScoreRestore(journal.ownerId, journal.scoreRestoreId, journal.scoreRestoreGeneration);
    }
    await clearStagingDocs(storage);
    await clearRestoreJournal(storage);
    return {
      recovered: true,
      action: 'cleared-completed',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  }

  if (journal.phase === 'safety' || journal.phase === 'staged') {
    await clearStagingDocs(storage);
    await clearRestoreJournal(storage);
    const kept = await restorePriorOrKeepHold(storage, journal, applyHold);
    if (!kept) releaseHold?.();
    return {
      recovered: true,
      action: 'aborted-pre-commit',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: kept,
    };
  }

  // Docs already match the target: finish forward (including v2 score commit).
  // Do not roll back a verified document apply just because scoreRestoreId is set.
  if (journal.phase === 'reloading') {
    const live = await readSyncableDocs(storage);
    const liveDigest = await docsIntegrityDigest(live);
    if (liveDigest === journal.targetDocsDigest) {
      try {
        if (opts?.reload) await opts.reload(storage);
        if (journal.scoreRestoreId) {
          const { commitScoreRestore } = await import('../openingScore/store.ts');
          await commitScoreRestore(
            journal.ownerId,
            journal.scoreRestoreId,
            journal.scoreRestoreGeneration,
          );
        }
        await clearStagingDocs(storage);
        await writeRestoreJournal(storage, {
          ...journal,
          phase: 'completed',
        });
        await clearRestoreJournal(storage);
        return {
          recovered: true,
          action: 'finished-reload',
          safetyBackupKey: journal.safetyBackupKey,
          holdKept: true,
        };
      } catch {
        // Score commit or reload may still be retried while docs stay verified.
        return {
          recovered: true,
          action: 'finished-reload',
          safetyBackupKey: journal.safetyBackupKey,
          holdKept: true,
        };
      }
    }
  }

  // committing | verifying | rolling_back | inconsistent reloading → safety
  await writeRestoreJournal(storage, { ...journal, phase: 'rolling_back' });
  if (!journal.safetyBackupKey) {
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'rollback-failed',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: null,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'rollback-failed',
      safetyBackupKey: null,
      holdKept: true,
    };
  }

  const ownerAgain = await currentOwnerId(storage);
  if (ownerAgain !== journal.ownerId) {
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'rollback-failed',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: journal.safetyBackupKey,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'owner-mismatch',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  }

  const safety = await readSafetyBackupDocs(storage, journal.safetyBackupKey, {
    expectedOwnerId: journal.ownerId,
    expectedDocsDigest: journal.previousDocsDigest,
  });
  if (!safety.ok) {
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'rollback-failed',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: journal.safetyBackupKey,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'rollback-failed',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  }

  try {
    await writeSyncableDocs(storage, safety.docs);
    const live = await readSyncableDocs(storage);
    if (!docsEqual(live, safety.docs)) {
      throw new Error('rollback_verify_failed');
    }
    if (opts?.reload) await opts.reload(storage);
    await clearStagingDocs(storage);
    await clearRestoreJournal(storage);
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'restore-interrupted',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: journal.safetyBackupKey,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'rolled-back-to-safety',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  } catch {
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: journal.ownerId,
      reason: 'rollback-failed',
      sinceIso: new Date().toISOString(),
      safetyBackupKey: journal.safetyBackupKey,
      backupId: journal.backupId,
    });
    applyHold?.();
    return {
      recovered: true,
      action: 'rollback-failed',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: true,
    };
  }
}
