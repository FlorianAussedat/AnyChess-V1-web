/**
 * Lot 10 — guided resume after Lot 09 personal restore.
 * Sync stays suspended until the user chooses A / B / C.
 *
 * A — explicit verified remote replace from local (+ workspace generation bump).
 * B — verified local safety, then journaled lot-09 apply of remote; rollback under lock.
 * C — defer; keep hold; stay offline-capable.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { docsEqual, readSyncableDocs } from './accountSpace.ts';
import { buildBackupInventory } from '../personalBackup/inventory.ts';
import { docsIntegrityDigest } from '../personalBackup/integrity.ts';
import {
  clearPersistedCloudHold,
  hasUnresolvedPersonalBackupRecovery,
  readPersistedCloudHold,
} from '../personalBackup/restoreJournal.ts';
import { restorePersonalBackup } from '../personalBackup/restoreBackup.ts';
import { buildEnvelope, encodeBackupFile } from '../personalBackup/format.ts';
import { verifiedBackup } from './verifiedBackup.ts';
import type { BackupInventory } from '../personalBackup/types.ts';
import type { CloudDocument, CloudRemote } from './types.ts';
import { getActiveCloudEngine } from './cloudStore.ts';
import { cloudOperationCoordinator } from './operationCoordinator.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  GUEST_OWNER_ID,
  listExtendedSyncableStorageKeys,
} from './syncableKeys.ts';
import {
  bumpWorkspaceGeneration,
  ensureWorkspaceGenerationAtLeast,
  parseWorkspaceGeneration,
  WORKSPACE_GENERATION_DOC_KEY,
} from './workspaceGeneration.ts';
import { documentPayloadsEqual } from './documentEquality.ts';
import { CloudOperationError } from './diagnostics.ts';

export type PostRestoreSideSummary = {
  ownerId: string;
  inventory: BackupInventory;
  docsDigest: string;
  updatedAtIso: string | null;
  source: 'local' | 'remote';
  workspaceGeneration: number;
};

export type PostRestoreCompareResult =
  | {
      ok: true;
      holdActive: true;
      local: PostRestoreSideSummary;
      remote: PostRestoreSideSummary | null;
      identical: boolean;
    }
  | {
      ok: false;
      reason: 'no-hold' | 'recovery-unresolved' | 'not-signed-in' | 'hold-owner-mismatch';
      detail?: string;
    };

export type PostRestoreDecision = 'keep-local' | 'take-remote' | 'defer';

export type PostRestoreDecisionResult =
  | {
      ok: true;
      decision: PostRestoreDecision;
      syncReleased: boolean;
      workspaceGeneration?: number;
      safetyBackupKey?: string | null;
      remoteSafetyBackupKey?: string | null;
    }
  | {
      ok: false;
      reason: string;
      detail?: string;
    };

function remoteDocsMap(
  docs: CloudDocument[],
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const doc of docs) {
    // Include tombstones as null payloads so deletes reconcile.
    out[doc.docKey] = doc.deletedAt ? null : doc.payload;
  }
  return out;
}

function sideSummary(
  ownerId: string,
  docs: Record<string, string | null>,
  source: 'local' | 'remote',
  updatedAtIso: string | null,
  digest: string,
): PostRestoreSideSummary {
  const gen = parseWorkspaceGeneration(docs[WORKSPACE_GENERATION_DOC_KEY] ?? null);
  return {
    ownerId,
    inventory: buildBackupInventory(docs),
    docsDigest: digest,
    updatedAtIso,
    source,
    workspaceGeneration: gen?.generation ?? 0,
  };
}

export async function comparePostRestoreStates(input?: {
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
}): Promise<PostRestoreCompareResult> {
  const storage = input?.storage ?? defaultKeyValueStorage;
  if (await hasUnresolvedPersonalBackupRecovery(storage)) {
    return { ok: false, reason: 'recovery-unresolved' };
  }
  const hold = await readPersistedCloudHold(storage);
  if (!hold) return { ok: false, reason: 'no-hold' };

  const localDocs = await readSyncableDocs(storage);
  const localOwner =
    (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  if (hold.ownerId && hold.ownerId !== localOwner) {
    return {
      ok: false,
      reason: 'hold-owner-mismatch',
      detail: `${hold.ownerId}->${localOwner}`,
    };
  }
  const localDigest = await docsIntegrityDigest(localDocs);
  const local = sideSummary(
    localOwner,
    localDocs,
    'local',
    new Date().toISOString(),
    localDigest,
  );

  const userId = input?.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  const remoteApi = input?.remote;
  if (!userId || !remoteApi) {
    return {
      ok: true,
      holdActive: true,
      local,
      remote: null,
      identical: false,
    };
  }

  const remoteList = await remoteApi.listDocuments(userId);
  const keys = await listExtendedSyncableStorageKeys(
    storage,
    remoteList.map((d) => d.docKey),
  );
  const remoteDocs = remoteDocsMap(remoteList);
  for (const key of keys) {
    if (!(key in remoteDocs)) remoteDocs[key] = null;
  }
  const remoteDigest = await docsIntegrityDigest(remoteDocs);
  const remote = sideSummary(
    userId,
    remoteDocs,
    'remote',
    remoteList
      .map((d) => d.updatedAt)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null,
    remoteDigest,
  );

  return {
    ok: true,
    holdActive: true,
    local,
    remote,
    identical: docsEqual(localDocs, remoteDocs),
  };
}

async function upsertWithConflictRetry(
  remote: CloudRemote,
  userId: string,
  docKey: string,
  payload: string | null,
  deletedAt: string | null,
  expectedRevision: number,
  assertOwner: () => Promise<void> | void,
): Promise<number> {
  await assertOwner();
  try {
    await remote.upsertDocument(userId, {
      docKey,
      payload,
      updatedAt: new Date().toISOString(),
      deletedAt,
      revision: expectedRevision + 1,
    });
    return expectedRevision + 1;
  } catch (error) {
    const kind =
      error instanceof CloudOperationError
        ? error.kind
        : error instanceof Error
          ? error.message
          : '';
    if (kind !== 'sync_conflict') throw error;
    // Concurrent writer — re-read revision and retry once with same payload.
    await assertOwner();
    const fresh = (await remote.listDocuments(userId)).find((d) => d.docKey === docKey);
    const base = fresh?.revision ?? 0;
    await assertOwner();
    await remote.upsertDocument(userId, {
      docKey,
      payload,
      updatedAt: new Date().toISOString(),
      deletedAt,
      revision: base + 1,
    });
    return base + 1;
  }
}

/**
 * Push every local doc and tombstone remote-only keys so deleted local content
 * does not reappear from cloud. Bumps workspace generation afterward to
 * max(local, remote)+1 and publishes generation last.
 */
async function replaceRemoteWithLocal(input: {
  storage: KeyValueStorage;
  remote: CloudRemote;
  userId: string;
  localDocs: Record<string, string | null>;
  assertOwner: () => Promise<void> | void;
}): Promise<{ workspaceGeneration: number; remoteSafetyBackupKey: string }> {
  const { storage, remote, userId, localDocs } = input;
  await input.assertOwner();
  let remoteList = await remote.listDocuments(userId);
  const remoteMap = new Map(remoteList.map((d) => [d.docKey, d]));
  const remoteDocs = remoteDocsMap(remoteList);
  // Verified safety copy of the remote state before destructive replace.
  const remoteSafetyBackupKey = await verifiedBackup(storage, userId, remoteDocs);

  const localGen = parseWorkspaceGeneration(localDocs[WORKSPACE_GENERATION_DOC_KEY] ?? null);
  const remoteGen = parseWorkspaceGeneration(
    remoteMap.get(WORKSPACE_GENERATION_DOC_KEY)?.payload ?? null,
  );

  const keys = await listExtendedSyncableStorageKeys(storage, [
    ...Object.keys(localDocs),
    ...remoteList.map((d) => d.docKey),
  ]).then((list) => list.filter((k) => k !== WORKSPACE_GENERATION_DOC_KEY));

  for (const key of keys) {
    await input.assertOwner();
    // Refresh revision map periodically so concurrent writers cannot silently win.
    remoteList = await remote.listDocuments(userId);
    for (const doc of remoteList) remoteMap.set(doc.docKey, doc);

    const localPayload = localDocs[key] ?? null;
    const existing = remoteMap.get(key);
    if (localPayload == null) {
      if (!existing || existing.deletedAt) continue;
      await upsertWithConflictRetry(
        remote,
        userId,
        key,
        null,
        new Date().toISOString(),
        existing.revision ?? 0,
        input.assertOwner,
      );
      continue;
    }
    if (existing && documentPayloadsEqual(existing.payload, localPayload) && !existing.deletedAt) {
      continue;
    }
    await upsertWithConflictRetry(
      remote,
      userId,
      key,
      localPayload,
      null,
      existing?.revision ?? 0,
      input.assertOwner,
    );
  }

  await input.assertOwner();
  // Re-read remote gen in case another device bumped during the upsert storm.
  remoteList = await remote.listDocuments(userId);
  for (const doc of remoteList) remoteMap.set(doc.docKey, doc);
  const remoteGenFresh = parseWorkspaceGeneration(
    remoteMap.get(WORKSPACE_GENERATION_DOC_KEY)?.payload ?? null,
  );
  const gen = await bumpWorkspaceGeneration(
    storage,
    userId,
    'post-restore-keep-local',
    Math.max(remoteGen?.generation ?? 0, remoteGenFresh?.generation ?? 0),
  );
  if (gen.generation <= (localGen?.generation ?? 0) ||
      gen.generation <= (remoteGenFresh?.generation ?? 0)) {
    throw new Error('keep_local_generation_not_strictly_greater');
  }
  const genPayload = JSON.stringify(gen);
  const genRemote = remoteMap.get(WORKSPACE_GENERATION_DOC_KEY);
  await upsertWithConflictRetry(
    remote,
    userId,
    WORKSPACE_GENERATION_DOC_KEY,
    genPayload,
    null,
    genRemote?.revision ?? 0,
    input.assertOwner,
  );

  // Verify remote matches local for non-null docs (generation expected after bump).
  await input.assertOwner();
  const confirmed = await remote.listDocuments(userId);
  const confirmedMap = new Map(confirmed.map((d) => [d.docKey, d]));
  const expectedLocal: Record<string, string | null> = {
    ...localDocs,
    [WORKSPACE_GENERATION_DOC_KEY]: genPayload,
  };
  for (const key of [...new Set([...keys, WORKSPACE_GENERATION_DOC_KEY])]) {
    const localPayload = expectedLocal[key] ?? null;
    if (localPayload == null) {
      const row = confirmedMap.get(key);
      if (row && !row.deletedAt && row.payload != null) {
        throw new Error(`keep_local_verify_tombstone_failed:${key}`);
      }
      continue;
    }
    const row = confirmedMap.get(key);
    if (!row || row.deletedAt || !documentPayloadsEqual(row.payload, localPayload)) {
      throw new Error(
        key === WORKSPACE_GENERATION_DOC_KEY
          ? 'keep_local_verify_generation_failed'
          : `keep_local_verify_failed:${key}`,
      );
    }
  }

  return { workspaceGeneration: gen.generation, remoteSafetyBackupKey };
}

/**
 * A — keep restored local as new remote baseline (verified replace + gen bump).
 * B — take remote via lot-09 journaled restore; rollback under the same lock.
 * C — defer; keep hold; stay offline-capable.
 */
export async function resolvePostRestoreDecision(input: {
  decision: PostRestoreDecision;
  storage?: KeyValueStorage;
  remote?: CloudRemote;
  userId?: string | null;
}): Promise<PostRestoreDecisionResult> {
  const storage = input.storage ?? defaultKeyValueStorage;
  const hold = await readPersistedCloudHold(storage);
  if (!hold) return { ok: false, reason: 'no-hold' };
  if (await hasUnresolvedPersonalBackupRecovery(storage)) {
    return { ok: false, reason: 'recovery-unresolved' };
  }

  const ownerId =
    (await storage.getItem(CLOUD_ACTIVE_USER_KEY)) ?? GUEST_OWNER_ID;
  if (hold.ownerId && hold.ownerId !== ownerId) {
    return {
      ok: false,
      reason: 'hold-owner-mismatch',
      detail: `${hold.ownerId}->${ownerId}`,
    };
  }

  if (input.decision === 'defer') {
    return { ok: true, decision: 'defer', syncReleased: false };
  }

  const userId = input.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  const remoteApi = input.remote ?? getActiveCloudEngine().remoteHandle();
  if (!userId || !remoteApi) {
    return { ok: false, reason: 'not-signed-in' };
  }
  if (userId !== ownerId) {
    return { ok: false, reason: 'owner-mismatch', detail: `${ownerId}->${userId}` };
  }

  if (input.decision === 'keep-local') {
    let safetyKey: string | null = null;
    try {
      const result = await cloudOperationCoordinator.runExclusive(
        'account-switch',
        ownerId,
        async (assertOwner) => {
          await assertOwner();
          const localDocs = await readSyncableDocs(storage);
          await assertOwner();
          safetyKey = await verifiedBackup(storage, ownerId, localDocs);
          await assertOwner();
          const replaced = await replaceRemoteWithLocal({
            storage,
            remote: remoteApi,
            userId,
            localDocs,
            assertOwner,
          });
          const after = await readSyncableDocs(storage);
          if (!after[WORKSPACE_GENERATION_DOC_KEY]) {
            throw new Error('keep_local_generation_missing');
          }
          await assertOwner();
          await clearPersistedCloudHold(storage);
          getActiveCloudEngine().releasePersonalBackupHold();
          return replaced;
        },
        { liveStorage: storage },
      );
      return {
        ok: true,
        decision: 'keep-local',
        syncReleased: true,
        workspaceGeneration: result.workspaceGeneration,
        safetyBackupKey: safetyKey,
        remoteSafetyBackupKey: result.remoteSafetyBackupKey,
      };
    } catch (e) {
      return {
        ok: false,
        reason: 'keep-local-failed',
        detail: e instanceof Error ? e.message : String(e),
      };
    }
  }

  // take-remote (B) — journaled lot-09 path; rollback stays under the lock.
  try {
    const result = await cloudOperationCoordinator.runExclusive(
      'account-switch',
      ownerId,
      async (assertOwner) => {
        await assertOwner();
        const localBefore = await readSyncableDocs(storage);
        const localGen = parseWorkspaceGeneration(
          localBefore[WORKSPACE_GENERATION_DOC_KEY] ?? null,
        );
        await assertOwner();
        const remoteList = await remoteApi.listDocuments(userId);
        const keys = await listExtendedSyncableStorageKeys(
          storage,
          remoteList.map((d) => d.docKey),
        );
        const remoteDocs = remoteDocsMap(remoteList);
        for (const key of keys) {
          if (!(key in remoteDocs)) remoteDocs[key] = null;
        }
        const remoteGen = parseWorkspaceGeneration(
          remoteDocs[WORKSPACE_GENERATION_DOC_KEY] ?? null,
        );
        const floor = Math.max(
          localGen?.generation ?? 0,
          remoteGen?.generation ?? 0,
        );
        // Never apply a lower generation from an older remote snapshot.
        if ((remoteGen?.generation ?? 0) < floor) {
          remoteDocs[WORKSPACE_GENERATION_DOC_KEY] = JSON.stringify({
            version: 1,
            generation: floor,
            updatedAtIso: new Date().toISOString(),
            ownerId,
            reason: 'take-remote-floor',
          });
        }

        await assertOwner();
        const envelope = await buildEnvelope({
          docs: remoteDocs,
          inventory: buildBackupInventory(remoteDocs),
          accountScope: { ownerId },
          compression: 'none',
          backupId: `take-remote-${Date.now().toString(36)}`,
        });
        const fileText = encodeBackupFile(envelope);
        const report = await restorePersonalBackup({
          raw: fileText,
          storage,
          expectedOwnerId: ownerId,
          skipExclusiveLock: true,
          assertCoordinatorOwner: assertOwner,
        });
        if (!report.ok) {
          throw new Error(
            `take_remote_journal_failed:${report.reason}:${report.detail ?? ''}`,
          );
        }
        await assertOwner();
        await ensureWorkspaceGenerationAtLeast(
          storage,
          ownerId,
          floor,
          'post-restore-take-remote',
        );
        const live = await readSyncableDocs(storage);
        // Critical keys from remote must be present (generation may have been raised).
        for (const key of Object.keys(remoteDocs)) {
          if (key === WORKSPACE_GENERATION_DOC_KEY) continue;
          if (remoteDocs[key] == null) continue;
          if (!documentPayloadsEqual(live[key] ?? null, remoteDocs[key])) {
            throw new Error(`take_remote_verify_failed:${key}`);
          }
        }
        await assertOwner();
        await clearPersistedCloudHold(storage);
        getActiveCloudEngine().releasePersonalBackupHold();
        return { safetyBackupKey: report.safetyBackupKey };
      },
      { liveStorage: storage },
    );
    return {
      ok: true,
      decision: 'take-remote',
      syncReleased: true,
      safetyBackupKey: result.safetyBackupKey,
    };
  } catch (e) {
    // Rollback already ran inside restorePersonalBackup under the coordinator
    // lock when journal apply failed. Hold remains until a successful decision.
    return {
      ok: false,
      reason: 'take-remote-failed',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}
