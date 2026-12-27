/**
 * Transactional outbox for the local sync foundation.
 * Recording is inactive until the local foundation is explicitly armed.
 * Arming never opens the network and never reactivates CloudSyncEngine.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../errors.ts';
import { syncAppIdFromEnv } from './appId.ts';
import {
  SYNC_ACKED_RETENTION_MS,
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_NEXT_SEQ,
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

let mutationFault: 'mutation' | 'outbox' | null = null;

export function setSyncMutationFaultForTests(next: 'mutation' | 'outbox' | null): void {
  mutationFault = next;
}

export function syncMutationFault(): 'mutation' | 'outbox' | null {
  return mutationFault;
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const Crypto = await import('expo-crypto');
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
}

function newOpId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

async function meta(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM sync_meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function isLocalSyncArmed(db: OpeningsSqlDatabase): Promise<boolean> {
  const armed = await meta(db, SYNC_META_ARMED);
  return armed === '1';
}

/** Test and controlled-environment switch. Not a product setting and not a network toggle. */
export async function armLocalSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await db.run(
    `INSERT INTO sync_meta (key, value) VALUES (?, '1')
     ON CONFLICT(key) DO UPDATE SET value = '1'`,
    [SYNC_META_ARMED],
  );
}

export async function disarmLocalSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await db.run(`UPDATE sync_meta SET value = '0' WHERE key = ?`, [SYNC_META_ARMED]);
}

const ALLOWED_TRANSITIONS: Record<SyncOutboxStatus, readonly SyncOutboxStatus[]> = {
  pending: ['in_flight', 'conflict', 'blocked'],
  retry: ['in_flight', 'conflict', 'blocked'],
  in_flight: ['acked', 'retry', 'conflict', 'blocked'],
  conflict: ['blocked'],
  blocked: [],
  acked: [],
};

export function canTransitionSyncStatus(from: SyncOutboxStatus, to: SyncOutboxStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

async function nextSeq(db: OpeningsSqlDatabase, ownerId: string, appId: string): Promise<number> {
  const raw = await meta(db, SYNC_META_NEXT_SEQ);
  const stored = Number(raw ?? '1');
  const max = await db.getFirst<{ n: number | null }>(
    `SELECT MAX(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ?`,
    [ownerId, appId],
  );
  const seq = Math.max(Number.isSafeInteger(stored) ? stored : 1, Number(max?.n ?? 0) + 1);
  if (!Number.isSafeInteger(seq) || seq < 1) throw new SqlitePreviewError('sqlitepreview_sync_seq_invalid');
  await db.run(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [SYNC_META_NEXT_SEQ, String(seq + 1)],
  );
  return seq;
}

async function assertMutationScope(db: OpeningsSqlDatabase, ownerId: string, appId: string): Promise<void> {
  const owner = await db.getFirst<{ value: string }>(
    `SELECT value FROM meta WHERE key = 'sqlitepreview.owner'`,
  );
  if (!owner?.value || owner.value !== ownerId) {
    throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  }
  const expectedApp = await meta(db, SYNC_META_APP_ID);
  if (!expectedApp || expectedApp !== appId || syncAppIdFromEnv() !== expectedApp) {
    throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  }
}

/**
 * Record one syncable mutation. Caller must already be inside the business transaction.
 * When the foundation is disarmed, this is a no-op and the business write still commits.
 */
export async function recordSyncMutation(db: OpeningsSqlDatabase, mutation: SyncMutation): Promise<string | null> {
  if (!(await isLocalSyncArmed(db))) return null;
  if (mutationFault === 'outbox') throw new SqlitePreviewError('sqlitepreview_sync_outbox_failed');
  const appId = await meta(db, SYNC_META_APP_ID);
  if (!appId) throw new SqlitePreviewError('sqlitepreview_sync_app_missing');
  await assertMutationScope(db, mutation.ownerId, appId);
  const digest = await sha256Hex(mutation.payload);
  const now = Date.now();
  const state = await db.getFirst<{ local_revision: number; base_revision: number; remote_revision: number | null }>(
    `SELECT local_revision, base_revision, remote_revision FROM sync_entity_state
     WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?`,
    [mutation.ownerId, appId, mutation.entityKind, mutation.entityId],
  );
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
    [
      mutation.ownerId,
      appId,
      mutation.entityKind,
      mutation.entityId,
      mutation.localRevision,
      state?.remote_revision ?? null,
      baseRevision,
      digest,
      mutation.opKind === 'delete' ? 1 : 0,
      now,
    ],
  );
  if (mutation.opKind === 'create') {
    const tombstone = await db.getFirst<{ entity_id: string }>(
      `SELECT entity_id FROM sync_tombstones
       WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?`,
      [mutation.ownerId, appId, mutation.entityKind, mutation.entityId],
    );
    if (tombstone) {
      await db.run(
        `INSERT INTO sync_conflicts
          (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
           local_payload = excluded.local_payload,
           created_at = excluded.created_at`,
        [
          mutation.ownerId,
          appId,
          mutation.entityKind,
          mutation.entityId,
          mutation.payload,
          '',
          mutation.localRevision,
          0,
          now,
        ],
      );
    }
  }
  if (mutation.opKind === 'delete') {
    await db.run(
      `INSERT INTO sync_tombstones
        (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         deleted_at = excluded.deleted_at,
         local_revision = excluded.local_revision,
         parent_id = excluded.parent_id`,
      [mutation.ownerId, appId, mutation.entityKind, mutation.entityId, now, mutation.localRevision, mutation.parentId ?? null],
    );
  }
  const unresolved = await db.getFirst<SyncOutboxRow>(
    `SELECT * FROM sync_outbox
     WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
       AND status IN ('conflict', 'blocked')
     ORDER BY seq DESC LIMIT 1`,
    [mutation.ownerId, appId, mutation.entityKind, mutation.entityId],
  );
  if (unresolved) {
    await db.run(
      `INSERT INTO sync_conflicts
        (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         local_payload = excluded.local_payload,
         local_revision = excluded.local_revision,
         created_at = excluded.created_at`,
      [
        mutation.ownerId,
        appId,
        mutation.entityKind,
        mutation.entityId,
        mutation.payload,
        unresolved.payload,
        mutation.localRevision,
        unresolved.local_revision,
        now,
      ],
    );
    return unresolved.op_id;
  }
  const tombstone = await db.getFirst<{ entity_id: string }>(
    `SELECT entity_id FROM sync_tombstones
     WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ? AND ? = 'create'`,
    [mutation.ownerId, appId, mutation.entityKind, mutation.entityId, mutation.opKind],
  );
  const pending = await db.getFirst<SyncOutboxRow>(
    `SELECT * FROM sync_outbox
     WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
       AND status = 'pending'
     ORDER BY seq DESC LIMIT 1`,
    [mutation.ownerId, appId, mutation.entityKind, mutation.entityId],
  );
  if (pending && !tombstone) {
    await db.run(
      `UPDATE sync_outbox
       SET op_kind = ?, local_revision = ?, digest = ?, payload = ?, updated_at = ?
       WHERE op_id = ? AND status = 'pending'`,
      [mutation.opKind, mutation.localRevision, digest, mutation.payload, now, pending.op_id],
    );
    return pending.op_id;
  }
  const opId = newOpId();
  const seq = await nextSeq(db, mutation.ownerId, appId);
  const status = tombstone ? 'conflict' : 'pending';
  await db.run(
    `INSERT INTO sync_outbox
      (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
       digest, payload, status, created_at, updated_at, attempt_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
    [
      opId,
      mutation.ownerId,
      appId,
      seq,
      mutation.entityKind,
      mutation.entityId,
      mutation.opKind,
      mutation.localRevision,
      baseRevision,
      digest,
      mutation.payload,
      status,
      now,
      now,
    ],
  );
  return opId;
}

export async function listPendingSyncOps(
  db: OpeningsSqlDatabase,
  ownerId: string,
): Promise<SyncOutboxRow[]> {
  const appId = await meta(db, SYNC_META_APP_ID);
  if (!appId) return [];
  return db.getAll<SyncOutboxRow>(
    `SELECT * FROM sync_outbox
     WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight')
     ORDER BY seq ASC`,
    [ownerId, appId],
  );
}

async function transitionSyncOp(
  db: OpeningsSqlDatabase,
  opId: string,
  to: SyncOutboxStatus,
  extra: { proof?: string; error?: string } = {},
): Promise<void> {
  const row = await db.getFirst<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE op_id = ?`, [opId]);
  if (!row) throw new SqlitePreviewError('sqlitepreview_sync_op_missing');
  const appId = await meta(db, SYNC_META_APP_ID);
  if (row.app_id !== appId) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  await assertMutationScope(db, row.owner_id, row.app_id);
  if (row.status === to && to === 'acked' && row.ack_proof === extra.proof) return;
  if (!canTransitionSyncStatus(row.status, to)) {
    throw new SqlitePreviewError('sqlitepreview_sync_transition_refused');
  }
  await db.run(
    `UPDATE sync_outbox
     SET status = ?, ack_proof = COALESCE(?, ack_proof), last_error = COALESCE(?, last_error),
         attempt_count = attempt_count + CASE WHEN ? = 'in_flight' THEN 1 ELSE 0 END,
         updated_at = ?
     WHERE op_id = ?`,
    [to, extra.proof ?? null, extra.error ?? null, to, Date.now(), opId],
  );
}

export async function markSyncOpInFlight(db: OpeningsSqlDatabase, opId: string): Promise<void> {
  await transitionSyncOp(db, opId, 'in_flight');
}

/** An operation is acked only with a durable proof. 05B stores the proof; it does not publish. */
export async function acknowledgeSyncOp(db: OpeningsSqlDatabase, opId: string, proof: string): Promise<void> {
  if (!proof.trim()) throw new SqlitePreviewError('sqlitepreview_sync_ack_unproven');
  const row = await db.getFirst<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE op_id = ?`, [opId]);
  if (!row) throw new SqlitePreviewError('sqlitepreview_sync_op_missing');
  if (row.status === 'acked') {
    if (row.ack_proof === proof) return;
    throw new SqlitePreviewError('sqlitepreview_sync_ack_mismatch');
  }
  if (proof !== row.digest && proof !== `ack:${row.op_id}:${row.digest}`) {
    throw new SqlitePreviewError('sqlitepreview_sync_ack_unproven');
  }
  await transitionSyncOp(db, opId, 'acked', { proof });
}

export async function markSyncOpRetry(db: OpeningsSqlDatabase, opId: string, error: string): Promise<void> {
  await transitionSyncOp(db, opId, 'retry', { error });
}

export async function markSyncOpConflict(db: OpeningsSqlDatabase, opId: string): Promise<void> {
  await transitionSyncOp(db, opId, 'conflict');
}

export async function pruneAckedSyncOps(db: OpeningsSqlDatabase, now = Date.now()): Promise<number> {
  const cutoff = now - SYNC_ACKED_RETENTION_MS;
  const before = await db.getFirst<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sync_outbox WHERE status = 'acked' AND updated_at < ?`,
    [cutoff],
  );
  await db.run(`DELETE FROM sync_outbox WHERE status = 'acked' AND updated_at < ?`, [cutoff]);
  return Number(before?.n ?? 0);
}

export async function readSyncInstallId(db: OpeningsSqlDatabase): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>(
    `SELECT value FROM sync_meta WHERE key = 'install_id'`,
  );
  return row?.value ?? null;
}

export async function readSyncAppId(db: OpeningsSqlDatabase): Promise<string | null> {
  return meta(db, SYNC_META_APP_ID);
}
