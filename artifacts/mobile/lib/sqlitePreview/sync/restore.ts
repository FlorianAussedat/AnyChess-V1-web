/**
 * Restore reconciliation for the local sync foundation.
 * A restored file must not clone another installation, revive acked work,
 * drop a later coalesced mutation, or reuse a sequence already taken.
 *
 * The reconciliation journal is published before the file swap. It records the
 * fingerprint of the replaced database, and the reconciled database carries a
 * completion marker, so a restart can tell which side survived.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { backupDirname, joinBackupPath } from '../backupFs.ts';
import { fileDigest } from '../backupStream.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';
import type { GenerationBackupRuntime } from '../generationBackupProtocol.ts';
import { syncAppIdFromEnv } from './appId.ts';
import { collectPreservedMeta, deleteMetaPrefix, EPOCH_META, isArchivedAck, PRESERVED_META } from './technical.ts';
import {
  assertSyncFoundationScope,
  migrateSqlitePreviewSchema,
  newInstallId,
  readSyncMeta,
  storageFailure,
  writeSyncMeta,
} from './migrate.ts';
import {
  holdEntityOps,
  insertSyncConflictVersion,
  insertSyncOp,
  rememberSyncVersion,
  syncPayloadDigest,
  syncSequenceFloor,
  type SyncConflictVersion,
  type SyncOutboxRow,
} from './outbox.ts';
import {
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
  SYNC_META_PRUNED_SEQ,
  SYNC_META_RESTORE_EPOCH,
  SYNC_META_RESTORE_RECONCILED,
} from './schema.ts';

type EntityRow = {
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  local_revision: number;
  remote_revision: number | null;
  base_revision: number;
  digest: string | null;
  deleted: number;
  updated_at: number;
  revision_counter: number;
};

type TombstoneRow = {
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  deleted_at: number;
  local_revision: number;
  parent_id: string | null;
};

export type PreservedSyncState = {
  ownerId: string;
  appId: string;
  installId: string | null;
  armed: boolean;
  nextSeq: number;
  restoreEpoch: number;
  prunedSeq: number;
  pending: SyncOutboxRow[];
  acked: SyncOutboxRow[];
  conflicts: SyncConflictVersion[];
  tombstones: TombstoneRow[];
  entities: EntityRow[];
  /** Conflict links and unresolved conflict descriptors. Absent from older journals. */
  technical?: Array<{ key: string; value: string }>;
};

export type SyncReconcileJournal = {
  version: 1;
  id: string;
  kind: 'local' | 'cloud';
  activeDb: string;
  owner: string;
  hadActive: boolean;
  sourceFingerprint: string;
  sourceSha256: string;
  targetSha256: string;
  at: number;
  preserved: PreservedSyncState;
};

export type SyncReconcileFaults = {
  afterJournal?: () => Promise<void> | void;
  afterCapture?: () => Promise<void> | void;
  beforeReconcile?: () => Promise<void> | void;
  duringReconcile?: () => Promise<void> | void;
  afterReconcile?: () => Promise<void> | void;
  afterClear?: () => Promise<void> | void;
};

let faults: SyncReconcileFaults | null = null;

export function setSyncReconcileFaultsForTests(next: SyncReconcileFaults | null): void {
  faults = next;
}

async function ownerOf(db: OpeningsSqlDatabase): Promise<string> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]);
  if (!row?.value) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  return row.value;
}

function plain<T extends object>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row }));
}

async function hasSyncFoundation(db: OpeningsSqlDatabase): Promise<boolean> {
  return Boolean(
    await db.getFirst<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_meta'"),
  );
}

function emptyState(ownerId: string, installId: string | null): PreservedSyncState {
  return {
    ownerId, appId: syncAppIdFromEnv(), installId, armed: false, nextSeq: 1, restoreEpoch: 0, prunedSeq: 0,
    pending: [], acked: [], conflicts: [], tombstones: [], entities: [],
  };
}

/** Read-only capture. The database that is about to be replaced is never rewritten. */
export async function captureSyncStateBeforeRestore(db: OpeningsSqlDatabase): Promise<PreservedSyncState> {
  const ownerId = await ownerOf(db);
  if (!(await hasSyncFoundation(db))) return emptyState(ownerId, null);
  await assertSyncFoundationScope(db, ownerId);
  const appId = (await readSyncMeta(db, SYNC_META_APP_ID))!;
  const ops = plain(await db.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq ASC'));
  const technical = await collectPreservedMeta(db);
  return {
    ...(technical.length ? { technical } : {}),
    ownerId,
    appId,
    installId: await readSyncMeta(db, SYNC_META_INSTALL_ID),
    armed: (await readSyncMeta(db, SYNC_META_ARMED)) === '1',
    nextSeq: await syncSequenceFloor(db),
    restoreEpoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0'),
    prunedSeq: Number((await readSyncMeta(db, SYNC_META_PRUNED_SEQ)) ?? '0'),
    pending: ops.filter((op) => op.status !== 'acked'),
    acked: ops.filter((op) => op.status === 'acked'),
    conflicts: plain(await db.getAll<SyncConflictVersion>('SELECT * FROM sync_conflicts ORDER BY version_id')),
    tombstones: plain(await db.getAll<TombstoneRow>('SELECT * FROM sync_tombstones ORDER BY entity_kind, entity_id')),
    entities: plain(await db.getAll<EntityRow>('SELECT * FROM sync_entity_state ORDER BY entity_kind, entity_id')),
  };
}

function sameOperation(left: SyncOutboxRow, right: SyncOutboxRow): boolean {
  return (
    left.owner_id === right.owner_id &&
    left.app_id === right.app_id &&
    (left.payload === right.payload || isArchivedAck(left) || isArchivedAck(right)) &&
    left.digest === right.digest &&
    Number(left.local_revision) === Number(right.local_revision) &&
    Number(left.base_revision) === Number(right.base_revision) &&
    left.op_kind === right.op_kind &&
    left.entity_id === right.entity_id &&
    left.entity_kind === right.entity_kind
  );
}

function wasSent(op: SyncOutboxRow): boolean {
  return Number(op.attempt_count) > 0 || op.status === 'in_flight' || op.status === 'retry' || op.status === 'acked';
}

export async function reconcileSyncStateAfterRestore(
  db: OpeningsSqlDatabase,
  preserved: PreservedSyncState,
  marker?: { id: string; at: number },
): Promise<void> {
  const stamp = marker ?? { id: await syncPayloadDigest(JSON.stringify(preserved)), at: Date.now() };
  try {
    await db.withTransaction(async (tx) => {
      if ((await ownerOf(tx)) !== preserved.ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
      if (preserved.appId !== syncAppIdFromEnv()) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
      await migrateSqlitePreviewSchema(tx);
      await assertSyncFoundationScope(tx, preserved.ownerId);
      if ((await readSyncMeta(tx, SYNC_META_RESTORE_RECONCILED)) === stamp.id) return;
      await reconcileIn(tx, preserved, stamp.at);
      await faults?.duringReconcile?.();
      await writeSyncMeta(tx, SYNC_META_RESTORE_RECONCILED, stamp.id);
    });
  } catch (error) {
    throw storageFailure(error);
  }
}

const isHeld = (op: SyncOutboxRow) => op.status === 'conflict' || op.status === 'blocked';
const entityKey = (row: { entity_kind: string; entity_id: string }) => `${row.entity_kind}\u0000${row.entity_id}`;

/**
 * Merge the device's technical state into a restored business file.
 * The restored business rows are the user's choice. Technical operations are
 * never republished unless this device still holds the same unsent operation.
 */
async function reconcileIn(tx: OpeningsSqlDatabase, preserved: PreservedSyncState, now: number): Promise<void> {
  const { ownerId, appId } = preserved;
  const scoped = [...preserved.pending, ...preserved.acked, ...preserved.conflicts, ...preserved.tombstones, ...preserved.entities];
  if (scoped.some((row) => row.owner_id !== ownerId || row.app_id !== appId)) {
    throw new SqlitePreviewError('sqlitepreview_sync_foreign_rows');
  }
  await writeSyncMeta(tx, SYNC_META_INSTALL_ID, preserved.installId ?? (await newInstallId()));
  await writeSyncMeta(tx, SYNC_META_ARMED, preserved.armed ? '1' : '0');
  const epoch = Math.max(preserved.restoreEpoch, Number((await readSyncMeta(tx, SYNC_META_RESTORE_EPOCH)) ?? '0')) + 1;
  await writeSyncMeta(tx, SYNC_META_RESTORE_EPOCH, String(epoch));
  const pruned = Math.max(preserved.prunedSeq, Number((await readSyncMeta(tx, SYNC_META_PRUNED_SEQ)) ?? '0'));
  if (pruned) await writeSyncMeta(tx, SYNC_META_PRUNED_SEQ, String(pruned));
  await tx.run(
    `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at)
     VALUES (?, ?, '0', 0, 1, ?)
     ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', push_seq = 0, invalidated = 1, updated_at = excluded.updated_at`,
    [ownerId, appId, now],
  );

  for (const version of preserved.conflicts) await insertSyncConflictVersion(tx, version);
  for (const prefix of EPOCH_META) {
    if (prefix.endsWith(':')) await deleteMetaPrefix(tx, prefix);
    else await tx.run('DELETE FROM sync_meta WHERE key = ?', [prefix]);
  }
  for (const { key, value } of preserved.technical ?? []) {
    if (!PRESERVED_META.some((p) => key.startsWith(p))) throw new SqlitePreviewError('sqlitepreview_sync_meta_invalid');
    // The device's own record of a conflict wins over the older copy in the backup.
    await writeSyncMeta(tx, key, value);
  }

  const restored = new Map(
    (await tx.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq ASC')).map((row) => [row.op_id, row]),
  );
  const local = [...preserved.pending, ...preserved.acked].sort((a, b) => a.seq - b.seq);
  const localIds = new Set(local.map((op) => op.op_id));
  const localById = new Map(local.map((op) => [op.op_id, op]));
  let next = Math.max(preserved.nextSeq, await syncSequenceFloor(tx), pruned + 1);
  for (const op of local) next = Math.max(next, Number(op.seq) + 1);
  const used = new Set([...restored.values()].map((row) => Number(row.seq)));
  const fresh = (): number => {
    while (used.has(next)) next++;
    const seq = next++;
    used.add(seq);
    return seq;
  };
  const take = (preferred: number): number => {
    if (used.has(preferred)) return fresh();
    used.add(preferred);
    next = Math.max(next, preferred + 1);
    return preferred;
  };

  const holdRestored = async (op: SyncOutboxRow, reason: string) => {
    await tx.run(
      `UPDATE sync_outbox SET status = CASE WHEN status = 'blocked' THEN 'blocked' ELSE 'conflict' END,
         last_error = ?, updated_at = ? WHERE op_id = ?`,
      [reason, now, op.op_id],
    );
    await rememberSyncVersion(tx, op, 'restored', reason, now);
  };
  const insertLocal = async (op: SyncOutboxRow, opId: string, seq: number, reason: string) => {
    const row: SyncOutboxRow = {
      ...op,
      op_id: opId,
      seq,
      status: op.status === 'blocked' ? 'blocked' : 'conflict',
      attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
      updated_at: now,
      last_error: reason,
    };
    await insertSyncOp(tx, row);
    await rememberSyncVersion(tx, row, 'local', reason, now);
  };

  for (const op of restored.values()) {
    if (localIds.has(op.op_id) || op.status === 'acked') continue;
    const reason = isHeld(op) ? (op.last_error ?? 'conflict') : 'restored_backup_operation';
    await holdRestored(op, reason);
  }

  for (const op of local) {
    const existing = restored.get(op.op_id);
    if (!existing) {
      if (op.status === 'acked') await insertSyncOp(tx, { ...op, seq: take(Number(op.seq)) });
      else await insertLocal(op, op.op_id, take(Number(op.seq)), isHeld(op) ? (op.last_error ?? 'conflict') : 'restored_pending_operation');
      continue;
    }
    if (!sameOperation(existing, op)) {
      await reconcileDivergent(tx, op, existing, {
        now,
        nextSeq: fresh,
        known: (id) => localById.get(id) ?? restored.get(id),
      });
      continue;
    }
    const attempts = Math.max(Number(op.attempt_count), Number(existing.attempt_count));
    const acked = op.status === 'acked' ? op : existing.status === 'acked' ? existing : null;
    if (acked) {
      await tx.run(
        `UPDATE sync_outbox SET status = 'acked', ack_proof = ?, attempt_count = ?, updated_at = ? WHERE op_id = ?`,
        [acked.ack_proof, attempts, acked.updated_at, op.op_id],
      );
      if (isHeld(op) || isHeld(existing)) await rememberSyncVersion(tx, isArchivedAck(op) ? existing : op, 'local', 'conflict', now);
      if (isArchivedAck(op) && !isArchivedAck(existing)) {
        await tx.run('UPDATE sync_outbox SET payload = ? WHERE op_id = ?', [op.payload, op.op_id]);
      }
      continue;
    }
    if (isHeld(op) || isHeld(existing)) {
      const status = op.status === 'blocked' || existing.status === 'blocked' ? 'blocked' : 'conflict';
      const reason = (isHeld(op) ? op.last_error : existing.last_error) ?? 'conflict';
      await tx.run(
        `UPDATE sync_outbox SET status = ?, attempt_count = ?, last_error = ?, updated_at = ? WHERE op_id = ?`,
        [status, attempts, reason, now, op.op_id],
      );
      await rememberSyncVersion(tx, op, 'local', reason, now);
      continue;
    }
    if (wasSent(op) || wasSent(existing)) {
      await tx.run(
        `UPDATE sync_outbox SET status = 'retry', attempt_count = ?, updated_at = ? WHERE op_id = ?`,
        [Math.max(1, attempts), now, op.op_id],
      );
    }
  }

  // The restored content keeps its own revision, digest and deletion flag.
  // Only the counter and the highest known remote revision are merged.
  for (const entity of preserved.entities) {
    await tx.run(
      `INSERT INTO sync_entity_state
        (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at,
         revision_counter)
       VALUES (?, ?, ?, ?, 0, ?, ?, NULL, 0, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         revision_counter = MAX(revision_counter, local_revision, excluded.revision_counter),
         remote_revision = CASE WHEN excluded.remote_revision IS NULL THEN remote_revision
           ELSE MAX(COALESCE(remote_revision, 0), excluded.remote_revision) END`,
      [ownerId, appId, entity.entity_kind, entity.entity_id, entity.remote_revision, 0, now,
        Math.max(Number(entity.revision_counter), Number(entity.local_revision))],
    );
  }

  for (const tomb of preserved.tombstones) {
    await tx.run(
      `INSERT INTO sync_tombstones (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         deleted_at = MAX(deleted_at, excluded.deleted_at),
         local_revision = MAX(local_revision, excluded.local_revision)`,
      [ownerId, appId, tomb.entity_kind, tomb.entity_id, tomb.deleted_at, tomb.local_revision, tomb.parent_id],
    );
  }

  const conflicted = new Set(
    (await tx.getAll<{ entity_kind: string; entity_id: string }>('SELECT DISTINCT entity_kind, entity_id FROM sync_conflicts')).map(entityKey),
  );
  const deleted = new Set(
    (await tx.getAll<{ entity_kind: string; entity_id: string }>('SELECT entity_kind, entity_id FROM sync_tombstones')).map(entityKey),
  );
  const sendable = await tx.getAll<SyncOutboxRow>(
    "SELECT * FROM sync_outbox WHERE status IN ('pending', 'retry', 'in_flight') ORDER BY seq",
  );
  const done = new Set<string>();
  for (const op of sendable) {
    const key = entityKey(op);
    if (done.has(key)) continue;
    const revived = deleted.has(key) && op.op_kind !== 'delete' && op.entity_kind !== 'annotation';
    if (!conflicted.has(key) && !revived) continue;
    done.add(key);
    if (revived) await rememberSyncVersion(tx, op, 'restored', 'tombstone_recreation', now);
    await holdEntityOps(tx, op, now, 'restored');
  }
  await writeSyncMeta(tx, SYNC_META_NEXT_SEQ, String(next));
}

/**
 * Same op_id with different content. An acknowledged operation, or failing that
 * a sent one, keeps its identity and proof. The other version is isolated.
 */
async function reconcileDivergent(
  tx: OpeningsSqlDatabase,
  local: SyncOutboxRow,
  restored: SyncOutboxRow,
  ctx: { now: number; nextSeq: () => number; known: (id: string) => SyncOutboxRow | undefined },
): Promise<void> {
  const rank = (op: SyncOutboxRow) => (op.status === 'acked' ? 2 : wasSent(op) ? 1 : 0);
  const localWins = rank(local) > rank(restored);
  const keeper = localWins ? local : restored;
  const other = localWins ? restored : local;
  const keeperOrigin = localWins ? 'local' : 'restored';
  const otherOrigin = localWins ? 'restored' : 'local';
  const reason = `restored_divergent_operation:${local.op_id}`;
  const isolated = (op: SyncOutboxRow, opId: string, seq: number): SyncOutboxRow => ({
    ...op,
    op_id: opId,
    seq,
    status: op.status === 'blocked' ? 'blocked' : 'conflict',
    attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
    updated_at: ctx.now,
    last_error: reason,
    ack_proof: null,
  });

  await tx.run('DELETE FROM sync_outbox WHERE op_id = ?', [restored.op_id]);
  await insertSyncOp(
    tx,
    keeper.status === 'acked'
      ? { ...keeper, seq: restored.seq }
      : isolated(keeper, keeper.op_id, Number(restored.seq)),
  );
  if (isArchivedAck(keeper)) {
    const payload = JSON.stringify({ op_id: keeper.op_id, digest: keeper.digest, ack_proof: keeper.ack_proof, archived: true });
    await rememberSyncVersion(tx, { ...keeper, payload }, keeperOrigin, reason, ctx.now);
  } else await rememberSyncVersion(tx, keeper, keeperOrigin, reason, ctx.now);

  if (other.status === 'acked') {
    // Two different acknowledgements for one op_id: keep the second proof verbatim.
    const payload = JSON.stringify(isArchivedAck(other)
      ? { op_id: other.op_id, digest: other.digest, ack_proof: other.ack_proof, archived: true }
      : { op_id: other.op_id, digest: other.digest, ack_proof: other.ack_proof, payload: other.payload });
    await rememberSyncVersion(tx, { ...other, payload }, otherOrigin, 'divergent_acknowledgement', ctx.now);
    return;
  }
  const tag = (await syncPayloadDigest(
    JSON.stringify([other.entity_kind, other.entity_id, other.digest, other.local_revision, other.op_kind, other.base_revision]),
  )).slice(0, 16);
  const derived = `${local.op_id}~${tag}`;
  const present = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [derived]);
  if (!present && !ctx.known(derived)) await insertSyncOp(tx, isolated(other, derived, ctx.nextSeq()));
  await rememberSyncVersion(tx, { ...other, op_id: derived }, otherOrigin, reason, ctx.now);
}

const activeRestores = new Map<string, Promise<unknown>>();

/** Serialize restores of one database inside this process. */
export async function withSyncRestore<T>(activeDb: string, work: () => Promise<T>): Promise<T> {
  const previous = activeRestores.get(activeDb) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(work);
  activeRestores.set(activeDb, run);
  try {
    return await run;
  } finally {
    if (activeRestores.get(activeDb) === run) activeRestores.delete(activeDb);
  }
}

export function syncRestoreInFlight(activeDb: string): boolean {
  return activeRestores.has(activeDb);
}

export function syncReconcileJournalPath(root: string): string {
  return joinBackupPath(root, 'sync-reconcile.journal.json');
}

function parseJournal(raw: string): SyncReconcileJournal {
  if (!raw.trim()) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_empty');
  try {
    const j = JSON.parse(raw) as SyncReconcileJournal;
    const p = j.preserved;
    if (
      j.version === 1 &&
      typeof j.id === 'string' && j.id.length > 0 &&
      (j.kind === 'local' || j.kind === 'cloud') &&
      typeof j.activeDb === 'string' && j.activeDb.length > 0 &&
      typeof j.owner === 'string' && j.owner.length > 0 &&
      typeof j.hadActive === 'boolean' &&
      [j.sourceFingerprint, j.sourceSha256, j.targetSha256].every((v) => typeof v === 'string') &&
      Number.isSafeInteger(j.at) &&
      p && p.ownerId === j.owner && typeof p.appId === 'string' &&
      [p.nextSeq, p.restoreEpoch, p.prunedSeq].every(Number.isSafeInteger) &&
      [p.pending, p.acked, p.conflicts, p.tombstones, p.entities].every(Array.isArray)
    ) {
      return j;
    }
  } catch {
    // Never include journal content in the diagnostic.
  }
  throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
}

async function decodeJournal(raw: string): Promise<SyncReconcileJournal> {
  if (!raw.trim()) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_empty');
  const cut = raw.indexOf('\n');
  const body = cut < 0 ? '' : raw.slice(cut + 1);
  if (!body || raw.slice(0, cut) !== (await syncPayloadDigest(body))) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
  }
  return parseJournal(body);
}

export async function readSyncReconcileJournal(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<SyncReconcileJournal | null> {
  const raw = await runtime.fs.readText(syncReconcileJournalPath(root));
  return raw == null ? null : decodeJournal(raw);
}

/** A file restore journal that names a reconciliation requires that reconciliation journal. */
export async function assertSyncReconcileLinked(
  runtime: GenerationBackupRuntime,
  root: string,
  expected: string | undefined,
): Promise<void> {
  if (!expected) return;
  const journal = await readSyncReconcileJournal(runtime, root);
  if (!journal) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_missing');
  if (journal.id !== expected) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
}

type SyncReconcileObligation = Omit<SyncReconcileJournal, 'preserved'>;

/** Kept beside the database, apart from the journal, until reconciliation is settled. */
export function syncReconcileObligationPath(activeDb: string): string {
  return `${activeDb}.sync-required`;
}

async function readObligation(runtime: GenerationBackupRuntime, activeDb: string): Promise<SyncReconcileObligation | null> {
  const raw = await runtime.fs.readText(syncReconcileObligationPath(activeDb));
  if (raw == null) return null;
  const cut = raw.indexOf('\n');
  const body = cut < 0 ? '' : raw.slice(cut + 1);
  if (body && raw.slice(0, cut) === (await syncPayloadDigest(body))) {
    try {
      const o = JSON.parse(body) as SyncReconcileObligation;
      if (
        o.version === 1 && typeof o.id === 'string' && o.id && typeof o.owner === 'string' &&
        o.activeDb === activeDb && typeof o.hadActive === 'boolean' &&
        [o.sourceFingerprint, o.sourceSha256, o.targetSha256].every((v) => typeof v === 'string')
      ) return o;
    } catch {
      // Reported below without content.
    }
  }
  throw new SqlitePreviewError('sqlitepreview_sync_reconcile_obligation_unreadable');
}

export async function syncReconcilePending(runtime: GenerationBackupRuntime, root: string, activeDb: string): Promise<boolean> {
  return (await runtime.fs.exists(syncReconcileJournalPath(root))) || (await runtime.fs.exists(syncReconcileObligationPath(activeDb)));
}

// Same publication rules as the cloud restore journal: the published file stays
// authoritative until a verified temporary file replaces it by rename.
async function publishSealed(runtime: GenerationBackupRuntime, target: string, value: object) {
  const fs = runtime.fs;
  const dir = backupDirname(target);
  await fs.mkdir(dir);
  const temp = `${target}.tmp`;
  const body = JSON.stringify(value);
  const sealed = `${await syncPayloadDigest(body)}\n${body}`;
  try {
    await fs.writeText(temp, sealed);
    await fs.syncFile?.(temp);
    if ((await fs.readText(temp)) !== sealed) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_incomplete');
    await fs.rename(temp, target);
    await fs.syncDir?.(dir);
  } catch (error) {
    throw storageFailure(error);
  }
}

async function writeJournal(runtime: GenerationBackupRuntime, root: string, journal: SyncReconcileJournal) {
  parseJournal(JSON.stringify(journal));
  await publishSealed(runtime, syncReconcileJournalPath(root), journal);
  await faults?.afterJournal?.();
  const { preserved: _preserved, ...obligation } = journal;
  await publishSealed(runtime, syncReconcileObligationPath(journal.activeDb), obligation);
}

async function clearJournal(runtime: GenerationBackupRuntime, root: string, activeDb: string) {
  // The journal goes first: a remaining obligation is settled from the database state.
  for (const target of [syncReconcileJournalPath(root), syncReconcileObligationPath(activeDb)]) {
    await runtime.fs.remove(`${target}.tmp`);
    await runtime.fs.remove(target);
    await runtime.fs.syncDir?.(backupDirname(target));
  }
}

/** Only after the account database itself was purged. */
export async function clearPurgedSyncReconcile(runtime: GenerationBackupRuntime, root: string, activeDb: string) {
  if (await runtime.fs.exists(activeDb)) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
  if (await syncReconcilePending(runtime, root, activeDb)) await clearJournal(runtime, root, activeDb);
}

async function withDatabase<T>(
  runtime: GenerationBackupRuntime,
  path: string,
  work: (db: OpeningsSqlDatabase) => Promise<T>,
): Promise<T> {
  if (!runtime.openDatabase) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_unavailable');
  if (!(await runtime.fs.exists(path))) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_database_missing');
  const db = await runtime.openDatabase(path);
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

async function fileRestorePending(runtime: GenerationBackupRuntime, root: string): Promise<boolean> {
  return (
    (await runtime.fs.exists(joinBackupPath(root, 'restore.journal.json'))) ||
    (await runtime.fs.exists(joinBackupPath(root, 'cloud-restore.journal.json')))
  );
}

async function fingerprint(db: OpeningsSqlDatabase): Promise<string> {
  const state = await captureSyncStateBeforeRestore(db);
  let business = await sqliteCloudLogicalDigest(db);
  if (!business) {
    const tables = await db.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
    );
    const parts: string[] = [];
    for (const { name } of tables) {
      const rows = await db.getAll(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
      parts.push(await syncPayloadDigest(JSON.stringify([name, rows.map((row) => JSON.stringify(row)).sort()])));
    }
    business = parts.join('|');
  }
  const reconciled = (await hasSyncFoundation(db)) ? await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED) : null;
  return syncPayloadDigest(JSON.stringify([business, reconciled, state]));
}

async function fileSha(runtime: GenerationBackupRuntime, path: string): Promise<string> {
  return (await fileDigest(runtime, path)).sha256;
}

/** Capture the closed active database and publish the reconciliation journal before any swap. */
export async function beginSyncReconcile(
  runtime: GenerationBackupRuntime,
  input: { root: string; activeDb: string; owner: string; kind: 'local' | 'cloud'; targetSha256: string },
): Promise<SyncReconcileJournal> {
  if (await fileRestorePending(runtime, input.root)) throw new SqlitePreviewError('sqlitepreview_restore_interrupted');
  await resumeSyncReconcileJournal(runtime, input.root, input.activeDb, input.owner);
  const id = await runtime.randomHex(16);
  const hadActive = await runtime.fs.exists(input.activeDb);
  let preserved = emptyState(input.owner, null);
  let sourceFingerprint = '';
  let sourceSha256 = '';
  if (hadActive) {
    [preserved, sourceFingerprint] = await withDatabase(runtime, input.activeDb, async (db) => {
      if ((await ownerOf(db)) !== input.owner) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
      return [await captureSyncStateBeforeRestore(db), await fingerprint(db)] as const;
    });
    sourceSha256 = await fileSha(runtime, input.activeDb);
  }
  preserved = { ...preserved, installId: preserved.installId ?? (await newInstallId()) };
  const journal: SyncReconcileJournal = {
    version: 1,
    id,
    kind: input.kind,
    activeDb: input.activeDb,
    owner: input.owner,
    hadActive,
    sourceFingerprint,
    sourceSha256,
    targetSha256: input.targetSha256,
    at: Date.now(),
    preserved,
  };
  await writeJournal(runtime, input.root, journal);
  await faults?.afterCapture?.();
  return journal;
}

/**
 * Settle a reconciliation left by an interruption. Call only after the file
 * restore journals are settled and before the database is reopened.
 */
export async function resumeSyncReconcileJournal(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string,
  owner: string,
): Promise<'idle' | 'discarded' | 'reconciled'> {
  const obligation = await readObligation(runtime, activeDb);
  const journal = (await runtime.fs.exists(root)) ? await readSyncReconcileJournal(runtime, root) : null;
  const record = journal ?? obligation;
  if (!record) return 'idle';
  if (record.activeDb !== activeDb || record.owner !== owner || (obligation && obligation.id !== record.id)) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
  }
  if (await fileRestorePending(runtime, root)) throw new SqlitePreviewError('sqlitepreview_restore_interrupted');
  if (!record.hadActive && !(await runtime.fs.exists(activeDb))) {
    await clearJournal(runtime, root, activeDb);
    return 'discarded';
  }
  await faults?.beforeReconcile?.();
  const sha = (await runtime.fs.exists(activeDb)) ? await fileSha(runtime, activeDb) : '';
  const outcome = await withDatabase(runtime, activeDb, async (db) => {
    if ((await ownerOf(db)) !== owner) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    const done = (await hasSyncFoundation(db)) && (await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED)) === record.id;
    if (done) return 'reconciled' as const;
    if (record.hadActive) {
      const swappedBytes = sha === record.targetSha256 && sha !== record.sourceSha256;
      if (!swappedBytes && (await fingerprint(db)) === record.sourceFingerprint) return 'discarded' as const;
    }
    if (!journal) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_missing');
    await reconcileSyncStateAfterRestore(db, journal.preserved, journal);
    return 'reconciled' as const;
  });
  await faults?.afterReconcile?.();
  await clearJournal(runtime, root, activeDb);
  await faults?.afterClear?.();
  return outcome;
}
