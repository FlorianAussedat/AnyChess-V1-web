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
import { cloudOperationCoordinator } from '../cloud/operationCoordinator.ts';
import { decodeAndValidateBackup } from './format.ts';
import { docsIntegrityDigest, sha256Hex, utf8ByteLength } from './integrity.ts';
import { reloadStoresAfterPersonalRestore } from './reloadAfterRestore.ts';
import { validateBackupBusinessDocs } from './validateBusiness.ts';
import {
  clearPersistedCloudHold,
  clearRestoreJournal,
  clearStagingDocs,
  hasUnresolvedPersonalBackupRecovery,
  readPersistedCloudHold,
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
  PersonalCloudHoldRecord,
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

export function isPersonalRestoreInFlight(): boolean {
  return cloudOperationCoordinator.hasLockKind('personal-restore');
}

async function validateRawBackup(
  raw: string,
): Promise<
  | { ok: true; envelope: BackupPreview['envelope']; byteSize: number }
  | { ok: false; reason: BackupValidationIssue; detail?: string }
> {
  // Historical vc32 files have no scope digest. Explicit restore may read them,
  // then still requires the envelope owner to match the importing account.
  const decoded = await decodeAndValidateBackup(raw, { allowLegacyUnauthenticated: true });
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
  opts?: {
    failAfterWrites?: number;
    assertOwner?: () => Promise<void>;
  },
): Promise<void> {
  if (opts?.failAfterWrites == null) {
    await opts?.assertOwner?.();
    await writeSyncableDocs(storage, docs);
    await opts?.assertOwner?.();
    return;
  }
  const keys = Object.keys(docs).sort();
  let written = 0;
  for (const key of keys) {
    if (written >= opts.failAfterWrites) {
      throw new Error('simulated_partial_write_failure');
    }
    await opts?.assertOwner?.();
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
  await writeSyncableDocs(storage, docs);
}

async function assertSameOwner(
  syncControl: PersonalBackupSyncControl,
  expected: string,
  assertCoordinatorOwner?: () => void | Promise<void>,
): Promise<void> {
  await assertCoordinatorOwner?.();
  const now = await syncControl.currentOwnerId();
  if (now !== expected) {
    throw new Error('account_changed');
  }
}

async function restorePriorHold(
  storage: KeyValueStorage,
  syncControl: PersonalBackupSyncControl,
  priorHold: PersonalCloudHoldRecord | null | undefined,
): Promise<void> {
  if (priorHold) {
    await writePersistedCloudHold(storage, priorHold);
    syncControl.beginHold();
  } else {
    await clearPersistedCloudHold(storage);
    syncControl.releaseHold();
  }
}

/**
 * Full replace restore with mandatory verified safety copy, durable journal,
 * staging, post-write verification, and crash recovery.
 */
/**
 * Published SQLite rehearsal cannot admit legacy multi-document restore.
 * Route through prepareWorkspaceRestore + resumeWorkspaceRestore, then rebind
 * the product rehearsal session so screens see the new generation.
 */
export async function restorePersonalBackup(...args: Parameters<typeof restorePersonalBackupAdmitted>) {
  const storage = args[0]?.storage ?? defaultKeyValueStorage;
  const action = () => restorePersonalBackupAdmitted(...args);
  if (!storage.withLibraryDocuments) return action();
  try {
    return await storage.withLibraryDocuments(action);
  } catch (error) {
    const { isPersonalBackupAdmissionSuspended } = await import('./backupFailure.ts');
    // Match admission across CloudOperationError wrappers (cause chain).
    if (!isPersonalBackupAdmissionSuspended(error)) throw error;
    const input = args[0];
    if (!input?.raw) throw error;
    const { getProductRehearsalPort, clearProductRehearsalSession, ensureProductRehearsalSession } =
      await import('../gameLibrary/sqlite/productRehearsalSession.ts');
    const { getPreviewPublishedPort, clearPreviewPublishedSession } = await import(
      '../gameLibrary/sqlite/previewPublishedSession.ts'
    );
    const rehearsalPort = getProductRehearsalPort();
    const previewPort = rehearsalPort ? null : getPreviewPublishedPort();
    const port = rehearsalPort ?? previewPort;
    if (!port) {
      throw Object.assign(new Error('library_published_backup_requires_workspace_port'), {
        code: 'library_published_backup_requires_workspace_port',
        cause: error,
      });
    }
    input.onProgress?.({ phase: 'safety', ratio: 0.2 });
    const { workspaceBackup, prepareWorkspaceRestore, resumeWorkspaceRestore } = await import(
      '../gameLibrary/sqlite/workspaceRecovery.ts'
    );
    const safety = await workspaceBackup(port);
    input.onProgress?.({ phase: 'validate', ratio: 0.4 });
    await prepareWorkspaceRestore(port, input.raw, safety);
    input.onProgress?.({ phase: 'apply', ratio: 0.6 });
    if (rehearsalPort) clearProductRehearsalSession();
    else clearPreviewPublishedSession();
    let result: { generation: number; verified: boolean };
    try {
      result = await resumeWorkspaceRestore(port);
    } catch (applyError) {
      const { recoverWorkspaceRestore } = await import(
        '../gameLibrary/sqlite/workspaceRecovery.ts'
      );
      let recovery: Awaited<ReturnType<typeof recoverWorkspaceRestore>> | null = null;
      try {
        recovery = await recoverWorkspaceRestore(port);
      } catch {
        recovery = null;
      }
      if (recovery?.outcome === 'resumed') {
        result = { generation: recovery.generation, verified: recovery.verified };
      } else {
        throw Object.assign(
          applyError instanceof Error ? applyError : new Error(String(applyError)),
          { restoreRecovery: recovery },
        );
      }
    }
    input.onProgress?.({ phase: 'reload', ratio: 0.85 });
    if (rehearsalPort) await ensureProductRehearsalSession();
    else {
      const { bindPreviewPublishedLibrary } = await import(
        '../gameLibrary/sqlite/bindPreviewPublishedLibrary.ts'
      );
      await bindPreviewPublishedLibrary(port);
    }
    const previewed = await previewPersonalBackup(input.raw, port.owner);
    if (!previewed.ok) {
      return {
        ok: false as const,
        reason: 'verify-failed' as const,
        detail: 'workspace_restore_preview_failed',
        rolledBack: false,
        safetyBackupKey: null,
      };
    }
    input.onProgress?.({ phase: 'reload', ratio: 1 });
    return {
      ok: true as const,
      backupId: previewed.preview.envelope.backupId,
      safetyBackupKey: null,
      inventory: previewed.preview.envelope.inventory,
      restoredDocKeys: Object.keys(previewed.preview.envelope.docs).length,
      rolledBack: false as const,
      workspaceRestore: {
        generation: result.generation,
        verified: result.verified,
      },
    };
  }
}

async function restorePersonalBackupAdmitted(input: {
  raw: string;
  storage?: KeyValueStorage;
  /** Required when preview.accountMismatch. */
  acceptAccountMismatch?: boolean;
  /** Abort if owner changes mid-flight. */
  expectedOwnerId?: string;
  /** Expected semantic digest from a private cloud v2 snapshot. */
  expectedV2ContentSha256?: string;
  onProgress?: (p: BackupRestoreProgress) => void;
  syncControl?: PersonalBackupSyncControl;
  /** Simulate apply failure after safety backup (tests). */
  failAfterSafety?: boolean;
  /** Set by take-remote after downloading this exact generation. */
  scoreRestoreGeneration?: number;
  /** Fail after N live key writes during commit (tests). */
  failAfterWrites?: number;
  /**
   * When the caller already holds cloudOperationCoordinator (e.g. cloud
   * backup restore), skip the nested exclusive lock.
   */
  skipExclusiveLock?: boolean;
  assertCoordinatorOwner?: () => void | Promise<void>;
}): Promise<RestoreReport> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const ownerGuess =
    input.expectedOwnerId ??
    (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ??
    GUEST_OWNER_ID;
  if (input.skipExclusiveLock) {
    return runRestore({
      ...input,
      expectedOwnerId: input.expectedOwnerId ?? ownerGuess,
      assertCoordinatorOwner: input.assertCoordinatorOwner,
    });
  }
  try {
    return await cloudOperationCoordinator.runExclusive(
      'personal-restore',
      ownerGuess,
      async (assertOwner) =>
        runRestore({
          ...input,
          expectedOwnerId: input.expectedOwnerId ?? ownerGuess,
          assertCoordinatorOwner: assertOwner,
        }),
      { liveStorage: storage },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith('cloud_op_blocked:')) {
      if (
        msg.includes('live-owner-mismatch') ||
        msg.includes('owner-mismatch')
      ) {
        return {
          ok: false,
          reason: 'account-changed',
          detail: msg,
          rolledBack: false,
          safetyBackupKey: null,
        };
      }
      return {
        ok: false,
        reason: 'apply-failed',
        detail: msg.includes('journal') || msg.includes('recovery')
          ? msg
          : 'restore_already_in_flight',
        rolledBack: false,
        safetyBackupKey: null,
      };
    }
    throw e;
  }
}

async function runRestore(input: {
  raw: string;
  storage?: KeyValueStorage;
  acceptAccountMismatch?: boolean;
  expectedOwnerId?: string;
  /** Expected semantic digest from a private cloud v2 snapshot. */
  expectedV2ContentSha256?: string;
  onProgress?: (p: BackupRestoreProgress) => void;
  syncControl?: PersonalBackupSyncControl;
  failAfterSafety?: boolean;
  /** Set by take-remote after downloading this exact generation. */
  scoreRestoreGeneration?: number;
  failAfterWrites?: number;
  assertCoordinatorOwner?: () => void | Promise<void>;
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
  await input.assertCoordinatorOwner?.();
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
  if (preview.envelope.scoreJournal && input.expectedV2ContentSha256 !== undefined) {
    const docsDigest = await docsIntegrityDigest(preview.envelope.docs);
    const digest = await sha256Hex(JSON.stringify([docsDigest, preview.envelope.scoreJournal.digest]));
    if (digest !== input.expectedV2ContentSha256) {
      return { ok: false, reason: 'corrupt', detail: 'cloud-content-digest', rolledBack: false, safetyBackupKey: null };
    }
  }
  onProgress?.({ phase: 'preview', ratio: 0.12 });

  if (preview.accountMismatch && (!input.acceptAccountMismatch || preview.envelope.scoreJournal !== undefined)) {
    return {
      ok: false,
      reason: 'account-mismatch',
      rolledBack: false,
      safetyBackupKey: null,
    };
  }

  const priorHold = await readPersistedCloudHold(storage);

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
    await assertSameOwner(
      syncControl,
      ownerBefore,
      input.assertCoordinatorOwner,
    );
    previousDocs = await readSyncableDocs(storage);
    await assertSameOwner(
      syncControl,
      ownerBefore,
      input.assertCoordinatorOwner,
    );
    const previousEmpty = docsAreEmpty(previousDocs);

    if (!previousEmpty) {
      try {
        await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);
        safetyBackupKey = await verifiedBackup(
          storage,
          ownerBefore,
          previousDocs,
        );
        const previousDocsDigest = await docsIntegrityDigest(previousDocs);
        const roundTrip = await readSafetyBackupDocs(storage, safetyBackupKey, {
          expectedOwnerId: ownerBefore,
          expectedDocsDigest: previousDocsDigest,
        });
        if (!roundTrip.ok || !docsEqual(roundTrip.docs, previousDocs)) {
          throw new Error('safety_verify_failed');
        }
      } catch (e) {
        await restorePriorHold(storage, syncControl, priorHold);
        return {
          ok: false,
          reason: 'safety-failed',
          detail: e instanceof Error ? e.message : String(e),
          rolledBack: false,
          safetyBackupKey: null,
        };
      }
    } else {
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

    const score = preview.envelope.scoreJournal;
    const scoreRestoreId = score ? `${preview.envelope.backupId}:${Date.now()}` : undefined;
    journal = {
      version: 1,
      scoreRestoreId,
      scoreRestoreGeneration: input.scoreRestoreGeneration,
      phase: 'safety',
      ownerId: ownerBefore,
      backupId: preview.envelope.backupId,
      safetyBackupKey,
      previousDocsDigest,
      targetDocsDigest,
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
      priorHold: priorHold ?? null,
    };
    await writeRestoreJournal(storage, journal);

    if (input.failAfterSafety) {
      throw new Error('simulated_apply_failure');
    }

    try {
      await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);
    } catch {
      await clearRestoreJournal(storage);
      await clearStagingDocs(storage);
      await restorePriorHold(storage, syncControl, priorHold);
      return {
        ok: false,
        reason: 'account-changed',
        rolledBack: false,
        safetyBackupKey,
      };
    }

    onProgress?.({ phase: 'stage', ratio: 0.4 });
    if (score && scoreRestoreId) {
      const { stageScoreRestore } = await import('../openingScore/store.ts');
      await stageScoreRestore(ownerBefore, scoreRestoreId, score.events);
    }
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

    // Capture live generation before apply — restore must never lower it.
    const { parseWorkspaceGeneration, WORKSPACE_GENERATION_DOC_KEY, ensureWorkspaceGenerationAtLeast } =
      await import('../cloud/workspaceGeneration.ts');
    const preGen = parseWorkspaceGeneration(
      (await storage.getItem(WORKSPACE_GENERATION_DOC_KEY)) ?? null,
    );

    await writeDocsSequentially(storage, preview.envelope.docs, {
      failAfterWrites: input.failAfterWrites,
      assertOwner: () => assertSameOwner(syncControl, ownerBefore),
    });

    journal = { ...journal, phase: 'verifying' };
    await writeRestoreJournal(storage, journal);
    await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);

    const live = await readSyncableDocs(storage);
    if (!docsEqual(live, preview.envelope.docs)) {
      throw new Error('post_apply_verify_failed');
    }

    // Raise generation floor after verified apply (older backups cannot reduce it).
    await ensureWorkspaceGenerationAtLeast(
      storage,
      ownerBefore,
      preGen?.generation ?? 0,
      'personal-restore-floor',
    );

    onProgress?.({ phase: 'reload', ratio: 0.85 });
    journal = { ...journal, phase: 'reloading' };
    await writeRestoreJournal(storage, journal);

    await reloadStoresAfterPersonalRestore(storage);
    await clearStagingDocs(storage);

    const completed = { ...journal, phase: 'completed' as const };
    await writeRestoreJournal(storage, completed);
    journal = completed;
    if (journal.scoreRestoreId) {
      await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);
      const { commitScoreRestore } = await import('../openingScore/store.ts');
      await commitScoreRestore(ownerBefore, journal.scoreRestoreId, journal.scoreRestoreGeneration);
    }
    await clearRestoreJournal(storage);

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
    const accountChanged =
      e instanceof Error && e.message === 'account_changed';
    let rolledBack = false;
    keepHoldForever = true;
    if (journal?.phase === 'completed' && journal.scoreRestoreId) {
      return { ok: false, reason: 'apply-failed', detail: 'score_restore_recovery_pending',
        rolledBack: false, safetyBackupKey };
    }
    if (journal) {
      await writeRestoreJournal(storage, {
        ...journal,
        phase: 'rolling_back',
        safetyBackupKey,
      });
    }

    try {
      await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);
    } catch {
      await persistHold('rollback-failed');
      return {
        ok: false,
        reason: 'account-changed',
        detail: e instanceof Error ? e.message : String(e),
        rolledBack: false,
        safetyBackupKey,
      };
    }

    let rollbackDocs: Record<string, string | null> | null = null;
    if (safetyBackupKey) {
      const safety = await readSafetyBackupDocs(storage, safetyBackupKey, {
        expectedOwnerId: ownerBefore,
        expectedDocsDigest: journal?.previousDocsDigest,
      });
      if (safety.ok) rollbackDocs = safety.docs;
    }
    if (!rollbackDocs && previousDocs) rollbackDocs = previousDocs;

    if (rollbackDocs) {
      try {
        await assertSameOwner(syncControl, ownerBefore, input.assertCoordinatorOwner);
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
      reason: accountChanged ? 'account-changed' : 'apply-failed',
      detail: e instanceof Error ? e.message : String(e),
      rolledBack,
      safetyBackupKey,
    };
  } finally {
    if (!succeeded && !keepHoldForever) {
      await restorePriorHold(storage, syncControl, priorHold);
    }
  }
}

/**
 * Blind hold release is refused after Lot 10 — guided A/B/C on Mes données
 * must run. Callers should route the user to `/mes-donnees`.
 */
export async function releasePersonalBackupSyncHold(
  storage: KeyValueStorage = defaultKeyValueStorage,
): Promise<
  | { ok: true }
  | { ok: false; reason: 'recovery-unresolved' | 'guided-resume-required' }
> {
  if (await hasUnresolvedPersonalBackupRecovery(storage)) {
    return { ok: false, reason: 'recovery-unresolved' };
  }
  const hold = await readPersistedCloudHold(storage);
  if (hold || cloudSyncEngine.isPersonalBackupHold()) {
    // Do not bypass post-restore A/B/C — even when recovery journals are clear.
    return { ok: false, reason: 'guided-resume-required' };
  }
  cloudSyncEngine.releasePersonalBackupHold();
  await clearPersistedCloudHold(storage);
  return { ok: true };
}
