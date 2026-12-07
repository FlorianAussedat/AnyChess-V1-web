/**
 * Durable personal-restore journal + persisted cloud hold.
 * Survives forced process death; recovered at app boot.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  docsEqual,
  readSyncableDocs,
  writeSyncableDocs,
} from '../cloud/accountSpace.ts';
import { docsIntegrityDigest } from './integrity.ts';
import type {
  PersonalCloudHoldRecord,
  PersonalRestoreJournal,
} from './types.ts';

export const PERSONAL_RESTORE_JOURNAL_KEY =
  'anychess.personalBackup.restoreJournal.v1';
export const PERSONAL_RESTORE_STAGING_KEY =
  'anychess.personalBackup.stagingDocs.v1';
export const PERSONAL_CLOUD_HOLD_KEY =
  'anychess.personalBackup.cloudHold.v1';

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

/** Load docs from a verifiedBackup key (`{ version, ownerId, docs }`). */
export async function readSafetyBackupDocs(
  storage: KeyValueStorage,
  safetyBackupKey: string,
): Promise<Record<string, string | null> | null> {
  const raw = await storage.getItem(safetyBackupKey);
  if (!raw) return null;
  try {
    const copy = JSON.parse(raw) as {
      ownerId?: string;
      docs?: Record<string, string | null>;
    };
    if (
      !copy.docs ||
      typeof copy.docs !== 'object' ||
      Array.isArray(copy.docs)
    ) {
      return null;
    }
    if (
      Object.values(copy.docs).some(
        (value) => value !== null && typeof value !== 'string',
      )
    ) {
      return null;
    }
    return copy.docs;
  } catch {
    return null;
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
    | 'rollback-failed';
  safetyBackupKey: string | null;
  holdKept: boolean;
};

/**
 * Recover after an interrupted restore. Never exposes a half-applied state
 * to callers: either finish reload of target, or roll back to safety.
 */
export async function resumeInterruptedPersonalRestore(
  storage: KeyValueStorage,
  opts?: {
    applyHold?: () => void;
    reload?: (storage: KeyValueStorage) => Promise<void>;
  },
): Promise<ResumeRestoreResult> {
  const applyHold = opts?.applyHold;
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

  if (journal.phase === 'completed') {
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
    // Live docs were never mutated (or only staging was written).
    await clearStagingDocs(storage);
    await clearRestoreJournal(storage);
    await clearPersistedCloudHold(storage);
    return {
      recovered: true,
      action: 'aborted-pre-commit',
      safetyBackupKey: journal.safetyBackupKey,
      holdKept: false,
    };
  }

  if (journal.phase === 'reloading') {
    const live = await readSyncableDocs(storage);
    const liveDigest = await docsIntegrityDigest(live);
    if (liveDigest !== journal.targetDocsDigest) {
      // Target apply did not stick — fall through to safety rollback.
    } else {
      try {
        if (opts?.reload) await opts.reload(storage);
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
        // Keep journal + hold for another boot.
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

  const safetyDocs = await readSafetyBackupDocs(
    storage,
    journal.safetyBackupKey,
  );
  if (!safetyDocs) {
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
    await writeSyncableDocs(storage, safetyDocs);
    const live = await readSyncableDocs(storage);
    if (!docsEqual(live, safetyDocs)) {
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
