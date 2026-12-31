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
import { META } from './technical.ts';
import { entityConflictOpen } from './conflictState.ts';
import { readSyncMeta, writeSyncMeta } from './migrate.ts';
import {
  SYNC_ACKED_RETENTION_MS,
  SYNC_ENTITY_KINDS,
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
  SYNC_META_PRUNED_SEQ,
  SYNC_META_RESTORE_EPOCH,
  SYNC_TOMBSTONE_RETENTION_MS,
  type SyncConflictOrigin,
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
  origin_install_id: string;
  restore_epoch: number;
};

export type SyncConflictVersion = {
  version_id: string;
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  op_id: string | null;
  op_kind: string;
  revision: number;
  digest: string;
  payload: string;
  origin: string;
  reason: string;
  created_at: number;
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
       digest, payload, status, created_at, updated_at, attempt_count, last_error, ack_proof,
       origin_install_id, restore_epoch)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.op_id, row.owner_id, row.app_id, row.seq, row.entity_kind, row.entity_id, row.op_kind,
      row.local_revision, row.base_revision, row.digest, row.payload, row.status, row.created_at,
      row.updated_at, row.attempt_count, row.last_error, row.ack_proof, row.origin_install_id, row.restore_epoch,
    ],
  );
}

export async function insertSyncConflictVersion(db: OpeningsSqlDatabase, v: SyncConflictVersion): Promise<void> {
  await db.run(
    `INSERT INTO sync_conflicts
      (version_id, owner_id, app_id, entity_kind, entity_id, op_id, op_kind, revision, digest, payload, origin, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(version_id) DO NOTHING`,
    [v.version_id, v.owner_id, v.app_id, v.entity_kind, v.entity_id, v.op_id, v.op_kind, v.revision,
      v.digest, v.payload, v.origin, v.reason, v.created_at],
  );
}

/** Append one unresolved version. The same content is stored once, however often it is seen. */
export async function rememberSyncVersion(
  db: OpeningsSqlDatabase,
  op: Pick<SyncOutboxRow, 'owner_id' | 'app_id' | 'entity_kind' | 'entity_id' | 'op_kind' | 'payload' | 'local_revision'> & {
    op_id: string | null;
  },
  origin: SyncConflictOrigin,
  reason: string,
  now: number,
): Promise<string> {
  const digest = await syncPayloadDigest(op.payload);
  const versionId = await syncVersionId(op, digest);
  await insertSyncConflictVersion(db, {
    version_id: versionId,
    owner_id: op.owner_id,
    app_id: op.app_id,
    entity_kind: op.entity_kind,
    entity_id: op.entity_id,
    op_id: op.op_id,
    op_kind: op.op_kind,
    revision: Number(op.local_revision),
    digest,
    payload: op.payload,
    origin,
    reason,
    created_at: now,
  });
  return versionId;
}

export function syncVersionId(
  op: Pick<SyncOutboxRow, 'owner_id' | 'app_id' | 'entity_kind' | 'entity_id' | 'op_kind' | 'local_revision'>, digest: string,
): Promise<string> {
  return syncPayloadDigest(JSON.stringify([op.owner_id, op.app_id, op.entity_kind, op.entity_id, op.op_kind, Number(op.local_revision), digest]));
}

export async function listSyncConflictVersions(
  db: OpeningsSqlDatabase,
  ownerId: string,
  entityKind: SyncEntityKind,
  entityId: string,
): Promise<SyncConflictVersion[]> {
  const scope = await assertSyncScope(db, ownerId);
  return db.getAll<SyncConflictVersion>(
    `SELECT * FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
     ORDER BY revision, version_id`,
    [scope.ownerId, scope.appId, entityKind, entityId],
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
  const state = await db.getFirst<{
    local_revision: number; revision_counter: number; base_revision: number; remote_revision: number | null;
  }>(
    `SELECT local_revision, revision_counter, base_revision, remote_revision FROM sync_entity_state WHERE ${where}`,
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
  const recordedConflict = await entityConflictOpen(db, ownerId, appId, mutation.entityKind, mutation.entityId);
  const conflictRevision = await db.getFirst<{ n: number | null }>(
    `SELECT MAX(revision) AS n FROM sync_conflicts WHERE ${where} AND origin != 'remote'`,
    key,
  );
  const previousRevision = Math.max(
    Number(state?.local_revision ?? 0),
    Number(state?.revision_counter ?? 0),
    Number(conflictRevision?.n ?? 0),
    Number(tombstone?.local_revision ?? 0),
    Number(latest?.local_revision ?? 0),
  );
  const revision = mutation.localRevision > previousRevision ? mutation.localRevision : previousRevision + 1;
  const baseRevision = Number(state?.base_revision ?? 0);
  await db.run(
    `INSERT INTO sync_entity_state
      (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at,
       revision_counter)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
       local_revision = excluded.local_revision,
       revision_counter = excluded.revision_counter,
       digest = excluded.digest,
       deleted = excluded.deleted,
       updated_at = excluded.updated_at`,
    [...key, revision, state?.remote_revision ?? null, baseRevision, digest, mutation.opKind === 'delete' ? 1 : 0, now, revision],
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

  if (latest && !held && latest.status === 'pending' && neverSent(latest) &&
      !(await readSyncMeta(db, META.obligation + latest.op_id))) {
    await db.run(
      `UPDATE sync_outbox
       SET op_kind = ?, local_revision = ?, digest = ?, payload = ?, updated_at = ?
       WHERE op_id = ? AND status = 'pending' AND attempt_count = 0 AND ack_proof IS NULL`,
      [coalescedKind(latest.op_kind, mutation.opKind), revision, digest, mutation.payload, now, latest.op_id],
    );
    return latest.op_id;
  }

  const installId = await readSyncMeta(db, SYNC_META_INSTALL_ID);
  if (!installId) throw new SqlitePreviewError('sqlitepreview_sync_install_missing');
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
    origin_install_id: installId,
    restore_epoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0'),
  };
  await insertSyncOp(db, row);
  if (held) {
    if (latest && !unresolved) await rememberSyncVersion(db, latest, 'local', reason, now);
    await rememberSyncVersion(db, row, 'local', reason, now);
    await holdEntityOps(db, row, now);
  }
  return row.op_id;
}

/** No other operation of a conflicted entity may stay sendable. */
export async function holdEntityOps(
  db: OpeningsSqlDatabase,
  op: Pick<SyncOutboxRow, 'owner_id' | 'app_id' | 'entity_kind' | 'entity_id'>,
  now: number,
  origin: SyncConflictOrigin = 'local',
): Promise<void> {
  const key = [op.owner_id, op.app_id, op.entity_kind, op.entity_id];
  const where = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
  const rows = await db.getAll<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE ${where} AND status IN ('pending', 'retry', 'in_flight')`,
    key,
  );
  for (const row of rows) {
    await rememberSyncVersion(db, row, origin, 'entity_in_conflict', now);
    await db.run(
      `UPDATE sync_outbox SET status = 'conflict', last_error = COALESCE(last_error, 'entity_in_conflict'), updated_at = ?
       WHERE op_id = ?`,
      [now, row.op_id],
    );
  }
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
    const conflict = await entityConflictOpen(tx, row.owner_id, row.app_id, row.entity_kind, row.entity_id);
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
  remoteRevision?: number,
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
    if (row.entity_kind==='game') {
      const prefix = META.savedNote + row.entity_id + ':';
      await tx.run(`DELETE FROM sync_meta WHERE key>=? AND key<? AND
        CASE WHEN json_valid(value) THEN json_extract(value,'$.parentRevision')<=? ELSE 0 END`,
        [prefix,META.savedNote+row.entity_id+';',row.local_revision]);
    }
    if (remoteRevision !== undefined) {
      if (!Number.isSafeInteger(remoteRevision) || remoteRevision < 0) {
        throw new SqlitePreviewError('sqlitepreview_sync_revision_invalid');
      }
      await tx.run(
        `UPDATE sync_entity_state
         SET remote_revision = MAX(COALESCE(remote_revision, 0), ?), base_revision = MAX(base_revision, ?)
         WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?`,
        [remoteRevision, remoteRevision, row.owner_id, row.app_id, row.entity_kind, row.entity_id],
      );
    }
  });
}

export async function markSyncOpRetry(db: OpeningsSqlDatabase, opId: string, error: string, scope?: SyncScope): Promise<void> {
  await db.withTransaction(async (tx) => applyTransition(tx, await scopedOp(tx, opId, scope), 'retry', { error }));
}

export async function markSyncOpBlocked(db: OpeningsSqlDatabase, opId: string, error: string, scope?: SyncScope): Promise<void> {
  await db.withTransaction(async (tx) => {
    const row = await scopedOp(tx, opId, scope);
    await applyTransition(tx, row, 'blocked', { error });
    const now = Date.now();
    await rememberSyncVersion(tx, row, 'local', 'blocked', now);
    await holdEntityOps(tx, row, now);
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
    await rememberSyncVersion(tx, row, 'local', 'conflict', now);
    if (remote.payload || remote.revision) {
      await rememberSyncVersion(
        tx,
        { ...row, op_id: null, op_kind: 'update', payload: remote.payload, local_revision: remote.revision },
        'remote',
        'conflict',
        now,
      );
    }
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
    const before = await tx.getFirst<{ n: number; m: number | null }>(
      `SELECT COUNT(*) AS n, MAX(seq) AS m FROM sync_outbox WHERE status = 'acked' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM sync_meta WHERE key = '${META.obligation}' || sync_outbox.op_id)`,
      [cutoff],
    );
    if (before?.m != null) {
      const pruned = Number((await readSyncMeta(tx, SYNC_META_PRUNED_SEQ)) ?? '0');
      await writeSyncMeta(tx, SYNC_META_PRUNED_SEQ, String(Math.max(pruned, Number(before.m))));
    }
    await tx.run(`DELETE FROM sync_outbox WHERE status = 'acked' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM sync_meta WHERE key = '${META.obligation}' || sync_outbox.op_id)`, [cutoff]);
    return Number(before?.n ?? 0);
  });
}

/** Expire old tombstones only when nothing unresolved remains for their entity. */
export async function pruneSyncTombstones(db: OpeningsSqlDatabase, now = Date.now()): Promise<number> {
  const cutoff = now - SYNC_TOMBSTONE_RETENTION_MS;
  const eligible = `deleted_at < ?
    AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.owner_id = sync_tombstones.owner_id AND o.app_id = sync_tombstones.app_id
      AND o.entity_kind = sync_tombstones.entity_kind AND o.entity_id = sync_tombstones.entity_id AND o.status != 'acked')
    AND NOT EXISTS (SELECT 1 FROM sync_conflicts c WHERE c.owner_id = sync_tombstones.owner_id AND c.app_id = sync_tombstones.app_id
      AND c.entity_kind = sync_tombstones.entity_kind AND c.entity_id = sync_tombstones.entity_id)`;
  return db.withTransaction(async (tx) => {
    const before = await tx.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_tombstones WHERE ${eligible}`, [cutoff]);
    await tx.run(`DELETE FROM sync_tombstones WHERE ${eligible}`, [cutoff]);
    return Number(before?.n ?? 0);
  });
}

export async function readSyncInstallId(db: OpeningsSqlDatabase): Promise<string | null> {
  return readSyncMeta(db, 'install_id');
}

export async function readSyncAppId(db: OpeningsSqlDatabase): Promise<string | null> {
  return readSyncMeta(db, SYNC_META_APP_ID);
}
