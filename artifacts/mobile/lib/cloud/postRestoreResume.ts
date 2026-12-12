import { buildScoreAttachment } from '../personalBackup/scoreAttachment.ts';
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
  clearKeepLocalReplaceIntent,
  clearPersistedCloudHold,
  hasUnresolvedPersonalBackupRecovery,
  readKeepLocalReplaceIntent,
  readPersistedCloudHold,
  writeKeepLocalReplaceIntent,
} from '../personalBackup/restoreJournal.ts';
import { restorePersonalBackup } from '../personalBackup/restoreBackup.ts';
import { buildEnvelope, encodeBackupFile } from '../personalBackup/format.ts';
import { verifiedBackup } from './verifiedBackup.ts';
import type { BackupInventory, KeepLocalReplaceIntent } from '../personalBackup/types.ts';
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
  nextWorkspaceGeneration,
  WORKSPACE_GENERATION_DOC_KEY,
} from './workspaceGeneration.ts';
import { documentPayloadsEqual } from './documentEquality.ts';
import { CloudOperationError } from './diagnostics.ts';
import { decideCloudTransfer } from './syncTransport.ts';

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

async function verifyRemoteMatchesExpected(input: {
  remote: CloudRemote;
  userId: string;
  expectedDocs: Record<string, string | null>;
  keys: readonly string[];
}): Promise<boolean> {
  const confirmed = await input.remote.listDocuments(input.userId);
  const confirmedMap = new Map(confirmed.map((d) => [d.docKey, d]));
  for (const key of [...new Set([...input.keys, WORKSPACE_GENERATION_DOC_KEY])]) {
    const localPayload = input.expectedDocs[key] ?? null;
    if (localPayload == null) {
      const row = confirmedMap.get(key);
      if (row && !row.deletedAt && row.payload != null) return false;
      continue;
    }
    const row = confirmedMap.get(key);
    if (!row || row.deletedAt || !documentPayloadsEqual(row.payload, localPayload)) {
      return false;
    }
  }
  return true;
}

/**
 * After a lost HTTP response, the server may already hold the intended
 * generation. Reconcile from durable intent + remote digest — never issue a
 * second destructive replace while the outcome is ambiguous.
 */
async function reconcileKeepLocalIntent(input: {
  storage: KeyValueStorage;
  remote: CloudRemote;
  userId: string;
  localDocs: Record<string, string | null>;
  intent: KeepLocalReplaceIntent;
  keys: readonly string[];
  remoteSafetyBackupKey: string;
  hasScoreRemote: boolean;
}): Promise<
  | { status: 'done'; workspaceGeneration: number; remoteSafetyBackupKey: string }
  | { status: 'retry' }
  | { status: 'ambiguous' }
> {
  const { storage, remote, userId, localDocs, intent } = input;
  if (intent.ownerId !== userId) return { status: 'ambiguous' };
  const remoteList = await remote.listDocuments(userId);
  const remoteGen = parseWorkspaceGeneration(
    remoteList.find((d) => d.docKey === WORKSPACE_GENERATION_DOC_KEY && !d.deletedAt)?.payload ?? null,
  );
  const remoteGeneration = remoteGen?.generation ?? 0;
  if (remoteGeneration === intent.expectedGeneration) {
    return { status: 'retry' };
  }
  if (remoteGeneration !== intent.newGeneration) {
    return { status: 'ambiguous' };
  }
  const expectedDocs: Record<string, string | null> = {
    ...localDocs,
    [WORKSPACE_GENERATION_DOC_KEY]: intent.generationPayload,
  };
  const digest = await docsIntegrityDigest(expectedDocs);
  if (digest !== intent.docsDigest) return { status: 'ambiguous' };
  if (!(await verifyRemoteMatchesExpected({
    remote, userId, expectedDocs, keys: input.keys,
  }))) {
    return { status: 'ambiguous' };
  }
  if (input.hasScoreRemote || intent.token) {
    await storage.setItem(WORKSPACE_GENERATION_DOC_KEY, intent.generationPayload);
    await (await import('../openingScore/store.ts'))
      .confirmScoreWorkspaceReplacement(userId, intent.newGeneration);
  }
  await clearKeepLocalReplaceIntent(storage);
  return {
    status: 'done',
    workspaceGeneration: intent.newGeneration,
    remoteSafetyBackupKey: input.remoteSafetyBackupKey,
  };
}

/**
 * Atomic keep-local replace. Sequential upserts are intentionally refused —
 * they are not atomic against concurrent writers on another device.
 * Requires `CloudRemote.replaceWorkspaceAtomic` (prepared SQL RPC / MemoryCloud).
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
  if (typeof remote.replaceWorkspaceAtomic !== 'function') {
    throw new Error('keep_local_atomic_replace_unavailable');
  }

  await input.assertOwner();
  const remoteList = await remote.listDocuments(userId);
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

  const pendingIntent = await readKeepLocalReplaceIntent(storage);
  if (pendingIntent && pendingIntent.ownerId === userId) {
    const reconciled = await reconcileKeepLocalIntent({
      storage,
      remote,
      userId,
      localDocs,
      intent: pendingIntent,
      keys,
      remoteSafetyBackupKey,
      hasScoreRemote: !!remote.openingScoreRemote,
    });
    if (reconciled.status === 'done') return reconciled;
    if (reconciled.status === 'ambiguous') {
      throw new Error('keep_local_replace_ambiguous');
    }
    // status === 'retry': prior replace did not land — reuse the same intent below.
  }

  const stamp = new Date().toISOString();
  const documents = keys.map((key) => {
    const localPayload = localDocs[key] ?? null;
    if (localPayload == null) {
      return {
        docKey: key,
        payload: null as string | null,
        deletedAt: stamp,
        updatedAt: stamp,
      };
    }
    return {
      docKey: key,
      payload: localPayload,
      deletedAt: null as string | null,
      updatedAt: stamp,
    };
  });

  const scoreSnapshot = remote.openingScoreRemote
    ? await buildScoreAttachment(userId,
      await (await import('../openingScore/store.ts')).snapshotScoreForBackup(userId))
    : undefined;
  const expectedGeneration =
    pendingIntent?.ownerId === userId
      ? pendingIntent.expectedGeneration
      : (remoteGen?.generation ?? 0);
  if ((remoteGen?.generation ?? 0) !== expectedGeneration) {
    // Remote moved without matching our durable intent — do not replace blindly.
    throw new Error('keep_local_replace_ambiguous');
  }
  const score = scoreSnapshot ? {
    expectedGeneration,
    // Retrying an unchanged replacement can reuse its staged, idempotent pages.
    token: pendingIntent?.ownerId === userId && pendingIntent.token
      ? pendingIntent.token
      : `score-${expectedGeneration}-${scoreSnapshot.digest}`,
    assertCurrent: input.assertOwner,
    events: scoreSnapshot.events,
  } : undefined;
  let genPayload: string;
  let newGeneration: number;
  if (pendingIntent?.ownerId === userId) {
    genPayload = pendingIntent.generationPayload;
    newGeneration = pendingIntent.newGeneration;
  } else if (score) {
    const gen = {
      version: 1 as const,
      generation: nextWorkspaceGeneration(localGen, remoteGen),
      updatedAtIso: new Date().toISOString(),
      ownerId: userId,
    };
    genPayload = JSON.stringify(gen);
    newGeneration = gen.generation;
  } else {
    const gen = await bumpWorkspaceGeneration(
      storage, userId, 'post-restore-keep-local', remoteGen?.generation ?? 0,
    );
    genPayload = JSON.stringify(gen);
    newGeneration = gen.generation;
  }
  if (
    newGeneration <= (localGen?.generation ?? 0) ||
    newGeneration <= (remoteGen?.generation ?? 0)
  ) {
    throw new Error('keep_local_generation_not_strictly_greater');
  }

  const expectedDocs: Record<string, string | null> = {
    ...localDocs,
    [WORKSPACE_GENERATION_DOC_KEY]: genPayload,
  };
  const intent: KeepLocalReplaceIntent = pendingIntent?.ownerId === userId
    ? pendingIntent
    : {
      version: 1,
      ownerId: userId,
      expectedGeneration,
      newGeneration,
      token: score?.token ?? '',
      scoreDigest: scoreSnapshot?.digest ?? null,
      generationPayload: genPayload,
      docsDigest: await docsIntegrityDigest(expectedDocs),
      createdAtIso: new Date().toISOString(),
    };
  if (pendingIntent?.ownerId !== userId) {
    await writeKeepLocalReplaceIntent(storage, intent);
  }

  await input.assertOwner();
  try {
    await remote.replaceWorkspaceAtomic(userId, {
      documents,
      generationDocKey: WORKSPACE_GENERATION_DOC_KEY,
      generationPayload: genPayload,
      newGeneration,
      score,
    });
  } catch (error) {
    const kind =
      error instanceof CloudOperationError
        ? error.kind
        : error instanceof Error
          ? error.message
          : String(error);
    const serverCode = error instanceof CloudOperationError ? error.serverCode : undefined;
    if (
      kind === 'schema_missing' ||
      serverCode === 'PGRST202' ||
      serverCode === 'PGRST205' ||
      /migration_pending|schema_missing|PGRST202|42883/i.test(String(kind))
    ) {
      await clearKeepLocalReplaceIntent(storage);
      throw new Error('keep_local_atomic_replace_unavailable');
    }
    // Lost response / transport failure: server may already have committed.
    const reconciled = await reconcileKeepLocalIntent({
      storage,
      remote,
      userId,
      localDocs,
      intent,
      keys,
      remoteSafetyBackupKey,
      hasScoreRemote: !!remote.openingScoreRemote,
    });
    if (reconciled.status === 'done') return reconciled;
    if (reconciled.status === 'ambiguous') {
      throw new Error('keep_local_replace_ambiguous');
    }
    throw error;
  }

  // Verify remote matches local for non-null docs (generation expected after bump).
  await input.assertOwner();
  if (!(await verifyRemoteMatchesExpected({
    remote, userId, expectedDocs, keys,
  }))) {
    throw new Error('keep_local_verify_failed');
  }

  if (score) {
    await input.assertOwner();
    await storage.setItem(WORKSPACE_GENERATION_DOC_KEY, genPayload);
    await (await import('../openingScore/store.ts')).confirmScoreWorkspaceReplacement(userId, newGeneration);
  }
  await clearKeepLocalReplaceIntent(storage);
  return { workspaceGeneration: newGeneration, remoteSafetyBackupKey };
}

/**
 * A — keep restored local as new remote baseline (verified replace + gen bump).
 * B — take remote via lot-09 journaled restore; rollback under the same lock.
 * C — defer; keep hold; stay offline-capable.
 */
async function assertDecisionTransferAllowed() {
  const transfer = await decideCloudTransfer(false);
  if (transfer.offline) throw new Error('offline');
  if (transfer.defer) throw new Error('waiting_wifi');
}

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
            assertOwner: async () => {
              await assertDecisionTransferAllowed();
              await assertOwner();
            },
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
        const assertTransfer = async () => {
          await assertDecisionTransferAllowed();
          await assertOwner();
        };
        await assertTransfer();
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
        const scoreRemote = remoteApi.openingScoreRemote?.(ownerId);
        const scoreGeneration = remoteGen?.generation ?? 0;
        if (scoreRemote && floor !== scoreGeneration) throw new Error('stale_remote_score_generation');
        const scoreJournal = scoreRemote ? await buildScoreAttachment(ownerId,
          await (await import('../openingScore/transport.ts')).downloadScoreSnapshot(
            scoreRemote, scoreGeneration, assertTransfer,
          )) : undefined;
        const envelope = await buildEnvelope({
          scoreJournal,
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
          scoreRestoreGeneration: scoreJournal ? scoreGeneration : undefined,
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
        // Abandoned keep-local intents must not poison a later decision A.
        await clearKeepLocalReplaceIntent(storage);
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
