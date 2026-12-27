/**
 * Transactional outbox for the local sync foundation.
 * Recording is inactive until the local foundation is explicitly armed.
 * Arming never opens the network and never reactivates CloudSyncEngine.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { randomBackupHex, sha256Bytes } from '../backupDigest.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { syncAppIdFromEnv } from './appId.ts';
import { readSyncMeta, writeSyncMeta } from './migrate.ts';
import {
  SYNC_ACKED_RETENTION_MS,
  SYNC_ENTITY_KINDS,
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_NEXT_SEQ,
  SYNC_OP_KINDS,
  type SyncEntityKind,
  type SyncOpKind,
  type SyncOutboxStatus,
} from './schema.ts';

export type SyncMutation = {
  ownerId: string;
  entityKind: SyncEntityKind;
  entityId: string;
  opKind: SyncOpKind;
  localRevision: number;
  payload: string;
  parentId?: string | null;
};

export type SyncOutboxRow = {
  op_id: string;
  owner_id: string;
  app_id: string;
  seq: number;
  entity_kind: string;
  entity_id: string;
  op_kind: string;
  local_revision: number;
  base_revision: number;
  digest: string;
  payload: string;
  status: SyncOutboxStatus;
  created_at: number;
  updated_at: number;
  attempt_count: number;
  last_error: string | null;
  ack_proof: string | null;
};

export type SyncScope = { ownerId: string; appId: string };

let mutationFault: 'mutation' | 'outbox' | null = null;

export function setSyncMutationFaultForTests(next: 'mutation' | 'outbox' | null): void {
  mutationFault = next;
}

export function syncMutationFault(): 'mutation' | 'outbox' | null {
  return mutationFault;
}

export async function syncPayloadDigest(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text));
}

async function newOpId(): Promise<string> {
  return `op-${await randomBackupHex(16)}`;
}

export async function isLocalSyncArmed(db: OpeningsSqlDatabase): Promise<boolean> {
  return (await readSyncMeta(db, SYNC_META_ARMED)) === '1';
}

/** Test and controlled-environment switch. Not a product setting and not a network toggle. */
export async function armLocalSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await writeSyncMeta(db, SYNC_META_ARMED, '1');
}

export async function disarmLocalSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await db.run(`UPDATE sync_meta SET value = '0' WHERE key = ?`, [SYNC_META_ARMED]);
}

/**
 * Allowed status changes. An unresolved conflict never returns to a sendable
 * state. acked and blocked are final.
 */
export const SYNC_STATUS_TRANSITIONS: Readonly<Record<SyncOutboxStatus, readonly SyncOutboxStatus[]>> = {
  pending: ['in_flight', 'conflict', 'blocked'],
  retry: ['in_flight', 'conflict', 'blocked'],
  in_flight: ['acked', 'retry', 'conflict', 'blocked'],
  conflict: ['blocked'],
  blocked: [],
  acked: [],
};

export function canTransitionSyncStatus(from: SyncOutboxStatus, to: SyncOutboxStatus): boolean {
  return SYNC_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

/** The database owner and the running application must match the requested scope. */
export async function assertSyncScope(
  db: OpeningsSqlDatabase,
  ownerId: string,
  appId?: string,
): Promise<SyncScope> {
  const owner = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
    SQLITE_PREVIEW_META.owner,
  ]);
  if (!owner?.value || owner.value !== ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  const stored = await readSyncMeta(db, SYNC_META_APP_ID);
  if (!stored) throw new SqlitePreviewError('sqlitepreview_sync_app_missing');
  if (stored !== syncAppIdFromEnv() || (appId !== undefined && appId !== stored)) {
    throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  }
  return { ownerId, appId: stored };
}

export async function syncSequenceFloor(db: OpeningsSqlDatabase): Promise<number> {
  const raw = await readSyncMeta(db, SYNC_META_NEXT_SEQ);
  const stored = Number(raw ?? '1');
  if (!Number.isSafeInteger(stored) || stored < 1) throw new SqlitePreviewError('sqlitepreview_sync_seq_invalid');
  const max = await db.getFirst<{ n: number | null }>('SELECT MAX(seq) AS n FROM sync_outbox');
  return Math.max(stored, Number(max?.n ?? 0) + 1);
}

/** Caller must hold the write transaction. */
export async function allocateSyncSeq(db: OpeningsSqlDatabase): Promise<number> {
  const seq = await syncSequenceFloor(db);
  if (!Number.isSafeInteger(seq + 1)) throw new SqlitePreviewError('sqlitepreview_sync_seq_invalid');
  await writeSyncMeta(db, SYNC_META_NEXT_SEQ, String(seq + 1));
  return seq;
}

export async function insertSyncOp(db: OpeningsSqlDatabase, row: SyncOutboxRow): Promise<void> {
  await db.run(
    `INSERT INTO sync_outbox
      (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
       digest, payload, status, created_at, updated_at, attempt_count, last_error, ack_proof)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.op_id, row.owner_id, row.app_id, row.seq, row.entity_kind, row.entity_id, row.op_kind,
      row.local_revision, row.base_revision, row.digest, row.payload, row.status, row.created_at,
      row.updated_at, row.attempt_count, row.last_error, row.ack_proof,
    ],
  );
}

/** Keep the first recorded conflict for an entity. Later versions stay in their own outbox rows. */
export async function rememberSyncConflict(
  db: OpeningsSqlDatabase,
  op: Pick<SyncOutboxRow, 'owner_id' | 'app_id' | 'entity_kind' | 'entity_id' | 'payload' | 'local_revision'>,
  otherPayload: string,
  otherRevision: number,
  now: number,
): Promise<void> {
  await db.run(
    `INSERT INTO sync_conflicts
      (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO NOTHING`,
    [op.owner_id, op.app_id, op.entity_kind, op.entity_id, op.payload, otherPayload, op.local_revision, otherRevision, now],
  );
}

function neverSent(row: SyncOutboxRow): boolean {
  return Number(row.attempt_count) === 0 && row.ack_proof == null;
}

function coalescedKind(previous: string, next: SyncOpKind): string {
  if (previous === 'create' && next !== 'delete') return 'create';
  return next;
}

/**
 * Record one syncable mutation. Caller must already be inside the business transaction.
 * When the foundation is disarmed, this is a no-op and the business write still commits.
 */
export async function recordSyncMutation(db: OpeningsSqlDatabase, mutation: SyncMutation): Promise<string | null> {
  if (!(await isLocalSyncArmed(db))) return null;
  if (mutationFault === 'outbox') throw new SqlitePreviewError('sqlitepreview_sync_outbox_failed');
  const { ownerId, appId } = await assertSyncScope(db, mutation.ownerId);
  if (
    !SYNC_ENTITY_KINDS.includes(mutation.entityKind) ||
    !SYNC_OP_KINDS.includes(mutation.opKind) ||
    !mutation.entityId ||
    !Number.isSafeInteger(mutation.localRevision) ||
    mutation.localRevision < 1
  ) {
    throw new SqlitePreviewError('sqlitepreview_sync_mutation_invalid');
  }
  const key = [ownerId, appId, mutation.entityKind, mutation.entityId];
  const where = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
  const digest = await syncPayloadDigest(mutation.payload);
  const now = Date.now();
  const state = await db.getFirst<{ local_revision: number; base_revision: number; remote_revision: number | null }>(
    `SELECT local_revision, base_revision, remote_revision FROM sync_entity_state WHERE ${where}`,
    key,
  );
  const tombstone = await db.getFirst<{ local_revision: number }>(
    `SELECT local_revision FROM sync_tombstones WHERE ${where}`,
    key,
  );
  const latest = await db.getFirst<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE ${where} ORDER BY seq DESC LIMIT 1`,
    key,
  );
  const unresolved = await db.getFirst<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE ${where} AND status IN ('conflict', 'blocked') ORDER BY seq DESC LIMIT 1`,
    key,
  );
  const recordedConflict = await db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${where}`, key);
  const previousRevision = Math.max(
    Number(state?.local_revision ?? 0),
    Number(tombstone?.local_revision ?? 0),
    Number(latest?.local_revision ?? 0),
  );
  const revision = mutation.localRevision > previousRevision ? mutation.localRevision : previousRevision + 1;
  const baseRevision = state?.remote_revision ?? state?.base_revision ?? 0;
  await db.run(
    `INSERT INTO sync_entity_state
      (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
       local_revision = excluded.local_revision,
       digest = excluded.digest,
       deleted = excluded.deleted,
       updated_at = excluded.updated_at`,
    [...key, revision, state?.remote_revision ?? null, baseRevision, digest, mutation.opKind === 'delete' ? 1 : 0, now],
  );

  // A move comment is a reusable slot of its game. Folders and games are never revived silently.
  const revives = Boolean(tombstone) && mutation.opKind !== 'delete';
  const revivalConflict = revives && mutation.entityKind !== 'annotation';
  if (mutation.opKind === 'delete') {
    await db.run(
      `INSERT INTO sync_tombstones
        (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         deleted_at = excluded.deleted_at,
         local_revision = excluded.local_revision,
         parent_id = excluded.parent_id`,
      [...key, now, revision, mutation.parentId ?? null],
    );
  } else if (revives && !revivalConflict) {
    await db.run(`DELETE FROM sync_tombstones WHERE ${where}`, key);
  }

  const held = Boolean(unresolved || recordedConflict || revivalConflict);
  const reason = revivalConflict ? 'tombstone_recreation' : 'conflict_followup';

  if (latest && neverSent(latest)) {
    const mergePending = !held && latest.status === 'pending';
    const mergeFollowup =
      held &&
      latest.status === 'conflict' &&
      (latest.last_error === 'conflict_followup' || latest.last_error === 'tombstone_recreation');
    if (mergePending || mergeFollowup) {
      await db.run(
        `UPDATE sync_outbox
         SET op_kind = ?, local_revision = ?, digest = ?, payload = ?, updated_at = ?
         WHERE op_id = ? AND status = ? AND attempt_count = 0`,
        [coalescedKind(latest.op_kind, mutation.opKind), revision, digest, mutation.payload, now, latest.op_id, latest.status],
      );
      return latest.op_id;
    }
  }

  const row: SyncOutboxRow = {
    op_id: await newOpId(),
    owner_id: ownerId,
    app_id: appId,
    seq: await allocateSyncSeq(db),
    entity_kind: mutation.entityKind,
    entity_id: mutation.entityId,
    op_kind: mutation.opKind,
    local_revision: revision,
    base_revision: baseRevision,
    digest,
    payload: mutation.payload,
    status: held ? 'conflict' : 'pending',
    created_at: now,
    updated_at: now,
    attempt_count: 0,
    last_error: held ? reason : null,
    ack_proof: null,
  };
  await insertSyncOp(db, row);
  if (held) {
    const other = unresolved ?? latest;
    await rememberSyncConflict(
      db,
      row,
      other?.payload ?? '',
      Number(other?.local_revision ?? tombstone?.local_revision ?? 0),
      now,
    );
    await holdEntityOps(db, row, now);
  }
  return row.op_id;
}

/** No other operation of a conflicted entity may stay sendable. */
export async function holdEntityOps(
  db: OpeningsSqlDatabase,
  op: Pick<SyncOutboxRow, 'owner_id' | 'app_id' | 'entity_kind' | 'entity_id'>,
  now: number,
): Promise<void> {
  await db.run(
    `UPDATE sync_outbox SET status = 'conflict', last_error = COALESCE(last_error, 'entity_in_conflict'), updated_at = ?
     WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
       AND status IN ('pending', 'retry', 'in_flight')`,
    [now, op.owner_id, op.app_id, op.entity_kind, op.entity_id],
  );
}

export async function listPendingSyncOps(db: OpeningsSqlDatabase, ownerId: string): Promise<SyncOutboxRow[]> {
  const scope = await assertSyncScope(db, ownerId);
  return db.getAll<SyncOutboxRow>(
    `SELECT * FROM sync_outbox
     WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight')
     ORDER BY seq ASC`,
    [scope.ownerId, scope.appId],
  );
}

async function scopedOp(db: OpeningsSqlDatabase, opId: string, scope?: SyncScope): Promise<SyncOutboxRow> {
  const row = await db.getFirst<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE op_id = ?`, [opId]);
  if (!row) throw new SqlitePreviewError('sqlitepreview_sync_op_missing');
  await assertSyncScope(db, row.owner_id, row.app_id);
  if (scope && scope.ownerId !== row.owner_id) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  if (scope && scope.appId !== row.app_id) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  return row;
}

async function applyTransition(
  db: OpeningsSqlDatabase,
  row: SyncOutboxRow,
  to: SyncOutboxStatus,
  extra: { proof?: string; error?: string } = {},
): Promise<void> {
  if (!canTransitionSyncStatus(row.status, to)) throw new SqlitePreviewError('sqlitepreview_sync_transition_refused');
  await db.run(
    `UPDATE sync_outbox
     SET status = ?, ack_proof = COALESCE(?, ack_proof), last_error = COALESCE(?, last_error),
         attempt_count = attempt_count + ?, updated_at = ?
     WHERE op_id = ? AND status = ?`,
    [to, extra.proof ?? null, extra.error ?? null, to === 'in_flight' ? 1 : 0, Date.now(), row.op_id, row.status],
  );
}

export async function markSyncOpInFlight(db: OpeningsSqlDatabase, opId: string, scope?: SyncScope): Promise<void> {
  await db.withTransaction(async (tx) => {
    const row = await scopedOp(tx, opId, scope);
    if (!canTransitionSyncStatus(row.status, 'in_flight')) {
      throw new SqlitePreviewError('sqlitepreview_sync_transition_refused');
    }
    const key = [row.owner_id, row.app_id, row.entity_kind, row.entity_id];
    const where = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
    const blocked = await tx.getFirst<{ n: number }>(
      `SELECT 1 AS n FROM sync_outbox WHERE ${where}
         AND (status IN ('conflict', 'blocked') OR (seq < ? AND status != 'acked')) LIMIT 1`,
      [...key, row.seq],
    );
    const conflict = await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${where}`, key);
    if (blocked || conflict) throw new SqlitePreviewError('sqlitepreview_sync_op_held');
    if ((await syncPayloadDigest(row.payload)) !== row.digest) {
      throw new SqlitePreviewError('sqlitepreview_sync_digest_mismatch');
    }
    await applyTransition(tx, row, 'in_flight');
  });
}

/** Proof bound to one operation and its content. */
export function syncAckProof(op: Pick<SyncOutboxRow, 'op_id' | 'digest'>): string {
  return `ack:${op.op_id}:${op.digest}`;
}

/** An operation is acked only from in_flight with a proof bound to it. 05B stores the proof; it does not publish. */
export async function acknowledgeSyncOp(
  db: OpeningsSqlDatabase,
  opId: string,
  proof: string,
  scope?: SyncScope,
): Promise<void> {
  if (!proof.trim()) throw new SqlitePreviewError('sqlitepreview_sync_ack_unproven');
  await db.withTransaction(async (tx) => {
    const row = await scopedOp(tx, opId, scope);
    if (row.status === 'acked') {
      if (row.ack_proof === proof) return;
      throw new SqlitePreviewError('sqlitepreview_sync_ack_mismatch');
    }
    if (proof !== syncAckProof(row) || (await syncPayloadDigest(row.payload)) !== row.digest) {
      throw new SqlitePreviewError('sqlitepreview_sync_ack_unproven');
    }
    await applyTransition(tx, row, 'acked', { proof });
  });
}

export async function markSyncOpRetry(db: OpeningsSqlDatabase, opId: string, error: string, scope?: SyncScope): Promise<void> {
  await db.withTransaction(async (tx) => applyTransition(tx, await scopedOp(tx, opId, scope), 'retry', { error }));
}

export async function markSyncOpBlocked(db: OpeningsSqlDatabase, opId: string, error: string, scope?: SyncScope): Promise<void> {
  await db.withTransaction(async (tx) => {
    const row = await scopedOp(tx, opId, scope);
    await applyTransition(tx, row, 'blocked', { error });
    await holdEntityOps(tx, row, Date.now());
  });
}

export async function markSyncOpConflict(
  db: OpeningsSqlDatabase,
  opId: string,
  remote: { payload: string; revision: number } = { payload: '', revision: 0 },
  scope?: SyncScope,
): Promise<void> {
  await db.withTransaction(async (tx) => {
    const row = await scopedOp(tx, opId, scope);
    await applyTransition(tx, row, 'conflict', { error: 'conflict' });
    const now = Date.now();
    await rememberSyncConflict(tx, row, remote.payload, remote.revision, now);
    await holdEntityOps(tx, row, now);
  });
}

/** After a restart, an operation left in flight may have reached the server. It is retried unchanged. */
export async function recoverInFlightSyncOps(db: OpeningsSqlDatabase, ownerId: string): Promise<void> {
  await db.withTransaction(async (tx) => {
    const scope = await assertSyncScope(tx, ownerId);
    await tx.run(
      `UPDATE sync_outbox SET status = 'retry', attempt_count = MAX(attempt_count, 1), updated_at = ?
       WHERE owner_id = ? AND app_id = ? AND status = 'in_flight'`,
      [Date.now(), scope.ownerId, scope.appId],
    );
  });
}

export async function pruneAckedSyncOps(db: OpeningsSqlDatabase, now = Date.now()): Promise<number> {
  const cutoff = now - SYNC_ACKED_RETENTION_MS;
  return db.withTransaction(async (tx) => {
    await writeSyncMeta(tx, SYNC_META_NEXT_SEQ, String(await syncSequenceFloor(tx)));
    const before = await tx.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'acked' AND updated_at < ?`,
      [cutoff],
    );
    await tx.run(`DELETE FROM sync_outbox WHERE status = 'acked' AND updated_at < ?`, [cutoff]);
    return Number(before?.n ?? 0);
  });
}

export async function readSyncInstallId(db: OpeningsSqlDatabase): Promise<string | null> {
  return readSyncMeta(db, 'install_id');
}

export async function readSyncAppId(db: OpeningsSqlDatabase): Promise<string | null> {
  return readSyncMeta(db, SYNC_META_APP_ID);
}
