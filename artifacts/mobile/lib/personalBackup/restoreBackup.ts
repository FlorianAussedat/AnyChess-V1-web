import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import {
  docsAreEmpty,
  docsEqual,
  readSyncableDocs,
  writeSyncableDocs,
} from '../cloud/accountSpace.ts';
import { verifiedBackup } from '../cloud/verifiedBackup.ts';
import { cloudSyncEngine } from '../cloud/cloudStore.ts';
import { decodeAndValidateBackup } from './format.ts';
import { docsIntegrityDigest, utf8ByteLength } from './integrity.ts';
import { reloadStoresAfterPersonalRestore } from './reloadAfterRestore.ts';
import { validateBackupBusinessDocs } from './validateBusiness.ts';
import {
  clearPersistedCloudHold,
  clearRestoreJournal,
  clearStagingDocs,
  readSafetyBackupDocs,
  readStagingDocs,
  writePersistedCloudHold,
  writeRestoreJournal,
  writeStagingDocs,
} from './restoreJournal.ts';
import type {
  BackupPreview,
  BackupRestoreProgress,
  BackupValidationIssue,
  PersonalRestoreJournal,
  RestoreReport,
} from './types.ts';

export type PersonalBackupSyncControl = {
  beginHold: () => void;
  /** Await in-flight sync then hold. */
  quiesce?: () => Promise<void>;
  releaseHold: () => void;
  currentOwnerId: () => Promise<string>;
  isHeld?: () => boolean;
};

async function validateRawBackup(
  raw: string,
): Promise<
  | { ok: true; envelope: BackupPreview['envelope']; byteSize: number }
  | { ok: false; reason: BackupValidationIssue; detail?: string }
> {
  const decoded = await decodeAndValidateBackup(raw);
  if (!decoded.ok) {
    return { ok: false, reason: decoded.issue, detail: decoded.detail };
  }
  const business = validateBackupBusinessDocs(decoded.envelope);
  if (!business.ok) {
    return { ok: false, reason: business.issue, detail: business.detail };
  }
  return {
    ok: true,
    envelope: decoded.envelope,
    byteSize: utf8ByteLength(raw),
  };
}

export async function previewPersonalBackup(
  raw: string,
  currentOwnerId: string,
): Promise<
  | { ok: true; preview: BackupPreview }
  | { ok: false; reason: BackupValidationIssue; detail?: string }
> {
  const validated = await validateRawBackup(raw);
  if (!validated.ok) {
    return { ok: false, reason: validated.reason, detail: validated.detail };
  }
  const accountMismatch =
    validated.envelope.accountScope.ownerId !== currentOwnerId;
  return {
    ok: true,
    preview: {
      envelope: validated.envelope,
      byteSize: validated.byteSize,
      accountMismatch,
      currentOwnerId,
    },
  };
}

async function writeDocsSequentially(
  storage: KeyValueStorage,
  docs: Record<string, string | null>,
  opts?: { failAfterWrites?: number },
): Promise<void> {
  if (opts?.failAfterWrites == null) {
    await writeSyncableDocs(storage, docs);
    return;
  }
  const keys = Object.keys(docs).sort();
  let written = 0;
  for (const key of keys) {
    if (written >= opts.failAfterWrites) {
      throw new Error('simulated_partial_write_failure');
    }
    const value = docs[key];
    if (storage.updateItem) {
      await storage.updateItem(key, () => value ?? null, 'cloud');
    } else if (value == null) {
      await storage.removeItem(key);
    } else {
      await storage.setItem(key, value);
    }
    written += 1;
  }
  // Also clear extended keys present locally but absent from docs — mirror writeSyncableDocs.
  await writeSyncableDocs(storage, docs);
}

/**
 * Full replace restore with mandatory verified safety copy, durable journal,
 * staging, post-write verification, and crash recovery.
 */
export async function restorePersonalBackup(input: {
  raw: string;
  storage?: KeyValueStorage;
  /** Required when preview.accountMismatch. */
  acceptAccountMismatch?: boolean;
  /** Abort if owner changes mid-flight. */
  expectedOwnerId?: string;
  onProgress?: (p: BackupRestoreProgress) => void;
  syncControl?: PersonalBackupSyncControl;
  /** Simulate apply failure after safety backup (tests). */
  failAfterSafety?: boolean;
  /** Fail after N live key writes during commit (tests). */
  failAfterWrites?: number;
}): Promise<RestoreReport> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const onProgress = input.onProgress;
  onProgress?.({ phase: 'validate', ratio: 0.05 });

  const syncControl: PersonalBackupSyncControl = input.syncControl ?? {
    beginHold: () => cloudSyncEngine.beginPersonalBackupHold(),
    quiesce: () => cloudSyncEngine.quiesceForPersonalBackup(),
    releaseHold: () => cloudSyncEngine.releasePersonalBackupHold(),
    currentOwnerId: async () =>
      (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID,
    isHeld: () => cloudSyncEngine.isPersonalBackupHold(),
  };

  const ownerBefore = await syncControl.currentOwnerId();
  if (
    input.expectedOwnerId != null &&
    input.expectedOwnerId !== ownerBefore
  ) {
    return {
      ok: false,
      reason: 'account-changed',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }

  const previewed = await previewPersonalBackup(input.raw, ownerBefore);
  if (!previewed.ok) {
    return {
      ok: false,
      reason: previewed.reason,
      detail: previewed.detail,
      rolledBack: false,
      safetyBackupKey: null,
    };
  }
  const { preview } = previewed;
  onProgress?.({ phase: 'preview', ratio: 0.12 });

  if (preview.accountMismatch && !input.acceptAccountMismatch) {
    return {
      ok: false,
      reason: 'account-mismatch',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }

  // Quiesce in-flight sync before mutating anything.
  if (syncControl.quiesce) {
    await syncControl.quiesce();
  } else {
    syncControl.beginHold();
  }

  let safetyBackupKey: string | null = null;
  let previousDocs: Record<string, string | null> | null = null;
  let succeeded = false;
  let keepHoldForever = false;
  let journal: PersonalRestoreJournal | null = null;

  const persistHold = async (
    reason: 'restore' | 'restore-interrupted' | 'rollback-failed',
  ) => {
    await writePersistedCloudHold(storage, {
      version: 1,
      ownerId: ownerBefore,
      reason,
      sinceIso: new Date().toISOString(),
      safetyBackupKey,
      backupId: preview.envelope.backupId,
    });
    syncControl.beginHold();
  };

  try {
    onProgress?.({ phase: 'safety', ratio: 0.25 });
    previousDocs = await readSyncableDocs(storage);
    const previousEmpty = docsAreEmpty(previousDocs);

    if (!previousEmpty) {
      try {
        safetyBackupKey = await verifiedBackup(
          storage,
          ownerBefore,
          previousDocs,
        );
        const roundTrip = await readSafetyBackupDocs(storage, safetyBackupKey);
        if (!roundTrip || !docsEqual(roundTrip, previousDocs)) {
          throw new Error('safety_verify_failed');
        }
      } catch (e) {
        await clearPersistedCloudHold(storage);
        syncControl.releaseHold();
        return {
          ok: false,
          reason: 'safety-failed',
          detail: e instanceof Error ? e.message : String(e),
          rolledBack: false,
          safetyBackupKey: null,
        };
      }
    } else {
      // Empty workspace: still try a verified empty copy when possible, but
      // do not block restore if there is nothing to lose.
      try {
        safetyBackupKey = await verifiedBackup(
          storage,
          ownerBefore,
          previousDocs,
        );
      } catch {
        safetyBackupKey = null;
      }
    }

    await persistHold('restore');

    const previousDocsDigest = await docsIntegrityDigest(previousDocs);
    const targetDocsDigest = await docsIntegrityDigest(preview.envelope.docs);

    journal = {
      version: 1,
      phase: 'safety',
      ownerId: ownerBefore,
      backupId: preview.envelope.backupId,
      safetyBackupKey,
      previousDocsDigest,
      targetDocsDigest,
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    };
    await writeRestoreJournal(storage, journal);

    if (input.failAfterSafety) {
      throw new Error('simulated_apply_failure');
    }

    const ownerMid = await syncControl.currentOwnerId();
    if (ownerMid !== ownerBefore) {
      await clearRestoreJournal(storage);
      await clearStagingDocs(storage);
      await clearPersistedCloudHold(storage);
      syncControl.releaseHold();
      return {
        ok: false,
        reason: 'account-changed',
        rolledBack: false,
        safetyBackupKey,
      };
    }

    onProgress?.({ phase: 'stage', ratio: 0.4 });
    await writeStagingDocs(storage, preview.envelope.docs);
    const staged = await readStagingDocs(storage);
    if (!staged || !docsEqual(staged, preview.envelope.docs)) {
      throw new Error('staging_verify_failed');
    }
    journal = { ...journal, phase: 'staged' };
    await writeRestoreJournal(storage, journal);

    onProgress?.({ phase: 'apply', ratio: 0.55 });
    journal = { ...journal, phase: 'committing' };
    await writeRestoreJournal(storage, journal);

    await writeDocsSequentially(storage, preview.envelope.docs, {
      failAfterWrites: input.failAfterWrites,
    });

    journal = { ...journal, phase: 'verifying' };
    await writeRestoreJournal(storage, journal);

    const live = await readSyncableDocs(storage);
    if (!docsEqual(live, preview.envelope.docs)) {
      throw new Error('post_apply_verify_failed');
    }

    onProgress?.({ phase: 'reload', ratio: 0.85 });
    journal = { ...journal, phase: 'reloading' };
    await writeRestoreJournal(storage, journal);

    await reloadStoresAfterPersonalRestore(storage);
    await clearStagingDocs(storage);

    journal = { ...journal, phase: 'completed' };
    await writeRestoreJournal(storage, journal);
    await clearRestoreJournal(storage);

    // Keep cloud hold until explicit user action (lot 10 guided resume).
    await persistHold('restore');
    keepHoldForever = true;
    succeeded = true;
    onProgress?.({ phase: 'done', ratio: 1 });

    return {
      ok: true,
      backupId: preview.envelope.backupId,
      safetyBackupKey,
      inventory: preview.envelope.inventory,
      restoredDocKeys: Object.keys(preview.envelope.docs).length,
      rolledBack: false,
    };
  } catch (e) {
    let rolledBack = false;
    keepHoldForever = true;
    if (journal) {
      await writeRestoreJournal(storage, {
        ...journal,
        phase: 'rolling_back',
        safetyBackupKey,
      });
    }

    const rollbackDocs =
      (safetyBackupKey
        ? await readSafetyBackupDocs(storage, safetyBackupKey)
        : null) ?? previousDocs;

    if (rollbackDocs) {
      try {
        await writeSyncableDocs(storage, rollbackDocs);
        const live = await readSyncableDocs(storage);
        if (!docsEqual(live, rollbackDocs)) {
          throw new Error('rollback_verify_failed');
        }
        try {
          await reloadStoresAfterPersonalRestore(storage);
        } catch {
          /* keep hold; data restored */
        }
        rolledBack = true;
        await clearStagingDocs(storage);
        await clearRestoreJournal(storage);
        await persistHold('restore-interrupted');
      } catch {
        await persistHold('rollback-failed');
        return {
          ok: false,
          reason: 'rollback-failed',
          detail: e instanceof Error ? e.message : String(e),
          rolledBack: false,
          safetyBackupKey,
        };
      }
    } else {
      await persistHold('rollback-failed');
      return {
        ok: false,
        reason: 'rollback-failed',
        detail: e instanceof Error ? e.message : String(e),
        rolledBack: false,
        safetyBackupKey,
      };
    }

    return {
      ok: false,
      reason: 'apply-failed',
      detail: e instanceof Error ? e.message : String(e),
      rolledBack,
      safetyBackupKey,
    };
  } finally {
    // Success or failed-with-rollback: hold stays until explicit release
    // (or rollback-failed). Only pre-mutation aborts release earlier.
    if (!succeeded && !keepHoldForever) {
      syncControl.releaseHold();
      await clearPersistedCloudHold(storage);
    }
  }
}

/** Explicit resume after a successful restore (lot 10 will refine). */
export async function releasePersonalBackupSyncHold(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<void> {
  cloudSyncEngine.releasePersonalBackupHold();
  await clearPersistedCloudHold(storage);
}
