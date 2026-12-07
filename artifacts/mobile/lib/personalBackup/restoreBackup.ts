import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
} from '../cloud/syncableKeys.ts';
import {
  readSyncableDocs,
  writeSyncableDocs,
} from '../cloud/accountSpace.ts';
import { verifiedBackup } from '../cloud/verifiedBackup.ts';
import { cloudSyncEngine } from '../cloud/cloudStore.ts';
import { decodeAndValidateBackup } from './format.ts';
import { reloadStoresAfterPersonalRestore } from './reloadAfterRestore.ts';
import type {
  BackupPreview,
  BackupRestoreProgress,
  BackupValidationIssue,
  RestoreReport,
} from './types.ts';

export function previewPersonalBackup(
  raw: string,
  currentOwnerId: string,
):
  | { ok: true; preview: BackupPreview }
  | { ok: false; reason: BackupValidationIssue; detail?: string } {
  const decoded = decodeAndValidateBackup(raw);
  if (!decoded.ok) {
    return { ok: false, reason: decoded.issue, detail: decoded.detail };
  }
  const accountMismatch =
    decoded.envelope.accountScope.ownerId !== currentOwnerId;
  return {
    ok: true,
    preview: {
      envelope: decoded.envelope,
      byteSize: raw.length,
      accountMismatch,
      currentOwnerId,
    },
  };
}

/**
 * Full replace restore with safety copy + rollback.
 * Does not merge histories. Caller must obtain explicit user confirmation
 * (and explicit accept when accountMismatch).
 */
export async function restorePersonalBackup(input: {
  raw: string;
  storage?: KeyValueStorage;
  /** Required when preview.accountMismatch. */
  acceptAccountMismatch?: boolean;
  /** Abort if owner changes mid-flight. */
  expectedOwnerId?: string;
  onProgress?: (p: BackupRestoreProgress) => void;
  /** Injected for tests — default uses cloudSyncEngine hold APIs. */
  syncControl?: {
    beginHold: () => void;
    releaseHold: () => void;
    currentOwnerId: () => Promise<string>;
  };
  /** Simulate apply failure after safety backup (tests). */
  failAfterSafety?: boolean;
}): Promise<RestoreReport> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const onProgress = input.onProgress;
  onProgress?.({ phase: 'validate', ratio: 0.05 });

  const syncControl = input.syncControl ?? {
    beginHold: () => cloudSyncEngine.beginPersonalBackupHold(),
    releaseHold: () => cloudSyncEngine.releasePersonalBackupHold(),
    currentOwnerId: async () =>
      (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID,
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

  const previewed = previewPersonalBackup(input.raw, ownerBefore);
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
  onProgress?.({ phase: 'preview', ratio: 0.15 });

  if (preview.accountMismatch && !input.acceptAccountMismatch) {
    return {
      ok: false,
      reason: 'account-mismatch',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }

  syncControl.beginHold();
  let safetyBackupKey: string | null = null;
  let previousDocs: Record<string, string | null> | null = null;
  let succeeded = false;

  try {
    onProgress?.({ phase: 'safety', ratio: 0.3 });
    previousDocs = await readSyncableDocs(storage);
    try {
      safetyBackupKey = await verifiedBackup(
        storage,
        ownerBefore,
        previousDocs,
      );
    } catch {
      // Proceed with in-memory previousDocs for rollback even if cloud copy fails.
      safetyBackupKey = null;
    }

    if (input.failAfterSafety) {
      throw new Error('simulated_apply_failure');
    }

    const ownerMid = await syncControl.currentOwnerId();
    if (ownerMid !== ownerBefore) {
      return {
        ok: false,
        reason: 'account-changed',
        rolledBack: false,
        safetyBackupKey,
      };
    }

    onProgress?.({ phase: 'apply', ratio: 0.55 });
    // Full replace: write backup docs; writeSyncableDocs clears local-only
    // extended keys absent from the envelope by removing nulls.
    await writeSyncableDocs(storage, preview.envelope.docs);

    onProgress?.({ phase: 'reload', ratio: 0.85 });
    await reloadStoresAfterPersonalRestore(storage);
    onProgress?.({ phase: 'done', ratio: 1 });
    succeeded = true;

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
    if (previousDocs) {
      try {
        await writeSyncableDocs(storage, previousDocs);
        await reloadStoresAfterPersonalRestore(storage);
        rolledBack = true;
      } catch {
        return {
          ok: false,
          reason: 'rollback-failed',
          detail: e instanceof Error ? e.message : String(e),
          rolledBack: false,
          safetyBackupKey,
        };
      }
    }
    return {
      ok: false,
      reason: 'apply-failed',
      detail: e instanceof Error ? e.message : String(e),
      rolledBack,
      safetyBackupKey,
    };
  } finally {
    // Success: keep hold so cloud cannot silently push/pull until lot 10 UX.
    // Failure: release so normal sync may resume.
    if (!succeeded) syncControl.releaseHold();
  }
}

/** Explicit resume after a successful restore (lot 10 will refine). */
export function releasePersonalBackupSyncHold(): void {
  cloudSyncEngine.releasePersonalBackupHold();
}
