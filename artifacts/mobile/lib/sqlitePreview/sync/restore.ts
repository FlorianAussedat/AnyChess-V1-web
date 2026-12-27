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
import { joinBackupPath } from '../backupFs.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';
import type { GenerationBackupRuntime } from '../generationBackupProtocol.ts';
import { syncAppIdFromEnv } from './appId.ts';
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
  insertSyncOp,
  rememberSyncConflict,
  syncPayloadDigest,
  syncSequenceFloor,
  type SyncOutboxRow,
} from './outbox.ts';
import {
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
  SYNC_META_RESTORE_RECONCILED,
} from './schema.ts';

type ConflictRow = {
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  local_payload: string;
  remote_payload: string;
  local_revision: number;
  remote_revision: number;
  created_at: number;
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
  pending: SyncOutboxRow[];
  acked: SyncOutboxRow[];
  conflicts: ConflictRow[];
  tombstones: TombstoneRow[];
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
  return { ownerId, appId: syncAppIdFromEnv(), installId, armed: false, nextSeq: 1, pending: [], acked: [], conflicts: [], tombstones: [] };
}

/** Read-only capture. The database that is about to be replaced is never rewritten. */
export async function captureSyncStateBeforeRestore(db: OpeningsSqlDatabase): Promise<PreservedSyncState> {
  const ownerId = await ownerOf(db);
  if (!(await hasSyncFoundation(db))) return emptyState(ownerId, null);
  await assertSyncFoundationScope(db, ownerId);
  const appId = (await readSyncMeta(db, SYNC_META_APP_ID))!;
  const ops = plain(await db.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq ASC'));
  return {
    ownerId,
    appId,
    installId: await readSyncMeta(db, SYNC_META_INSTALL_ID),
    armed: (await readSyncMeta(db, SYNC_META_ARMED)) === '1',
    nextSeq: await syncSequenceFloor(db),
    pending: ops.filter((op) => op.status !== 'acked'),
    acked: ops.filter((op) => op.status === 'acked'),
    conflicts: plain(await db.getAll<ConflictRow>('SELECT * FROM sync_conflicts ORDER BY entity_kind, entity_id')),
    tombstones: plain(await db.getAll<TombstoneRow>('SELECT * FROM sync_tombstones ORDER BY entity_kind, entity_id')),
  };
}

function sameOperation(left: SyncOutboxRow, right: SyncOutboxRow): boolean {
  return (
    left.owner_id === right.owner_id &&
    left.app_id === right.app_id &&
    left.payload === right.payload &&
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
  marker: { id: string; at: number } = { id: 'manual', at: Date.now() },
): Promise<void> {
  try {
    await db.withTransaction(async (tx) => {
      if ((await ownerOf(tx)) !== preserved.ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
      if (preserved.appId !== syncAppIdFromEnv()) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
      await migrateSqlitePreviewSchema(tx);
      await assertSyncFoundationScope(tx, preserved.ownerId);
      if ((await readSyncMeta(tx, SYNC_META_RESTORE_RECONCILED)) === marker.id && marker.id !== 'manual') return;
      await reconcileIn(tx, preserved, marker.at);
      await faults?.duringReconcile?.();
      await writeSyncMeta(tx, SYNC_META_RESTORE_RECONCILED, marker.id);
    });
  } catch (error) {
    throw storageFailure(error);
  }
}

async function reconcileIn(tx: OpeningsSqlDatabase, preserved: PreservedSyncState, now: number): Promise<void> {
  const { ownerId, appId } = preserved;
  await writeSyncMeta(tx, SYNC_META_INSTALL_ID, preserved.installId ?? (await newInstallId()));
  await writeSyncMeta(tx, SYNC_META_ARMED, preserved.armed ? '1' : '0');
  await tx.run(
    `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at)
     VALUES (?, ?, '0', 0, 1, ?)
     ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', push_seq = 0, invalidated = 1, updated_at = excluded.updated_at`,
    [ownerId, appId, now],
  );

  const restored = new Map(
    (await tx.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq ASC')).map((row) => [row.op_id, row]),
  );
  const local = [...preserved.pending, ...preserved.acked].sort((a, b) => a.seq - b.seq);
  for (const op of local) {
    if (op.owner_id !== ownerId || op.app_id !== appId) throw new SqlitePreviewError('sqlitepreview_sync_foreign_rows');
  }
  const localIds = new Set(local.map((op) => op.op_id));

  let next = Math.max(preserved.nextSeq, await syncSequenceFloor(tx));
  for (const op of local) next = Math.max(next, Number(op.seq) + 1);
  const used = new Set([...restored.values()].map((row) => Number(row.seq)));
  const take = (preferred: number): number => {
    const seq = used.has(preferred) ? next++ : preferred;
    used.add(seq);
    return seq;
  };
  const held: SyncOutboxRow[] = [];

  const hold = async (op: SyncOutboxRow, reason: string) => {
    await tx.run(
      `UPDATE sync_outbox SET status = 'conflict', last_error = ?, updated_at = ? WHERE op_id = ? AND status != 'blocked'`,
      [reason, now, op.op_id],
    );
    held.push(op);
  };

  for (const conflict of preserved.conflicts) {
    const key = [ownerId, appId, conflict.entity_kind, conflict.entity_id];
    const current = await tx.getFirst<ConflictRow>(
      'SELECT * FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?',
      key,
    );
    if (!current) {
      await tx.run(
        `INSERT INTO sync_conflicts
          (owner_id, app_id, entity_kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [...key, conflict.local_payload, conflict.remote_payload, conflict.local_revision, conflict.remote_revision, conflict.created_at],
      );
    } else if (current.local_payload !== conflict.local_payload || current.remote_payload !== conflict.remote_payload) {
      const payload = JSON.stringify({ local: conflict.local_payload, remote: conflict.remote_payload });
      const digest = await syncPayloadDigest(payload);
      await insertSyncOp(tx, {
        op_id: `conflict-${digest.slice(0, 24)}-${next}`,
        owner_id: ownerId,
        app_id: appId,
        seq: take(next),
        entity_kind: conflict.entity_kind,
        entity_id: conflict.entity_id,
        op_kind: 'update',
        local_revision: conflict.local_revision,
        base_revision: conflict.remote_revision,
        digest,
        payload,
        status: 'conflict',
        created_at: conflict.created_at,
        updated_at: now,
        attempt_count: 0,
        last_error: 'restored_conflict_record',
        ack_proof: null,
      });
    }
  }

  // Operations that exist only in the backup are unknown to this device.
  for (const op of restored.values()) {
    if (localIds.has(op.op_id) || op.status === 'acked') continue;
    if (op.status === 'conflict' || op.status === 'blocked') {
      held.push(op);
      continue;
    }
    await hold(op, 'restored_backup_operation');
    await rememberSyncConflict(tx, op, '', op.base_revision, now);
  }

  for (const op of local) {
    const existing = restored.get(op.op_id);
    if (!existing) {
      const status = op.status === 'acked' || op.status === 'blocked' ? op.status : 'conflict';
      const row: SyncOutboxRow = {
        ...op,
        seq: take(Number(op.seq)),
        status,
        attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
        updated_at: status === 'acked' ? op.updated_at : now,
        last_error: status === 'conflict' ? 'restored_pending_operation' : op.last_error,
      };
      await insertSyncOp(tx, row);
      if (status !== 'acked') {
        held.push(row);
        await rememberSyncConflict(tx, row, '', op.base_revision, now);
      }
      continue;
    }
    if (sameOperation(existing, op)) {
      if (op.status === 'acked') {
        if (existing.status === 'conflict' || existing.status === 'blocked') {
          held.push(existing);
        } else if (existing.status !== 'acked') {
          await tx.run(
            `UPDATE sync_outbox SET status = 'acked', ack_proof = ?, attempt_count = ?, updated_at = ? WHERE op_id = ?`,
            [op.ack_proof, Math.max(Number(op.attempt_count), Number(existing.attempt_count)), op.updated_at, op.op_id],
          );
        }
        continue;
      }
      if (op.status === 'blocked') {
        await tx.run(`UPDATE sync_outbox SET status = 'blocked', updated_at = ? WHERE op_id = ?`, [now, op.op_id]);
        held.push(op);
        continue;
      }
      if (op.status === 'conflict') {
        await hold(op, op.last_error ?? 'conflict');
        continue;
      }
      if (existing.status === 'conflict' || existing.status === 'blocked') {
        held.push(existing);
        continue;
      }
      if (existing.status === 'acked') continue;
      if (wasSent(op) || wasSent(existing)) {
        await tx.run(
          `UPDATE sync_outbox SET status = 'retry', attempt_count = ?, updated_at = ? WHERE op_id = ?`,
          [Math.max(1, Number(op.attempt_count), Number(existing.attempt_count)), now, op.op_id],
        );
      }
      continue;
    }
    // Same op_id, different content: keep both versions under distinct rows.
    const kept: SyncOutboxRow = {
      ...op,
      op_id: `${op.op_id}~local-${(await syncPayloadDigest(`${op.digest}:${op.local_revision}:${op.op_kind}`)).slice(0, 16)}`,
      seq: take(next),
      status: op.status === 'blocked' ? 'blocked' : 'conflict',
      attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
      updated_at: now,
      last_error: `restored_divergent_operation:${op.op_id}`,
    };
    await insertSyncOp(tx, kept);
    await hold(existing, 'restored_divergent_operation');
    held.push(kept);
    await rememberSyncConflict(tx, op, existing.payload, existing.local_revision, now);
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

  const seen = new Set<string>();
  for (const op of held) {
    const key = `${op.entity_kind}\u0000${op.entity_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await holdEntityOps(tx, op, now);
  }
  await tx.run(
    `UPDATE sync_outbox SET status = 'conflict', last_error = COALESCE(last_error, 'entity_in_conflict'), updated_at = ?
     WHERE status IN ('pending', 'retry', 'in_flight') AND EXISTS (
       SELECT 1 FROM sync_conflicts c WHERE c.owner_id = sync_outbox.owner_id AND c.app_id = sync_outbox.app_id
         AND c.entity_kind = sync_outbox.entity_kind AND c.entity_id = sync_outbox.entity_id)`,
    [now],
  );
  await tx.run(
    `UPDATE sync_outbox SET status = 'conflict', last_error = 'tombstone_recreation', updated_at = ?
     WHERE status IN ('pending', 'retry', 'in_flight') AND op_kind != 'delete' AND entity_kind != 'annotation' AND EXISTS (
       SELECT 1 FROM sync_tombstones t WHERE t.owner_id = sync_outbox.owner_id AND t.app_id = sync_outbox.app_id
         AND t.entity_kind = sync_outbox.entity_kind AND t.entity_id = sync_outbox.entity_id)`,
    [now],
  );
  await writeSyncMeta(tx, SYNC_META_NEXT_SEQ, String(next));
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
      Number.isSafeInteger(p.nextSeq) &&
      [p.pending, p.acked, p.conflicts, p.tombstones].every(Array.isArray)
    ) {
      return j;
    }
  } catch {
    // Never include journal content in the diagnostic.
  }
  throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');
}

export async function readSyncReconcileJournal(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<SyncReconcileJournal | null> {
  const raw = await runtime.fs.readText(syncReconcileJournalPath(root));
  return raw == null ? null : parseJournal(raw);
}

async function writeJournal(runtime: GenerationBackupRuntime, root: string, journal: SyncReconcileJournal) {
  const fs = runtime.fs;
  await fs.mkdir(root);
  const target = syncReconcileJournalPath(root);
  const temp = `${target}.tmp`;
  const body = JSON.stringify(journal);
  try {
    await fs.writeText(temp, body);
    await fs.syncFile?.(temp);
    const staged = await fs.readText(temp);
    if (staged !== body) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_incomplete');
    parseJournal(staged);
    await fs.rename(temp, target);
    await fs.syncDir?.(root);
  } catch (error) {
    throw storageFailure(error);
  }
}

async function clearJournal(runtime: GenerationBackupRuntime, root: string) {
  const target = syncReconcileJournalPath(root);
  await runtime.fs.remove(`${target}.tmp`);
  await runtime.fs.remove(target);
  await runtime.fs.syncDir?.(root);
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
  return runtime.sha256(await runtime.fs.readBytes(path));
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
  if (!(await runtime.fs.exists(root))) return 'idle';
  const journal = await readSyncReconcileJournal(runtime, root);
  if (!journal) return 'idle';
  if (journal.activeDb !== activeDb || journal.owner !== owner) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
  }
  if (await fileRestorePending(runtime, root)) throw new SqlitePreviewError('sqlitepreview_restore_interrupted');
  if (!journal.hadActive && !(await runtime.fs.exists(activeDb))) {
    await clearJournal(runtime, root);
    return 'discarded';
  }
  await faults?.beforeReconcile?.();
  const sha = (await runtime.fs.exists(activeDb)) ? await fileSha(runtime, activeDb) : '';
  const outcome = await withDatabase(runtime, activeDb, async (db) => {
    if ((await ownerOf(db)) !== owner) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    const done = (await hasSyncFoundation(db)) && (await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED)) === journal.id;
    if (!done && journal.hadActive) {
      const swappedBytes = sha === journal.targetSha256 && sha !== journal.sourceSha256;
      if (!swappedBytes && (await fingerprint(db)) === journal.sourceFingerprint) return 'discarded' as const;
    }
    await reconcileSyncStateAfterRestore(db, journal.preserved, journal);
    return 'reconciled' as const;
  });
  await faults?.afterReconcile?.();
  await clearJournal(runtime, root);
  await faults?.afterClear?.();
  return outcome;
}
