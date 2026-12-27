/**
 * Restore reconciliation for the local sync foundation.
 * A restored file must not clone another installation, revive acked work,
 * drop a later coalesced mutation, or reuse a sequence already taken.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../errors.ts';
import { migrateSqlitePreviewSchema } from './migrate.ts';
import type { SyncOutboxRow } from './outbox.ts';
import { SYNC_META_INSTALL_ID, SYNC_META_NEXT_SEQ } from './schema.ts';

export type PreservedSyncState = {
  installId: string | null;
  pending: SyncOutboxRow[];
};

export type SyncReconcileJournal = {
  phase: 'captured' | 'reconciled';
  activeDb: string;
  preserved: PreservedSyncState;
};

export type SyncReconcileFaults = {
  afterCapture?: () => Promise<void> | void;
  afterSwap?: () => Promise<void> | void;
  afterReconcile?: () => Promise<void> | void;
};

let reconcileFaults: SyncReconcileFaults | null = null;

export function setSyncReconcileFaultsForTests(next: SyncReconcileFaults | null): void {
  reconcileFaults = next;
}

export function syncReconcileFaults(): SyncReconcileFaults | null {
  return reconcileFaults;
}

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

export function syncReconcileJournalPath(activeDb: string): string {
  return `${activeDb}.sync-reconcile.json`;
}

async function nodeFs(): Promise<typeof import('node:fs/promises') | null> {
  try {
    return await import('node:fs/promises');
  } catch {
    return null;
  }
}

function parseJournal(raw: string): SyncReconcileJournal {
  let parsed: SyncReconcileJournal;
  try {
    parsed = JSON.parse(raw) as SyncReconcileJournal;
  } catch {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
  }
  if (
    (parsed.phase !== 'captured' && parsed.phase !== 'reconciled') ||
    typeof parsed.activeDb !== 'string' ||
    !parsed.preserved ||
    !Array.isArray(parsed.preserved.pending)
  ) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
  }
  return parsed;
}

async function writeJournal(path: string, journal: SyncReconcileJournal): Promise<void> {
  const body = `${JSON.stringify(journal)}\n`;
  const temporary = `${path}.tmp`;
  const fs = await nodeFs();
  if (fs?.writeFile) {
    await fs.writeFile(temporary, body);
    await fs.rename(temporary, path);
    return;
  }
  const native = await import('../nativeBackupRuntime.ts');
  const runtime = native.createNativeGenerationBackupRuntime();
  await runtime.fs.writeText(temporary, body);
  await runtime.fs.rename(temporary, path);
}

async function readJournal(path: string): Promise<SyncReconcileJournal | null> {
  const fs = await nodeFs();
  if (fs?.readFile) {
    try {
      return parseJournal(await fs.readFile(path, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }
  const native = await import('../nativeBackupRuntime.ts');
  const runtime = native.createNativeGenerationBackupRuntime();
  if (!(await runtime.fs.exists(path))) return null;
  const raw = await runtime.fs.readText(path);
  if (raw == null) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
  return parseJournal(raw);
}

async function removeJournal(path: string): Promise<void> {
  const fs = await nodeFs();
  if (fs?.rm) {
    await fs.rm(path, { force: true });
    await fs.rm(`${path}.tmp`, { force: true });
    return;
  }
  const native = await import('../nativeBackupRuntime.ts');
  const runtime = native.createNativeGenerationBackupRuntime();
  await runtime.fs.remove(path);
  await runtime.fs.remove(`${path}.tmp`);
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

export async function persistSyncReconcileJournal(
  activeDb: string,
  preserved: PreservedSyncState,
): Promise<void> {
  await writeJournal(syncReconcileJournalPath(activeDb), {
    phase: 'captured',
    activeDb,
    preserved,
  });
  await reconcileFaults?.afterCapture?.();
}

function sameOperation(left: SyncOutboxRow, right: SyncOutboxRow): boolean {
  return (
    left.payload === right.payload &&
    left.digest === right.digest &&
    Number(left.local_revision) === Number(right.local_revision) &&
    left.op_kind === right.op_kind &&
    left.entity_id === right.entity_id &&
    left.entity_kind === right.entity_kind
  );
}

async function rememberConflict(
  db: OpeningsSqlDatabase,
  op: SyncOutboxRow,
  restoredPayload: string,
  restoredRevision: number,
): Promise<void> {
  await db.run(
    `INSERT INTO sync_conflicts
      (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
       local_payload = excluded.local_payload,
       remote_payload = excluded.remote_payload,
       local_revision = excluded.local_revision,
       remote_revision = excluded.remote_revision,
       created_at = excluded.created_at`,
    [
      op.owner_id,
      op.app_id,
      op.entity_kind,
      op.entity_id,
      op.payload,
      restoredPayload,
      op.local_revision,
      restoredRevision,
      Date.now(),
    ],
  );
}

async function freeSequence(db: OpeningsSqlDatabase, op: SyncOutboxRow): Promise<number> {
  const taken = await db.getFirst<{ op_id: string }>(
    `SELECT op_id FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND seq = ?`,
    [op.owner_id, op.app_id, op.seq],
  );
  if (!taken || taken.op_id === op.op_id) return op.seq;
  const max = await db.getFirst<{ n: number | null }>(
    `SELECT MAX(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ?`,
    [op.owner_id, op.app_id],
  );
  return Number(max?.n ?? 0) + 1;
}

export async function repairSyncSequences(db: OpeningsSqlDatabase): Promise<void> {
  const groups = await db.getAll<{ owner_id: string; app_id: string }>(
    `SELECT DISTINCT owner_id, app_id FROM sync_outbox`,
  );
  for (const group of groups) {
    const rows = await db.getAll<{ op_id: string; seq: number }>(
      `SELECT op_id, seq FROM sync_outbox WHERE owner_id = ? AND app_id = ? ORDER BY seq ASC, op_id ASC`,
      [group.owner_id, group.app_id],
    );
    const seen = new Set<number>();
    let nextFree = rows.reduce((max, row) => Math.max(max, Number(row.seq)), 0) + 1;
    for (const row of rows) {
      const seq = Number(row.seq);
      if (!seen.has(seq)) {
        seen.add(seq);
        continue;
      }
      await db.run(`UPDATE sync_outbox SET seq = ? WHERE op_id = ?`, [nextFree, row.op_id]);
      seen.add(nextFree);
      nextFree += 1;
    }
    const max = await db.getFirst<{ n: number | null }>(
      `SELECT MAX(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ?`,
      [group.owner_id, group.app_id],
    );
    const next = await db.getFirst<{ value: string }>(`SELECT value FROM sync_meta WHERE key = ?`, [
      SYNC_META_NEXT_SEQ,
    ]);
    const wanted = Math.max(Number(next?.value ?? '1'), Number(max?.n ?? 0) + 1);
    await db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [SYNC_META_NEXT_SEQ, String(wanted)],
    );
  }
}

export async function reconcileSyncStateAfterRestore(
  db: OpeningsSqlDatabase,
  preserved: PreservedSyncState,
): Promise<void> {
  await migrateSqlitePreviewSchema(db);
  await db.withTransaction(async (tx) => {
    if (preserved.installId) {
      await tx.run(
        `INSERT INTO sync_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [SYNC_META_INSTALL_ID, preserved.installId],
      );
    }
    await tx.run(`UPDATE sync_checkpoint SET pull_cursor = '0', push_seq = 0, invalidated = 1, updated_at = ?`, [
      Date.now(),
    ]);
    await tx.run(`UPDATE sync_outbox SET status = 'pending', updated_at = ? WHERE status = 'in_flight'`, [
      Date.now(),
    ]);
    for (const op of preserved.pending) {
      const existing = await tx.getFirst<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE op_id = ?`, [op.op_id]);
      if (existing && sameOperation(existing, op)) {
        if (op.status === 'conflict' || op.status === 'blocked') {
          await tx.run(`UPDATE sync_outbox SET status = ?, updated_at = ? WHERE op_id = ?`, [
            op.status,
            Date.now(),
            op.op_id,
          ]);
        }
        continue;
      }
      if (existing) {
        await rememberConflict(tx, op, existing.payload, existing.local_revision);
        await tx.run(
          `UPDATE sync_outbox
           SET status = 'conflict', last_error = 'restored_divergent_operation', updated_at = ?
           WHERE op_id = ?`,
          [Date.now(), op.op_id],
        );
        continue;
      }
      const seq = await freeSequence(tx, op);
      await tx.run(
        `INSERT INTO sync_outbox
          (op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision,
           digest, payload, status, created_at, updated_at, attempt_count, last_error, ack_proof)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'conflict', ?, ?, ?, ?, NULL)`,
        [
          op.op_id,
          op.owner_id,
          op.app_id,
          seq,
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
      await rememberConflict(tx, op, '', op.base_revision);
    }
    await repairSyncSequences(tx);
  });
  await reconcileFaults?.afterReconcile?.();
}

/** Finish a reconciliation left behind by process death. Safe to run twice. */
export async function resumeSyncReconcileJournal(activeDb: string): Promise<'idle' | 'reconciled'> {
  const path = syncReconcileJournalPath(activeDb);
  const journal = await readJournal(path);
  if (!journal) return 'idle';
  if (journal.phase === 'reconciled') {
    await removeJournal(path);
    return 'reconciled';
  }
  const db = await openBusinessDatabaseForSync(activeDb);
  try {
    await reconcileSyncStateAfterRestore(db, journal.preserved);
  } finally {
    await db.close();
  }
  await writeJournal(path, { ...journal, phase: 'reconciled' });
  await removeJournal(path);
  return 'reconciled';
}

export async function finishSyncReconcileJournal(activeDb: string, preserved: PreservedSyncState): Promise<void> {
  const path = syncReconcileJournalPath(activeDb);
  await writeJournal(path, { phase: 'reconciled', activeDb, preserved });
  await removeJournal(path);
}
