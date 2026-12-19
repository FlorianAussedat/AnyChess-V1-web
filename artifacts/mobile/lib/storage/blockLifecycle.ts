/**
 * Historical shared-block lifecycle.
 * Collection runs only after a complete reference inventory.
 * An incomplete scan, an unreadable root, or a restore in progress deletes nothing.
 */
import type { KeyValueStorage } from './KeyValueStorage.ts';
import {
  isSharedBlock,
  sharedReferences,
  usesSharedStorage,
} from './sharedDocuments.ts';
import { isSnapshotKey, snapshotReferences } from './snapshotStorage.ts';
import { CLOUD_SESSION_KEY } from '../cloud/syncableKeys.ts';

export const BLOCK_COLLECTION_JOURNAL_KEY = 'anychess.storage.collection.journal.v1';

/** D3 records the plan. Collection itself is armed in D4 after the guards are tested. */
export let blockCollectionEnabled = false;

export function setBlockCollectionEnabledForTests(enabled: boolean): void {
  blockCollectionEnabled = enabled;
}

export type BlockLifecyclePlan = {
  inventoryComplete: boolean;
  referenced: string[];
  candidates: string[];
  refusedReason: string | null;
};

const SHARED_ROOT = '@anychess/shared-documents/1:';

function isBlockKey(key: string): boolean {
  return isSharedBlock(key) || /\.v1\.chunks\.[a-z0-9-]+\.\d+$/.test(key);
}

function referencesOf(key: string, raw: string | null): string[] | 'uncertain' {
  if (raw == null) return [];
  try {
    if (raw.startsWith(SHARED_ROOT)) {
      const keys = sharedReferences(raw);
      return keys ?? 'uncertain';
    }
    if (isSnapshotKey(key) || raw.startsWith('@anychess/snapshot-chunks/1:')) {
      const snap = snapshotReferences(key, raw);
      if (raw.startsWith('@anychess/snapshot-chunks/1:') && !snap) return 'uncertain';
      return snap?.keys ?? [];
    }
    if (usesSharedStorage(key) && raw.startsWith('@')) return 'uncertain';
    return [];
  } catch {
    return 'uncertain';
  }
}

export async function planBlockCollection(
  storage: KeyValueStorage,
): Promise<BlockLifecyclePlan> {
  if (typeof storage.getAllKeys !== 'function') {
    return {
      inventoryComplete: false,
      referenced: [],
      candidates: [],
      refusedReason: 'enumeration_unavailable',
    };
  }
  let keys: string[];
  try {
    keys = [...(await storage.getAllKeys())];
  } catch {
    return {
      inventoryComplete: false,
      referenced: [],
      candidates: [],
      refusedReason: 'enumeration_failed',
    };
  }
  const referenced = new Set<string>();
  for (const key of keys) {
    if (key === CLOUD_SESSION_KEY || isBlockKey(key) || key === BLOCK_COLLECTION_JOURNAL_KEY) {
      continue;
    }
    let raw: string | null;
    try {
      raw = await storage.getItem(key);
    } catch {
      return {
        inventoryComplete: false,
        referenced: [],
        candidates: [],
        refusedReason: 'unreadable_root',
      };
    }
    const refs = referencesOf(key, raw);
    if (refs === 'uncertain') {
      return {
        inventoryComplete: false,
        referenced: [],
        candidates: [],
        refusedReason: 'uncertain_root',
      };
    }
    for (const part of refs) referenced.add(part);
  }
  let after: string[];
  try {
    after = [...(await storage.getAllKeys())];
  } catch {
    return {
      inventoryComplete: false,
      referenced: [],
      candidates: [],
      refusedReason: 'enumeration_failed',
    };
  }
  if (after.length !== keys.length || keys.some((key) => !after.includes(key))) {
    return {
      inventoryComplete: false,
      referenced: [],
      candidates: [],
      refusedReason: 'concurrent_mutation',
    };
  }
  const candidates = keys.filter((key) => isBlockKey(key) && !referenced.has(key));
  return {
    inventoryComplete: true,
    referenced: [...referenced],
    candidates,
    refusedReason: null,
  };
}

async function restoreBlocksCollection(storage: KeyValueStorage): Promise<boolean> {
  try {
    const restore = await import('../personalBackup/restoreBackup.ts');
    if (restore.isPersonalRestoreInFlight()) return true;
    const journal = await import('../personalBackup/restoreJournal.ts');
    return await journal.hasUnresolvedPersonalBackupRecovery(storage);
  } catch {
    return true;
  }
}

export async function collectUnreferencedBlocks(
  storage: KeyValueStorage,
  options: { dryRun?: boolean } = {},
): Promise<{ deleted: string[]; plan: BlockLifecyclePlan }> {
  const blocked = await restoreBlocksCollection(storage);
  const plan = await planBlockCollection(storage);
  if (blocked) {
    return {
      deleted: [],
      plan: { ...plan, candidates: [], refusedReason: 'restore_in_progress' },
    };
  }
  if (!plan.inventoryComplete || options.dryRun || !blockCollectionEnabled) {
    return { deleted: [], plan };
  }
  await storage.setItem(
    BLOCK_COLLECTION_JOURNAL_KEY,
    JSON.stringify({ version: 1, keys: plan.candidates }),
  );
  const deleted: string[] = [];
  for (const key of plan.candidates) {
    const again = await planBlockCollection(storage);
    if (!again.inventoryComplete || again.candidates.indexOf(key) < 0) break;
    await storage.removeItem(key);
    deleted.push(key);
  }
  const leftover = await planBlockCollection(storage);
  if (leftover.inventoryComplete && leftover.candidates.length === 0) {
    await storage.removeItem(BLOCK_COLLECTION_JOURNAL_KEY);
  }
  return { deleted, plan };
}

export async function resumeInterruptedBlockCollection(
  storage: KeyValueStorage,
): Promise<{ deleted: string[] }> {
  let raw: string | null;
  try {
    raw = await storage.getItem(BLOCK_COLLECTION_JOURNAL_KEY);
  } catch {
    return { deleted: [] };
  }
  if (!raw) return { deleted: [] };
  return collectUnreferencedBlocks(storage);
}
