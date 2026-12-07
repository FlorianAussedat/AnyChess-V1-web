/**
 * Lot 10 — guided resume after Lot 09 personal restore.
 * Sync stays suspended until the user chooses A / B / C.
 *
 * A — explicit verified remote replace from local (+ workspace generation bump).
 * B — verified local safety, then journaled pull of remote; rollback to that safety.
 * C — defer; keep hold; stay offline-capable.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import {
  docsEqual,
  readSyncableDocs,
  writeSyncableDocs,
} from './accountSpace.ts';
import { buildBackupInventory } from '../personalBackup/inventory.ts';
import { docsIntegrityDigest } from '../personalBackup/integrity.ts';
import {
  clearPersistedCloudHold,
  hasUnresolvedPersonalBackupRecovery,
  readPersistedCloudHold,
  readSafetyBackupDocs,
} from '../personalBackup/restoreJournal.ts';
import { reloadStoresAfterPersonalRestore } from '../personalBackup/reloadAfterRestore.ts';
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
  parseWorkspaceGeneration,
  WORKSPACE_GENERATION_DOC_KEY,
} from './workspaceGeneration.ts';
import { documentPayloadsEqual } from './documentEquality.ts';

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
  | { ok: false; reason: 'no-hold' | 'recovery-unresolved' | 'not-signed-in' };

export type PostRestoreDecision = 'keep-local' | 'take-remote' | 'defer';

export type PostRestoreDecisionResult =
  | {
      ok: true;
      decision: PostRestoreDecision;
      syncReleased: boolean;
      workspaceGeneration?: number;
      safetyBackupKey?: string | null;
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
    out[doc.docKey] = doc.payload;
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

/**
 * Push every local doc and tombstone remote-only keys so deleted local content
 * does not reappear from cloud. Bumps workspace generation afterward.
 */
async function replaceRemoteWithLocal(input: {
  storage: KeyValueStorage;
  remote: CloudRemote;
  userId: string;
  localDocs: Record<string, string | null>;
  assertOwner: () => Promise<void> | void;
}): Promise<{ workspaceGeneration: number }> {
  const { storage, remote, userId, localDocs } = input;
  await input.assertOwner();
  const remoteList = await remote.listDocuments(userId);
  const remoteMap = new Map(remoteList.map((d) => [d.docKey, d]));
  const keys = await listExtendedSyncableStorageKeys(storage, [
    ...Object.keys(localDocs),
    ...remoteList.map((d) => d.docKey),
  ]);

  for (const key of keys) {
    await input.assertOwner();
    const localPayload = localDocs[key] ?? null;
    const existing = remoteMap.get(key);
    if (localPayload == null) {
      if (!existing || existing.deletedAt) continue;
      // Tombstone remote-only / locally deleted docs.
      const nextRev = (existing.revision ?? 0) + 1;
      await remote.upsertDocument(userId, {
        docKey: key,
        payload: null,
        updatedAt: new Date().toISOString(),
        deletedAt: new Date().toISOString(),
        revision: nextRev,
      });
      continue;
    }
    if (existing && documentPayloadsEqual(existing.payload, localPayload) && !existing.deletedAt) {
      continue;
    }
    const nextRev = (existing?.revision ?? 0) + 1;
    await remote.upsertDocument(userId, {
      docKey: key,
      payload: localPayload,
      updatedAt: new Date().toISOString(),
      deletedAt: null,
      revision: nextRev,
    });
  }

  await input.assertOwner();
  const gen = await bumpWorkspaceGeneration(storage, userId, 'post-restore-keep-local');
  const genPayload = JSON.stringify(gen);
  const genRemote = remoteMap.get(WORKSPACE_GENERATION_DOC_KEY);
  await remote.upsertDocument(userId, {
    docKey: WORKSPACE_GENERATION_DOC_KEY,
    payload: genPayload,
    updatedAt: gen.updatedAtIso,
    deletedAt: null,
    revision: (genRemote?.revision ?? 0) + 1,
  });

  // Verify remote matches local for non-null docs (generation is expected after bump).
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

  return { workspaceGeneration: gen.generation };
}

/**
 * A — keep restored local as new remote baseline (verified replace + gen bump).
 * B — take remote; safety-copy *current* local first; replace live; release hold.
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
          // Safety of current local before mutating remote.
          safetyKey = await verifiedBackup(storage, ownerId, localDocs);
          await assertOwner();
          const replaced = await replaceRemoteWithLocal({
            storage,
            remote: remoteApi,
            userId,
            localDocs: {
              ...localDocs,
              // Include bumped generation after replaceRemote writes it locally.
            },
            assertOwner,
          });
          // Re-read local after generation bump for consistency.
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
      };
    } catch (e) {
      return {
        ok: false,
        reason: 'keep-local-failed',
        detail: e instanceof Error ? e.message : String(e),
      };
    }
  }

  // take-remote (B)
  let operationSafetyKey: string | null = null;
  try {
    await cloudOperationCoordinator.runExclusive(
      'account-switch',
      ownerId,
      async (assertOwner) => {
        await assertOwner();
        const localDocs = await readSyncableDocs(storage);
        // Safety of the state *immediately before* this operation (not the
        // original restore safety from the hold).
        operationSafetyKey = await verifiedBackup(storage, ownerId, localDocs);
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
        await assertOwner();
        await writeSyncableDocs(storage, remoteDocs);
        const live = await readSyncableDocs(storage);
        if (!docsEqual(live, remoteDocs)) {
          throw new Error('take_remote_verify_failed');
        }
        await reloadStoresAfterPersonalRestore(storage);
        await assertOwner();
        await clearPersistedCloudHold(storage);
        getActiveCloudEngine().releasePersonalBackupHold();
      },
      { liveStorage: storage },
    );
    return {
      ok: true,
      decision: 'take-remote',
      syncReleased: true,
      safetyBackupKey: operationSafetyKey,
    };
  } catch (e) {
    // Roll back to the safety created for *this* operation.
    if (operationSafetyKey) {
      const safety = await readSafetyBackupDocs(storage, operationSafetyKey, {
        expectedOwnerId: ownerId,
      });
      if (safety.ok) {
        try {
          await writeSyncableDocs(storage, safety.docs);
          await reloadStoresAfterPersonalRestore(storage);
        } catch {
          /* keep hold */
        }
      }
    }
    // Hold remains — decision is not complete.
    return {
      ok: false,
      reason: 'take-remote-failed',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}
