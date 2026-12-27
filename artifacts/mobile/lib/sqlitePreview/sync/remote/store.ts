/** SQLite access shared by the parts of a sync session. */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { readSyncMeta, storageFailure, writeSyncMeta } from '../migrate.ts';
import { assertSyncScope, rememberSyncVersion, type SyncOutboxRow, type SyncScope } from '../outbox.ts';
import { SYNC_META_INSTALL_ID, SYNC_META_RESTORE_EPOCH, type SyncConflictOrigin } from '../schema.ts';
import type { RemoteEntity } from './contract.ts';
import { collect, nowMs, type SyncCollector, type SyncMeasure } from './metrics.ts';
import { InvalidSyncResponse } from './validate.ts';

export const SYNC_META_REMOTE_MODE = 'remote_reconcile';
/** Last remote position this database has seen. Survives an invalidated checkpoint. */
export const SYNC_META_CONTINUITY = 'remote_continuity';
export const SYNC_META_REPAIR = 'remote_repair';

export const ENTITY_WHERE = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
export const keyOf = (kind: string, id: string) => `${kind}\n${id}`;
export const splitKey = (k: string): [string, string] => {
  const cut = k.indexOf('\n');
  return [k.slice(0, cut), k.slice(cut + 1)];
};

export type StateRow = {
  local_revision: number;
  remote_revision: number | null;
  base_revision: number;
  digest: string | null;
  deleted: number;
  revision_counter: number;
};

export const HEAD_COLUMNS = `op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision, digest,
  '' AS payload, status, created_at, updated_at, attempt_count, last_error, ack_proof, origin_install_id, restore_epoch`;

/** Lets queued local reads and writes run between two slices. */
export const yieldToLocal = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export class SyncStore {
  readonly db: OpeningsSqlDatabase;
  readonly scope: SyncScope;
  readonly installId: string;
  readonly epoch: number;
  readonly measure: SyncCollector<SyncMeasure> | undefined;

  constructor(db: OpeningsSqlDatabase, scope: SyncScope, installId: string, epoch: number, measure?: SyncCollector<SyncMeasure>) {
    this.db = db;
    this.scope = scope;
    this.installId = installId;
    this.epoch = epoch;
    this.measure = measure;
  }

  get owner() {
    return [this.scope.ownerId, this.scope.appId];
  }

  key(kind: string, id: string) {
    return [this.scope.ownerId, this.scope.appId, kind, id];
  }

  /** A restore or owner change during a request discards the response. */
  async guard(tx: OpeningsSqlDatabase) {
    await assertSyncScope(tx, this.scope.ownerId, this.scope.appId);
    const epoch = Number((await readSyncMeta(tx, SYNC_META_RESTORE_EPOCH)) ?? '0');
    if (epoch !== this.epoch || (await readSyncMeta(tx, SYNC_META_INSTALL_ID)) !== this.installId) {
      throw new SqlitePreviewError('sqlitepreview_remote_sync_stale');
    }
  }

  async transaction<T>(work: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    const queued = this.measure ? nowMs() : 0;
    let began = queued;
    let ended = queued;
    try {
      const result = await this.db.withTransaction(async (tx) => {
        if (this.measure) began = nowMs();
        await this.guard(tx);
        const out = await work(tx);
        if (this.measure) ended = nowMs();
        return out;
      });
      collect<SyncMeasure>(this.measure, () => ({ kind: 'transaction', waitMs: began - queued, workMs: ended - began, totalMs: nowMs() - began }));
      return result;
    } catch (error) {
      if (error instanceof InvalidSyncResponse) await this.markRepair();
      throw storageFailure(error);
    }
  }

  markRepair() {
    return writeSyncMeta(this.db, SYNC_META_REPAIR, '1');
  }

  state(tx: OpeningsSqlDatabase, kind: string, id: string) {
    return tx.getFirst<StateRow>(
      `SELECT local_revision, remote_revision, base_revision, digest, deleted, revision_counter FROM sync_entity_state WHERE ${ENTITY_WHERE}`,
      this.key(kind, id),
    );
  }

  openOps(tx: OpeningsSqlDatabase, kind: string, id: string) {
    return tx.getAll<SyncOutboxRow>(
      `SELECT * FROM sync_outbox WHERE ${ENTITY_WHERE} AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq`,
      this.key(kind, id),
    );
  }

  async hasOpenOps(tx: OpeningsSqlDatabase, kind: string, id: string) {
    return Boolean(await tx.getFirst<{ n: number }>(
      `SELECT 1 AS n FROM sync_outbox WHERE ${ENTITY_WHERE} AND status IN ('pending', 'retry', 'in_flight') LIMIT 1`,
      this.key(kind, id),
    ));
  }

  async inConflict(tx: OpeningsSqlDatabase, kind: string, id: string) {
    const key = this.key(kind, id);
    return Boolean(
      (await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${ENTITY_WHERE} LIMIT 1`, key)) ||
        (await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_outbox WHERE ${ENTITY_WHERE} AND status IN ('conflict', 'blocked') LIMIT 1`, key)),
    );
  }

  async rememberRemote(tx: OpeningsSqlDatabase, entity: RemoteEntity, reason: string): Promise<string> {
    const id = await rememberSyncVersion(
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
      `UPDATE sync_entity_state SET remote_revision = MAX(COALESCE(remote_revision, 0), ?) WHERE ${ENTITY_WHERE}`,
      [entity.revision, ...this.key(entity.entityKind, entity.entityId)],
    );
    return id;
  }

  rememberLocal(tx: OpeningsSqlDatabase, kind: string, id: string, payload: string, revision: number, origin: SyncConflictOrigin, reason: string) {
    return rememberSyncVersion(
      tx,
      { owner_id: this.scope.ownerId, app_id: this.scope.appId, entity_kind: kind, entity_id: id, op_id: null, op_kind: 'update', payload, local_revision: revision },
      origin,
      reason,
      Date.now(),
    );
  }

  checkpoint(tx: OpeningsSqlDatabase = this.db) {
    return tx.getFirst<{ pull_cursor: string; invalidated: number }>(
      'SELECT pull_cursor, invalidated FROM sync_checkpoint WHERE owner_id = ? AND app_id = ?',
      this.owner,
    );
  }

  async writeCursor(tx: OpeningsSqlDatabase, cursor: string) {
    await tx.run(
      `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at) VALUES (?, ?, ?, 0, 0, ?)
       ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = excluded.pull_cursor, invalidated = 0, updated_at = excluded.updated_at`,
      [...this.owner, cursor, Date.now()],
    );
    await writeSyncMeta(tx, SYNC_META_CONTINUITY, cursor);
  }

  async load(tx: OpeningsSqlDatabase, row: SyncOutboxRow) {
    row.payload = (await tx.getFirst<{ payload: string }>('SELECT payload FROM sync_outbox WHERE op_id = ?', [row.op_id]))!.payload;
    return row;
  }
}
