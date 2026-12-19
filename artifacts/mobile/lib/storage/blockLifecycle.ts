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

/**
 * Automatic deletion stays off until a later review proves a safe collector.
 * Tests may enable the collector explicitly. Production boot never deletes.
 */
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

function readsReconstructedDocuments(storage: KeyValueStorage): boolean {
  return typeof storage.diagnoseStorage === 'function';
}

export async function planBlockCollection(
  storage: KeyValueStorage,
): Promise<BlockLifecyclePlan> {
  if (readsReconstructedDocuments(storage)) {
    return {
      inventoryComplete: false,
      referenced: [],
      candidates: [],
      refusedReason: 'reconstructing_adapter',
    };
  }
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
    if (raw == null) {
      return {
        inventoryComplete: false,
        referenced: [],
        candidates: [],
        refusedReason: 'missing_root',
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
  for (const part of referenced) {
    if (!keys.includes(part)) {
      return {
        inventoryComplete: false,
        referenced: [],
        candidates: [],
        refusedReason: 'missing_reference',
      };
    }
    try {
      const chunk = await storage.getItem(part);
      if (chunk == null) {
        return {
          inventoryComplete: false,
          referenced: [],
          candidates: [],
          refusedReason: 'missing_reference',
        };
      }
    } catch {
      return {
        inventoryComplete: false,
        referenced: [],
        candidates: [],
        refusedReason: 'unreadable_root',
      };
    }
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

export function blockReferencesForRoot(key: string, raw: string | null): string[] | null {
  const refs = referencesOf(key, raw);
  return refs === 'uncertain' ? null : refs;
}

export async function collectUnreferencedBlocks(
  storage: KeyValueStorage,
  options: { dryRun?: boolean; eligible?: readonly string[] } = {},
): Promise<{ deleted: string[]; plan: BlockLifecyclePlan }> {
  const blocked = await restoreBlocksCollection(storage);
  const plan = await planBlockCollection(storage);
  if (blocked) {
    return {
      deleted: [],
      plan: { ...plan, candidates: [], refusedReason: 'restore_in_progress' },
    };
  }
  const eligible = options.eligible
    ? plan.candidates.filter((key) => options.eligible!.includes(key))
    : plan.candidates;
  const scoped = { ...plan, candidates: eligible };
  if (!plan.inventoryComplete || options.dryRun || !blockCollectionEnabled || eligible.length === 0) {
    return { deleted: [], plan: scoped };
  }
  await storage.setItem(
    BLOCK_COLLECTION_JOURNAL_KEY,
    JSON.stringify({ version: 1, keys: eligible }),
  );
  const deleted: string[] = [];
  for (const key of eligible) {
    if (await restoreBlocksCollection(storage)) break;
    const again = await planBlockCollection(storage);
    if (!again.inventoryComplete || again.candidates.indexOf(key) < 0) break;
    if (options.eligible && !options.eligible.includes(key)) break;
    await storage.removeItem(key);
    deleted.push(key);
  }
  const leftover = await planBlockCollection(storage);
  const remaining = options.eligible
    ? leftover.candidates.filter((key) => options.eligible!.includes(key))
    : leftover.candidates;
  if (leftover.inventoryComplete && remaining.length === 0) {
    await storage.removeItem(BLOCK_COLLECTION_JOURNAL_KEY);
  }
  return { deleted, plan: scoped };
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
  let eligible: string[];
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; keys?: unknown };
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.keys) ||
      parsed.keys.length === 0 ||
      !parsed.keys.every((key) => typeof key === 'string' && key.length > 0)
    ) {
      return { deleted: [] };
    }
    eligible = parsed.keys;
  } catch {
    return { deleted: [] };
  }
  if (!blockCollectionEnabled) return { deleted: [] };
  return collectUnreferencedBlocks(storage, { eligible });
}

/** After a successful publish, release only blocks the previous root of this key held. */
export async function releaseSupersededBlocks(
  storage: KeyValueStorage,
  previousRaw: string | null,
  key: string,
): Promise<void> {
  const previous = blockReferencesForRoot(key, previousRaw);
  if (!previous || previous.length === 0) return;
  await collectUnreferencedBlocks(storage, { eligible: previous });
}
