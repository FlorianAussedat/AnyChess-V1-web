/**
 * Restore reconciliation for the local sync foundation.
 * A restored file must not clone another installation, revive acked work,
 * or drop operations that were still pending on this device.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { migrateSqlitePreviewSchema } from './migrate.ts';
import type { SyncOutboxRow } from './outbox.ts';
import { SYNC_META_INSTALL_ID } from './schema.ts';

export type PreservedSyncState = {
  installId: string | null;
  pending: SyncOutboxRow[];
};

/** Open the business file directly so restore capture does not wait on the session opener. */
export async function openBusinessDatabaseForSync(path: string): Promise<OpeningsSqlDatabase> {
  try {
    await import('node:sqlite');
    const { NodeOpeningsSqlDatabase } = await import('../../openingsSqlite/NodeOpeningsSqlDatabase.ts');
    return NodeOpeningsSqlDatabase.open(path);
  } catch {
    const { openNativeSnapshotForSync } = await import('../nativeBackupRuntime.ts');
    return openNativeSnapshotForSync(path);
  }
}

export async function captureSyncStateBeforeRestore(db: OpeningsSqlDatabase): Promise<PreservedSyncState> {
  await migrateSqlitePreviewSchema(db);
  const install = await db.getFirst<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [SYNC_META_INSTALL_ID],
  );
  const pending = await db.getAll<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE status IN ('pending', 'in_flight', 'retry', 'conflict', 'blocked')`,
  );
  return { installId: install?.value ?? null, pending };
}

export async function reconcileSyncStateAfterRestore(
  db: OpeningsSqlDatabase,
  preserved: PreservedSyncState,
): Promise<void> {
  await migrateSqlitePreviewSchema(db);
  if (preserved.installId) {
    await db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [SYNC_META_INSTALL_ID, preserved.installId],
    );
  }
  await db.run(`UPDATE sync_checkpoint SET pull_cursor = '0', push_seq = 0, invalidated = 1, updated_at = ?`, [
    Date.now(),
  ]);
  await db.run(
    `UPDATE sync_outbox SET status = 'pending', updated_at = ?
     WHERE status = 'in_flight'`,
    [Date.now()],
  );
  for (const op of preserved.pending) {
    const existing = await db.getFirst<{ op_id: string }>(`SELECT op_id FROM sync_outbox WHERE op_id = ?`, [op.op_id]);
    if (existing) continue;
    await db.run(
      `INSERT INTO sync_outbox
        (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
         digest, payload, status, created_at, updated_at, attempt_count, last_error, ack_proof)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'conflict', ?, ?, ?, ?, NULL)`,
      [
        op.op_id,
        op.owner_id,
        op.app_id,
        op.seq,
        op.entity_kind,
        op.entity_id,
        op.op_kind,
        op.local_revision,
        op.base_revision,
        op.digest,
        op.payload,
        op.created_at,
        Date.now(),
        op.attempt_count,
        'restored_pending_operation',
      ],
    );
    await db.run(
      `INSERT INTO sync_conflicts
        (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         local_payload = excluded.local_payload,
         created_at = excluded.created_at`,
      [
        op.owner_id,
        op.app_id,
        op.entity_kind,
        op.entity_id,
        op.payload,
        '',
        op.local_revision,
        op.base_revision,
        Date.now(),
      ],
    );
  }
}
