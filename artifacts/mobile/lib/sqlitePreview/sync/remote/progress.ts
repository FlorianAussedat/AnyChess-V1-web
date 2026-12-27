/**
 * Durable progress of one reconciliation.
 *
 * Invariants:
 * - Progress is valid only for the owner, application, installation, restore
 *   epoch, server space and generation that wrote it.
 * - Each slice commits its decisions together with its resume position.
 * - No absence is inferred before the snapshot and its catch-up are complete.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { deleteMetaPrefix, META, metaCount } from '../technical.ts';
import type { ReconcileMode } from './contract.ts';
import { keyOf, type SyncStore } from './store.ts';
import type { SnapshotPosition } from './validate.ts';

export type ReconcilePhase = 'snapshot' | 'catchup' | 'settle' | 'scan' | 'vanish' | 'orphans' | 'finalize';

export type ReconcileProgress = {
  ownerId: string;
  appId: string;
  installId: string;
  epoch: number;
  spaceEpoch: string;
  generation: number;
  mode: ReconcileMode;
  phase: ReconcilePhase;
  page: string | null;
  resume: string | null;
  position: SnapshotPosition | null;
  total: number;
  cursor: string | null;
  floor: number;
  /** Outbox sequence when the scan started. Later operations are re-examined. */
  scanSeq: number;
  after: string | null;
  synced: number;
  mass: boolean | null;
  orphanSeq: number;
};

export async function readProgress(store: SyncStore, spaceEpoch: string, generation: number): Promise<ReconcileProgress | null> {
  const raw = await readSyncMeta(store.db, META.reconcile);
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as ReconcileProgress;
    const same = p.ownerId === store.scope.ownerId && p.appId === store.scope.appId && p.installId === store.installId &&
      p.epoch === store.epoch && p.spaceEpoch === spaceEpoch && p.generation === generation;
    return same ? p : null;
  } catch {
    return null;
  }
}

export const writeProgress = (tx: OpeningsSqlDatabase, p: ReconcileProgress) => writeSyncMeta(tx, META.reconcile, JSON.stringify(p));

export async function markSeen(tx: OpeningsSqlDatabase, kind: string, id: string) {
  await tx.run('INSERT OR IGNORE INTO sync_meta (key, value) VALUES (?, ?)', [META.seen + keyOf(kind, id), '1']);
}

export async function wasSeen(tx: OpeningsSqlDatabase, kind: string, id: string) {
  return (await readSyncMeta(tx, META.seen + keyOf(kind, id))) !== null;
}

export const seenCount = (db: OpeningsSqlDatabase) => metaCount(db, META.seen);

/** Removes progress in bounded transactions. The header goes first so a partial cleanup is never resumed. */
export async function clearProgress(store: SyncStore) {
  await store.transaction((tx) => tx.run('DELETE FROM sync_meta WHERE key = ?', [META.reconcile]));
  for (const prefix of [META.seen, META.vanished]) {
    while ((await store.transaction((tx) => deleteMetaPrefix(tx, prefix, 500))) > 0) { /* next slice */ }
  }
}

export type SliceBudget = { rows: number; bytes: number; ms: number };
export const DEFAULT_SLICE: SliceBudget = { rows: 64, bytes: 512 * 1024, ms: 20 };

/** Tracks how much one transaction has consumed. */
export class Slice {
  private rows = 0;
  private bytes = 0;
  private readonly start = Date.now();
  private readonly budget: SliceBudget;
  constructor(budget: SliceBudget) { this.budget = budget; }
  add(bytes: number) { this.rows++; this.bytes += bytes; }
  get full() {
    return this.rows > 0 && (this.rows >= this.budget.rows || this.bytes >= this.budget.bytes || Date.now() - this.start >= this.budget.ms);
  }
}
