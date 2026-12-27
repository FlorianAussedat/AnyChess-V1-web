/**
 * Protocol session over the 05B outbox. It is a contract harness for 05C:
 * product sync stays off and no business adapter ships with it.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { supabaseUserIdFromOwner } from '../../remoteOwner.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import {
  acknowledgeSyncOp,
  assertSyncScope,
  holdEntityOps,
  isLocalSyncArmed,
  listPendingSyncOps,
  markSyncOpBlocked,
  markSyncOpConflict,
  markSyncOpInFlight,
  markSyncOpRetry,
  recordSyncMutation,
  recoverInFlightSyncOps,
  rememberSyncVersion,
  syncPayloadDigest,
  syncSequenceFloor,
  type SyncOutboxRow,
  type SyncScope,
} from '../outbox.ts';
import {
  SYNC_META_INSTALL_ID,
  SYNC_META_RESTORE_EPOCH,
  type SyncConflictOrigin,
  type SyncEntityKind,
} from '../schema.ts';
import {
  REMOTE_SYNC_ENABLED,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SyncTransportError,
  batchRemoteOps,
  decodeCursor,
  encodeCursor,
  entityKindSpec,
  type OpResult,
  type ReconcileMode,
  type RemoteAppId,
  type RemoteEntity,
  type RemoteOp,
  type SyncRequestScope,
  type SyncTransport,
} from './contract.ts';

export type LocalEntity = { entityKind: SyncEntityKind; entityId: string; payload: string };

/** Business side of the protocol. 05D provides the real implementation. */
export interface SyncLocalAdapter {
  list(db: OpeningsSqlDatabase): Promise<LocalEntity[]>;
  read(db: OpeningsSqlDatabase, entityKind: SyncEntityKind, entityId: string): Promise<LocalEntity | null>;
  /** Writes remote content inside the caller's transaction and records no outbox operation. */
  apply(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<void>;
}

export type SyncSessionOptions = {
  db: OpeningsSqlDatabase;
  ownerId: string;
  transport: SyncTransport;
  adapter: SyncLocalAdapter;
  /** Explicit opt-in for tests while product sync is disabled. */
  harness?: boolean;
  pageSize?: number;
  confirmMassDelete?: boolean;
};

export type SyncCycleReport = {
  mode: ReconcileMode | null;
  pulled: number;
  pushed: number;
  conflicts: number;
  rejected: number;
  seeded: number;
};

export const SYNC_META_REMOTE_MODE = 'remote_reconcile';

type StateRow = {
  local_revision: number;
  remote_revision: number | null;
  base_revision: number;
  digest: string | null;
  deleted: number;
  revision_counter: number;
};

const WHERE = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
const keyOf = (kind: string, id: string) => `${kind}\n${id}`;
const running = new WeakMap<OpeningsSqlDatabase, Promise<unknown>>();

export function remoteOpFromOutbox(row: SyncOutboxRow): RemoteOp {
  return {
    opId: row.op_id,
    seq: Number(row.seq),
    entityKind: row.entity_kind,
    entityId: row.entity_id,
    kind: row.op_kind === 'delete' ? 'delete' : 'upsert',
    baseRevision: Number(row.base_revision),
    payloadVersion: 1,
    payload: row.payload,
    digest: row.digest,
  };
}

/** One cycle per database at a time. */
export async function runSyncCycle(options: SyncSessionOptions): Promise<SyncCycleReport> {
  if (!REMOTE_SYNC_ENABLED && options.harness !== true) throw new SqlitePreviewError('sqlitepreview_remote_sync_disabled');
  const previous = running.get(options.db) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => new Session(options).run());
  running.set(options.db, next);
  try {
    return await next;
  } finally {
    if (running.get(options.db) === next) running.delete(options.db);
  }
}

class Session {
  private readonly o: SyncSessionOptions;
  private readonly db: OpeningsSqlDatabase;
  private scope!: SyncScope;
  private req!: SyncRequestScope;
  private generation = 0;
  private epoch = 0;
  private readonly report: SyncCycleReport = { mode: null, pulled: 0, pushed: 0, conflicts: 0, rejected: 0, seeded: 0 };

  constructor(options: SyncSessionOptions) {
    this.o = options;
    this.db = options.db;
  }

  private get pageSize() {
    return this.o.pageSize ?? SYNC_LIMITS.pullRows;
  }

  private key(kind: string, id: string) {
    return [this.scope.ownerId, this.scope.appId, kind, id];
  }

  async run(): Promise<SyncCycleReport> {
    const userId = supabaseUserIdFromOwner(this.o.ownerId);
    if (!userId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    this.scope = await assertSyncScope(this.db, this.o.ownerId);
    if (this.scope.appId !== 'preview' && this.scope.appId !== 'dev') throw new SyncTransportError('unsupported_app');
    if (!(await isLocalSyncArmed(this.db))) throw new SqlitePreviewError('sqlitepreview_remote_sync_disarmed');
    const installId = await readSyncMeta(this.db, SYNC_META_INSTALL_ID);
    if (!installId) throw new SqlitePreviewError('sqlitepreview_sync_install_missing');
    this.epoch = Number((await readSyncMeta(this.db, SYNC_META_RESTORE_EPOCH)) ?? '0');
    this.req = { protocol: SYNC_PROTOCOL_VERSION, expectedUserId: userId, appId: this.scope.appId as RemoteAppId, installId };

    await recoverInFlightSyncOps(this.db, this.scope.ownerId);
    const checkpoint = await this.checkpoint();
    const cursor = checkpoint && !Number(checkpoint.invalidated) && decodeCursor(checkpoint.pull_cursor) ? checkpoint.pull_cursor : null;
    const opened = await this.o.transport.open({ ...this.req, restoreEpoch: this.epoch, cursor, settledSeq: await this.settledSeq() });
    if (opened.protocol !== SYNC_PROTOCOL_VERSION) throw new SyncTransportError('unsupported_protocol');
    this.generation = opened.generation;

    if (opened.state === 'reconciling') {
      await this.reconcile(opened.mode ?? 'expired');
    } else if (!cursor || decodeCursor(cursor)!.spaceEpoch !== opened.spaceEpoch) {
      throw new SyncTransportError('reconcile_required');
    } else {
      await this.settleSent(null);
    }
    if (opened.state === 'reconciling' || opened.head !== cursor) await this.pullAll();
    await this.pushAll();
    return this.report;
  }

  private checkpoint() {
    return this.db.getFirst<{ pull_cursor: string; invalidated: number }>(
      'SELECT pull_cursor, invalidated FROM sync_checkpoint WHERE owner_id = ? AND app_id = ?',
      [this.scope.ownerId, this.scope.appId],
    );
  }

  private async writeCursor(tx: OpeningsSqlDatabase, cursor: string) {
    await tx.run(
      `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at) VALUES (?, ?, ?, 0, 0, ?)
       ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = excluded.pull_cursor, invalidated = 0, updated_at = excluded.updated_at`,
      [this.scope.ownerId, this.scope.appId, cursor, Date.now()],
    );
  }

  /** A restore or owner change during a request discards the response. */
  private async guard(tx: OpeningsSqlDatabase) {
    await assertSyncScope(tx, this.scope.ownerId, this.scope.appId);
    const epoch = Number((await readSyncMeta(tx, SYNC_META_RESTORE_EPOCH)) ?? '0');
    if (epoch !== this.epoch || (await readSyncMeta(tx, SYNC_META_INSTALL_ID)) !== this.req.installId) {
      throw new SqlitePreviewError('sqlitepreview_remote_sync_stale');
    }
  }

  private async settledSeq(): Promise<number> {
    const row = await this.db.getFirst<{ n: number | null }>(
      `SELECT MIN(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight')`,
      [this.scope.ownerId, this.scope.appId],
    );
    return row?.n != null ? Number(row.n) - 1 : (await syncSequenceFloor(this.db)) - 1;
  }

  private state(tx: OpeningsSqlDatabase, kind: string, id: string) {
    return tx.getFirst<StateRow>(
      `SELECT local_revision, remote_revision, base_revision, digest, deleted, revision_counter FROM sync_entity_state WHERE ${WHERE}`,
      this.key(kind, id),
    );
  }

  private openOps(tx: OpeningsSqlDatabase, kind: string, id: string) {
    return tx.getAll<SyncOutboxRow>(
      `SELECT * FROM sync_outbox WHERE ${WHERE} AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq`,
      this.key(kind, id),
    );
  }

  private async inConflict(tx: OpeningsSqlDatabase, kind: string, id: string) {
    const key = this.key(kind, id);
    return Boolean(
      (await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${WHERE} LIMIT 1`, key)) ||
        (await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_outbox WHERE ${WHERE} AND status IN ('conflict', 'blocked') LIMIT 1`, key)),
    );
  }

  private async check(entity: RemoteEntity) {
    const spec = entityKindSpec(entity.entityKind);
    if (!spec || entity.payloadVersion > spec.maxPayload) throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
    if (!entity.deleted && (await syncPayloadDigest(entity.payload)) !== entity.digest) {
      throw new SqlitePreviewError('sqlitepreview_remote_sync_digest_mismatch');
    }
  }

  private async rememberRemote(tx: OpeningsSqlDatabase, entity: RemoteEntity, reason: string) {
    await rememberSyncVersion(
      tx,
      {
        owner_id: this.scope.ownerId, app_id: this.scope.appId, entity_kind: entity.entityKind, entity_id: entity.entityId,
        op_id: null, op_kind: entity.deleted ? 'delete' : 'update', payload: entity.payload, local_revision: entity.revision,
      },
      'remote',
      reason,
      Date.now(),
    );
    await tx.run(
      `UPDATE sync_entity_state SET remote_revision = MAX(COALESCE(remote_revision, 0), ?) WHERE ${WHERE}`,
      [entity.revision, ...this.key(entity.entityKind, entity.entityId)],
    );
  }

  private async rememberLocal(
    tx: OpeningsSqlDatabase, kind: string, id: string, payload: string, revision: number, origin: SyncConflictOrigin, reason: string,
  ) {
    await rememberSyncVersion(
      tx,
      { owner_id: this.scope.ownerId, app_id: this.scope.appId, entity_kind: kind, entity_id: id, op_id: null, op_kind: 'update', payload, local_revision: revision },
      origin,
      reason,
      Date.now(),
    );
  }

  private async hold(tx: OpeningsSqlDatabase, op: SyncOutboxRow, reason: string, origin: SyncConflictOrigin = 'local') {
    const now = Date.now();
    await tx.run(`UPDATE sync_outbox SET last_error = ? WHERE op_id = ?`, [reason, op.op_id]);
    await holdEntityOps(tx, op, now, origin);
    this.report.conflicts += 1;
  }

  private async adopt(tx: OpeningsSqlDatabase, entity: RemoteEntity, write: boolean) {
    const key = this.key(entity.entityKind, entity.entityId);
    const state = await this.state(tx, entity.entityKind, entity.entityId);
    const revision = Math.max(Number(state?.revision_counter ?? 0), Number(state?.local_revision ?? 0)) + 1;
    const now = Date.now();
    if (write) await this.o.adapter.apply(tx, entity);
    await tx.run(
      `INSERT INTO sync_entity_state
        (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at, revision_counter)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         local_revision = excluded.local_revision, remote_revision = MAX(COALESCE(remote_revision, 0), excluded.remote_revision),
         base_revision = excluded.base_revision, digest = excluded.digest, deleted = excluded.deleted,
         updated_at = excluded.updated_at, revision_counter = excluded.revision_counter`,
      [...key, revision, entity.revision, entity.revision, entity.digest, entity.deleted ? 1 : 0, now, revision],
    );
    if (entity.deleted) {
      await tx.run(
        `INSERT INTO sync_tombstones (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET local_revision = excluded.local_revision`,
        [...key, now, revision],
      );
    } else {
      await tx.run(`DELETE FROM sync_tombstones WHERE ${WHERE}`, key);
    }
  }

  private async applyRemote(tx: OpeningsSqlDatabase, entity: RemoteEntity, mode: ReconcileMode | null) {
    const kind = entity.entityKind as SyncEntityKind;
    const id = entity.entityId;
    const state = await this.state(tx, kind, id);
    const base = Number(state?.base_revision ?? 0);
    const ops = await this.openOps(tx, kind, id);

    if (await this.inConflict(tx, kind, id)) {
      if (entity.revision > Number(state?.remote_revision ?? 0) || mode) await this.rememberRemote(tx, entity, 'conflict');
      return;
    }

    if (ops.length) {
      const first = ops[0];
      const firstBase = Number(first.attempt_count) === 0 ? Math.max(Number(first.base_revision), base) : Number(first.base_revision);
      if (entity.revision <= firstBase) return;
      const same = entity.deleted ? first.op_kind === 'delete' : first.op_kind !== 'delete' && first.digest === entity.digest;
      if (same) return;
      // Our own sent operation may have landed. Its replay settles the question.
      if (Number(first.attempt_count) > 0 && entity.originInstallId === this.req.installId) return;
      await this.hold(tx, first, 'remote_divergence', mode === 'restore' ? 'restored' : 'local');
      await this.rememberRemote(tx, entity, 'remote_divergence');
      return;
    }

    if (!mode) {
      if (entity.revision <= base) return;
      await this.adopt(tx, entity, true);
      return;
    }

    const local = await this.o.adapter.read(tx, kind, id);
    if (!local) {
      await this.adopt(tx, entity, true);
      return;
    }
    const digest = await syncPayloadDigest(local.payload);
    if (!entity.deleted && digest === entity.digest) {
      await this.adopt(tx, entity, false);
      return;
    }
    const synced = base > 0 && state?.digest === digest;
    if (synced && entity.revision >= base) {
      await this.adopt(tx, entity, true);
      return;
    }
    await this.rememberLocal(tx, kind, id, local.payload, Number(state?.local_revision ?? 0), mode === 'restore' ? 'restored' : 'local', 'reconcile_divergence');
    await this.rememberRemote(tx, entity, 'reconcile_divergence');
    this.report.conflicts += 1;
  }

  private async pullAll(mode: ReconcileMode | null = null, start?: string, seen?: Set<string>): Promise<string> {
    let cursor = start ?? (await this.checkpoint())!.pull_cursor;
    for (;;) {
      const page = await this.o.transport.pull({ ...this.req, generation: this.generation, cursor, limit: this.pageSize });
      for (const entity of page.entities) await this.check(entity);
      const from = decodeCursor(cursor)!;
      const to = decodeCursor(page.cursor);
      if (!to || to.spaceEpoch !== from.spaceEpoch || to.seq < from.seq || (page.hasMore && to.seq === from.seq)) {
        throw new SyncTransportError('invalid_cursor');
      }
      await this.db.withTransaction(async (tx) => {
        await this.guard(tx);
        for (const entity of page.entities) await this.applyRemote(tx, entity, mode);
        if (!mode) await this.writeCursor(tx, page.cursor);
      });
      for (const entity of page.entities) seen?.add(keyOf(entity.entityKind, entity.entityId));
      this.report.pulled += page.entities.length;
      cursor = page.cursor;
      if (!page.hasMore) return cursor;
    }
  }

  private async reconcile(serverMode: ReconcileMode) {
    const stored = await readSyncMeta(this.db, SYNC_META_REMOTE_MODE);
    const saved = stored ? (JSON.parse(stored) as { generation: number; epoch: number; mode: ReconcileMode }) : null;
    let mode = serverMode;
    if (saved && saved.generation === this.generation && saved.epoch === this.epoch) mode = saved.mode;
    else if (mode === 'initial') {
      const history = await this.db.getFirst<{ n: number }>(
        `SELECT 1 AS n FROM sync_entity_state WHERE owner_id = ? AND app_id = ? AND (remote_revision > 0 OR base_revision > 0) LIMIT 1`,
        [this.scope.ownerId, this.scope.appId],
      );
      if (history || (await this.checkpoint())) mode = 'expired';
    }
    this.report.mode = mode;
    await this.db.withTransaction(async (tx) => {
      await this.guard(tx);
      await writeSyncMeta(tx, SYNC_META_REMOTE_MODE, JSON.stringify({ generation: this.generation, epoch: this.epoch, mode }));
      await tx.run(
        `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at) VALUES (?, ?, '0', 0, 1, ?)
         ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', invalidated = 1, updated_at = excluded.updated_at`,
        [this.scope.ownerId, this.scope.appId, Date.now()],
      );
    });

    await this.settleSent(mode);

    const seen = new Set<string>();
    let page: string | null = null;
    let resume = '';
    do {
      const response = await this.o.transport.snapshot({ ...this.req, generation: this.generation, page, limit: this.pageSize });
      for (const entity of response.entities) await this.check(entity);
      await this.db.withTransaction(async (tx) => {
        await this.guard(tx);
        for (const entity of response.entities) await this.applyRemote(tx, entity, mode);
      });
      for (const entity of response.entities) seen.add(keyOf(entity.entityKind, entity.entityId));
      this.report.pulled += response.entities.length;
      resume = response.resumeCursor;
      page = response.nextPage;
    } while (page !== null);

    const cursor = await this.pullAll(mode, resume, seen);
    await this.db.withTransaction(async (tx) => {
      await this.guard(tx);
      await this.settleLocalOnly(tx, mode, seen);
      await this.writeCursor(tx, cursor);
    });
    await this.o.transport.completeReconcile({ ...this.req, generation: this.generation, cursor, settledSeq: await this.settledSeq() });
    await this.db.run('DELETE FROM sync_meta WHERE key = ?', [SYNC_META_REMOTE_MODE]);
  }

  /** Operations that may have reached the server are settled from their receipts. */
  private async settleSent(mode: ReconcileMode | null) {
    const sent = (await listPendingSyncOps(this.db, this.scope.ownerId)).filter((op) => Number(op.attempt_count) > 0);
    const byId = new Map(sent.map((op) => [op.op_id, op]));
    for (const batch of batchRemoteOps(sent.map(remoteOpFromOutbox))) {
      const { results } = await this.o.transport.lookup({ ...this.req, generation: this.generation, ops: batch });
      if (results.length !== batch.length) throw new SyncTransportError('unavailable');
      for (let i = 0; i < batch.length; i++) {
        const row = byId.get(batch[i].opId)!;
        const current = await this.db.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [row.op_id]);
        if (!current || current.status !== 'retry') continue;
        const result = results[i];
        if (result) {
          await markSyncOpInFlight(this.db, row.op_id, this.scope);
          await this.settle(row, result);
        } else if (mode === 'restore' || mode === 'expired') {
          await this.db.withTransaction(async (tx) => {
            await this.guard(tx);
            await this.hold(tx, row, 'unconfirmed_after_reconcile', mode === 'restore' ? 'restored' : 'local');
          });
        }
      }
    }
  }

  private async settleLocalOnly(tx: OpeningsSqlDatabase, mode: ReconcileMode, seen: Set<string>) {
    const origin: SyncConflictOrigin = mode === 'restore' ? 'restored' : 'local';
    const locals = await this.o.adapter.list(tx);
    const present = new Set<string>();
    const rank = (kind: string) => entityKindSpec(kind)?.rank ?? 99;
    locals.sort((a, b) => rank(a.entityKind) - rank(b.entityKind) || (a.entityId < b.entityId ? -1 : 1));
    for (const local of locals) {
      const k = keyOf(local.entityKind, local.entityId);
      present.add(k);
      if (seen.has(k) || (await this.inConflict(tx, local.entityKind, local.entityId))) continue;
      const state = await this.state(tx, local.entityKind, local.entityId);
      const ops = await this.openOps(tx, local.entityKind, local.entityId);
      const known = Number(state?.base_revision ?? 0) > 0 || Number(state?.remote_revision ?? 0) > 0;
      if (mode === 'initial' && !known) {
        if (!ops.length) {
          await recordSyncMutation(tx, {
            ownerId: this.scope.ownerId, entityKind: local.entityKind, entityId: local.entityId,
            opKind: 'create', localRevision: 1, payload: local.payload,
          });
          this.report.seeded += 1;
        }
        continue;
      }
      if (ops.length) {
        await this.hold(tx, ops[0], 'absent_remotely', origin);
        continue;
      }
      const digest = await syncPayloadDigest(local.payload);
      if (known && Number(state!.base_revision) > 0 && state!.digest === digest) {
        // Deleted remotely and its tombstone has expired.
        const revision = Number(state!.remote_revision ?? state!.base_revision);
        await this.adopt(tx, {
          entityKind: local.entityKind, entityId: local.entityId, revision, changeSeq: 0, deleted: true,
          payloadVersion: 1, payload: '', digest, originInstallId: '',
        }, true);
        continue;
      }
      await this.rememberLocal(tx, local.entityKind, local.entityId, local.payload, Number(state?.local_revision ?? 0), origin, 'absent_remotely');
      this.report.conflicts += 1;
    }
    for (const op of await listPendingSyncOps(tx, this.scope.ownerId)) {
      const k = keyOf(op.entity_kind, op.entity_id);
      if (seen.has(k) || present.has(k)) continue;
      present.add(k);
      if (mode === 'initial' && Number(op.base_revision) === 0) continue;
      await this.hold(tx, op, 'absent_remotely', origin);
    }
  }

  private async nextBatch(): Promise<SyncOutboxRow[]> {
    return this.db.withTransaction(async (tx) => {
      await this.guard(tx);
      const rows = await listPendingSyncOps(tx, this.scope.ownerId);
      const taken = new Set<string>();
      const batch: SyncOutboxRow[] = [];
      for (const row of rows) {
        const k = keyOf(row.entity_kind, row.entity_id);
        if (taken.has(k)) continue;
        taken.add(k);
        if (row.status === 'pending' && Number(row.attempt_count) === 0) {
          const state = await this.state(tx, row.entity_kind, row.entity_id);
          const base = Number(state?.base_revision ?? 0);
          if (base > Number(row.base_revision)) {
            await tx.run(
              `UPDATE sync_outbox SET base_revision = ? WHERE op_id = ? AND status = 'pending' AND attempt_count = 0`,
              [base, row.op_id],
            );
            row.base_revision = base;
          }
        }
        batch.push(row);
        if (batch.length === SYNC_LIMITS.pushOps) break;
      }
      const first = batchRemoteOps(batch.map(remoteOpFromOutbox))[0] ?? [];
      const chosen = batch.slice(0, first.length);
      for (const row of chosen) await markSyncOpInFlight(tx, row.op_id, this.scope);
      return chosen;
    });
  }

  private async pushAll() {
    for (;;) {
      const rows = await this.nextBatch();
      if (!rows.length) return;
      let results: OpResult[];
      try {
        const response = await this.o.transport.push({
          ...this.req,
          generation: this.generation,
          settledSeq: await this.settledSeq(),
          ops: rows.map(remoteOpFromOutbox),
          ...(this.o.confirmMassDelete ? { confirmMassDelete: true } : {}),
        });
        results = response.results;
        if (results.length !== rows.length || results.some((r, i) => r.opId !== rows[i].op_id)) {
          throw new SyncTransportError('unavailable');
        }
      } catch (error) {
        const code = error instanceof SyncTransportError ? error.code : 'unavailable';
        for (const row of rows) {
          const now = await this.db.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
          if (now?.status === 'in_flight') await markSyncOpRetry(this.db, row.op_id, code, this.scope);
        }
        throw error;
      }
      for (let i = 0; i < rows.length; i++) await this.settle(rows[i], results[i]);
      await this.skipOwnChanges(results);
    }
  }

  /** When the only new changes are ours, the cursor moves past them without downloading them again. */
  private async skipOwnChanges(results: OpResult[]) {
    const applied = results.flatMap((r) => (r.outcome === 'applied' && !r.replayed ? [r.changeSeq] : []));
    if (!applied.length) return;
    await this.db.withTransaction(async (tx) => {
      await this.guard(tx);
      const row = await tx.getFirst<{ pull_cursor: string; invalidated: number }>(
        'SELECT pull_cursor, invalidated FROM sync_checkpoint WHERE owner_id = ? AND app_id = ?',
        [this.scope.ownerId, this.scope.appId],
      );
      const cursor = row && !Number(row.invalidated) ? decodeCursor(row.pull_cursor) : null;
      if (!cursor || applied.some((seq, i) => seq !== cursor.seq + i + 1)) return;
      await this.writeCursor(tx, encodeCursor(cursor.spaceEpoch, applied[applied.length - 1]));
    });
  }

  private async settle(row: SyncOutboxRow, result: OpResult) {
    await this.db.withTransaction(async (tx) => {
      await this.guard(tx);
      const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
      if (now?.status !== 'in_flight') return;
      if (result.outcome === 'applied' || result.outcome === 'converged') {
        await acknowledgeSyncOp(tx, row.op_id, result.proof, this.scope, result.revision);
        await tx.run(
          'UPDATE sync_checkpoint SET push_seq = MAX(push_seq, ?) WHERE owner_id = ? AND app_id = ?',
          [row.seq, this.scope.ownerId, this.scope.appId],
        );
        this.report.pushed += 1;
      } else if (result.outcome === 'conflict') {
        if (result.remote) await this.check(result.remote);
        await markSyncOpConflict(tx, row.op_id, { payload: '', revision: 0 }, this.scope);
        await tx.run('UPDATE sync_outbox SET last_error = ? WHERE op_id = ?', [result.reason, row.op_id]);
        if (result.remote) await this.rememberRemote(tx, result.remote, result.reason);
        this.report.conflicts += 1;
      } else if (result.outcome === 'rejected') {
        await markSyncOpBlocked(tx, row.op_id, result.code, this.scope);
        this.report.rejected += 1;
      }
    });
  }
}
