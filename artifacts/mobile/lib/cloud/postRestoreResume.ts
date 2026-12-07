/**
 * Lot 10 — guided resume after Lot 09 personal restore.
 * Sync stays suspended until the user chooses A / B / C.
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

export type PostRestoreSideSummary = {
  ownerId: string;
  inventory: BackupInventory;
  docsDigest: string;
  updatedAtIso: string | null;
  source: 'local' | 'remote';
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
  | { ok: true; decision: PostRestoreDecision; syncReleased: boolean }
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
  const local: PostRestoreSideSummary = {
    ownerId: localOwner,
    inventory: buildBackupInventory(localDocs),
    docsDigest: await docsIntegrityDigest(localDocs),
    updatedAtIso: new Date().toISOString(),
    source: 'local',
  };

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
  const remote: PostRestoreSideSummary = {
    ownerId: userId,
    inventory: buildBackupInventory(remoteDocs),
    docsDigest: await docsIntegrityDigest(remoteDocs),
    updatedAtIso:
      remoteList
        .map((d) => d.updatedAt)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null,
    source: 'remote',
  };

  return {
    ok: true,
    holdActive: true,
    local,
    remote,
    identical: docsEqual(localDocs, remoteDocs),
  };
}

/**
 * A — keep restored local as new remote baseline (release hold; next sync pushes).
 * B — take remote; safety-copy local first; replace live; release hold.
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

  if (input.decision === 'keep-local') {
    await clearPersistedCloudHold(storage);
    getActiveCloudEngine().releasePersonalBackupHold();
    // Trigger a sync so local becomes the remote reference when online.
    void getActiveCloudEngine().sync({ automatic: false, allowCellular: true });
    return { ok: true, decision: 'keep-local', syncReleased: true };
  }

  // take-remote
  const userId = input.userId ?? getActiveCloudEngine().getState().user?.id ?? null;
  const remoteApi = input.remote;
  if (!userId || !remoteApi) {
    return { ok: false, reason: 'not-signed-in' };
  }

  try {
    await cloudOperationCoordinator.runExclusive(
      'account-switch',
      ownerId,
      async (assertOwner) => {
        assertOwner();
        const localDocs = await readSyncableDocs(storage);
        await verifiedBackup(storage, ownerId, localDocs);
        assertOwner();
        const remoteList = await remoteApi.listDocuments(userId);
        const keys = await listExtendedSyncableStorageKeys(
          storage,
          remoteList.map((d) => d.docKey),
        );
        const remoteDocs = remoteDocsMap(remoteList);
        for (const key of keys) {
          if (!(key in remoteDocs)) remoteDocs[key] = null;
        }
        assertOwner();
        await writeSyncableDocs(storage, remoteDocs);
        await reloadStoresAfterPersonalRestore(storage);
        await clearPersistedCloudHold(storage);
        getActiveCloudEngine().releasePersonalBackupHold();
      },
    );
    return { ok: true, decision: 'take-remote', syncReleased: true };
  } catch (e) {
    // Prefer rolling back to safety key from the hold when available.
    if (hold.safetyBackupKey) {
      const safety = await readSafetyBackupDocs(storage, hold.safetyBackupKey, {
        expectedOwnerId: hold.ownerId,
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
    return {
      ok: false,
      reason: 'take-remote-failed',
      detail: e instanceof Error ? e.message : String(e),
    };
  }
}
