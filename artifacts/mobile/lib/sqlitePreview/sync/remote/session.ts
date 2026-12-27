/**
 * Protocol session over the 05B outbox. It is a contract harness for 05C:
 * product sync stays off and no business adapter ships with it.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { supabaseUserIdFromOwner } from '../../remoteOwner.ts';
import { readSyncMeta, storageFailure, writeSyncMeta } from '../migrate.ts';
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
  addStateTerm,
  batchRemoteOps,
  compareIds,
  decodeCursor,
  encodeCursor,
  entityKindSpec,
  entityParent,
  entityStateTerm,
  formatStateHash,
  isMassDelete,
  remoteOpBytes,
  utf8Length,
  validatePayload,
  validateRemoteOp,
  type OpResult,
  type SyncCursor,
  type ReconcileMode,
  type RemoteAppId,
  type RemoteEntity,
  type RemoteOp,
  type SyncRequestScope,
  type SyncTransport,
} from './contract.ts';
import {
  advancePublicationConsent,
  consentWithheld,
  decidePublicationConsent,
  readPublicationConsent,
  type ConsentState,
} from './consent.ts';
import {
  InvalidSyncResponse,
  checkComplete,
  checkLookup,
  checkOpen,
  checkEntity,
  checkPull,
  checkPush,
  checkSnapshot,
  type SnapshotPosition,
} from './validate.ts';

export type LocalEntity = { entityKind: SyncEntityKind; entityId: string; payload: string };

/** Business side of the protocol. 05D provides the real implementation. */
export interface SyncLocalAdapter {
  list(db: OpeningsSqlDatabase): Promise<LocalEntity[]>;
  read(db: OpeningsSqlDatabase, entityKind: SyncEntityKind, entityId: string): Promise<LocalEntity | null>;
  /** Writes remote content inside the caller's transaction and records no outbox operation. */
  apply(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<void>;
  /** Payload version this adapter reads and writes. Defaults to the 05C harness version 1. */
  readonly payloadVersion?: number;
  /**
   * Whether `entity` can be written now. A blocked entity waits for later
   * entities of the same stream. Unresolved references become conflicts
   * unless canDefer identifies an incomplete publication.
   */
  blocked?(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<string | null>;
  /**
   * Applies a blocked parent together with its blocked children when neither
   * can be written alone. Returns false when the group cannot be written.
   */
  regroup?(db: OpeningsSqlDatabase, parent: RemoteEntity, children: RemoteEntity[]): Promise<boolean>;
  /** Only for clean entities whose counterpart may arrive in a later cycle. */
  canDefer?(db: OpeningsSqlDatabase, entity: RemoteEntity, reason: string): Promise<boolean>;
  /** Bounded iteration over local entities. */
  batches?(db: OpeningsSqlDatabase): AsyncIterable<LocalEntity[]>;
  ids?(db: OpeningsSqlDatabase): AsyncIterable<Array<Pick<LocalEntity, 'entityKind' | 'entityId'>>>;
  /** Called after remote changes were committed. */
  committed?(): void;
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
  /** Explicit answer of the user for the first publication. Omit it on ordinary cycles. */
  initialPublication?: 'grant' | 'defer';
};

export type SyncCycleReport = {
  mode: ReconcileMode | null;
  pulled: number;
  pushed: number;
  conflicts: number;
  rejected: number;
  seeded: number;
  /** Remote entities awaiting a compatible game or annotation. */
  dependencies: number;
  /** Operations waiting for remote space. */
  deferred: number;
  /** Operations waiting for a parent or child entity. */
  waiting: number;
  /** Number of existing local entities that need consent before publication. */
  awaitingConfirmation: number;
  consent: ConsentState;
  /** `pages` means only the received pages were checked. */
  verification: 'none' | 'pages' | 'complete';
};

export const SYNC_META_REMOTE_MODE = 'remote_reconcile';
/** Last remote position this database has seen. Survives an invalidated checkpoint. */
export const SYNC_META_CONTINUITY = 'remote_continuity';
export const SYNC_META_REPAIR = 'remote_repair';

type SavedMode = { generation: number; epoch: number; spaceEpoch: string; mode: ReconcileMode };

type StateRow = {
  local_revision: number;
  remote_revision: number | null;
  base_revision: number;
  digest: string | null;
  deleted: number;
  revision_counter: number;
};

const DEPENDENCY_PREFIX = 'remote_dependency:';
const WHERE = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
const keyOf = (kind: string, id: string) => `${kind}\n${id}`;
const running = new WeakMap<OpeningsSqlDatabase, Promise<unknown>>();

export function remoteOpFromOutbox(row: SyncOutboxRow, payloadVersion = 1): RemoteOp {
  return {
    opId: row.op_id,
    seq: Number(row.seq),
    entityKind: row.entity_kind,
    entityId: row.entity_id,
    kind: row.op_kind === 'delete' ? 'delete' : 'upsert',
    baseRevision: Number(row.base_revision),
    payloadVersion,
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
  private spaceEpoch = '';
  private regressed = false;
  private floor = 0;
  private stateHash = '';
  private readonly parents = new Map<string, { digest: string; parent: string | null }>();
  private readonly checked = new Map<string, string>();
  private deferredRemote = new Map<string, RemoteEntity>();
  private readonly report: SyncCycleReport = {
    mode: null, dependencies: 0, pulled: 0, pushed: 0, conflicts: 0, rejected: 0, seeded: 0, deferred: 0, waiting: 0, awaitingConfirmation: 0,
    consent: 'not_requested', verification: 'none',
  };

  constructor(options: SyncSessionOptions) {
    this.o = options;
    this.db = options.db;
  }

  private get pageSize() {
    return this.o.pageSize ?? SYNC_LIMITS.pullRows;
  }

  private get version() {
    return this.o.adapter.payloadVersion ?? 1;
  }

  private remoteOp(row: SyncOutboxRow): RemoteOp {
    return remoteOpFromOutbox(row, this.version);
  }

  private async invalidOp(row: SyncOutboxRow): Promise<string | null> {
    const op = this.remoteOp(row);
    const code = validateRemoteOp(op);
    if (code) return code;
    if (this.checked.get(row.op_id) === row.digest) return null;
    if ((await syncPayloadDigest(row.payload)) !== row.digest) return 'digest_mismatch';
    const schema = validatePayload(op.entityKind, op.entityId, op.payloadVersion, op.payload, op.kind === 'delete');
    if (!schema) this.checked.set(row.op_id, row.digest);
    return schema;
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
    this.report.consent = this.o.initialPublication
      ? await decidePublicationConsent(this.db, this.scope.ownerId, this.o.initialPublication)
      : await readPublicationConsent(this.db, this.scope.ownerId);
    const checkpoint = await this.checkpoint();
    const cursor = checkpoint && !Number(checkpoint.invalidated) && decodeCursor(checkpoint.pull_cursor) ? checkpoint.pull_cursor : null;
    const continuity = await this.continuity();
    const repair = (await readSyncMeta(this.db, SYNC_META_REPAIR)) === '1';
    const history = await this.hasHistory();
    // The continuity record lets the server notice a reset even when the checkpoint is invalidated.
    const presented = repair ? null : (cursor ?? continuity);
    const opened = await this.o.transport.open({ ...this.req, restoreEpoch: this.epoch, cursor: presented, settledSeq: await this.settledSeq() });
    const { head, floor } = checkOpen(opened);
    this.generation = opened.generation;
    this.spaceEpoch = opened.spaceEpoch;
    this.floor = floor.seq;
    this.stateHash = opened.stateHash;

    const known = continuity ? decodeCursor(continuity) : null;
    const saved = await this.savedMode();
    const resumed = saved !== null && saved.generation === this.generation && saved.epoch === this.epoch && saved.spaceEpoch === opened.spaceEpoch;
    const broken =
      (known !== null && (known.spaceEpoch !== head.spaceEpoch || head.seq < known.seq || (head.seq === known.seq && head.anchor !== known.anchor))) ||
      (known === null && history && !resumed);
    if (broken && opened.state === 'ready') {
      await this.markRepair();
      throw new InvalidSyncResponse('continuity_unnoticed');
    }

    if (opened.state === 'reconciling') {
      const done = await this.reconcile(broken ? 'discontinuity' : (opened.mode ?? 'expired'));
      if (!done) return this.report;
    } else if (!cursor) {
      await this.markRepair();
      throw new SyncTransportError('reconcile_required');
    } else {
      await this.settleSent(null);
      await this.resumeDependencies();
    }
    if (opened.state === 'reconciling' || opened.head !== cursor) await this.pullAll();
    this.report.dependencies = this.deferredRemote.size;
    await this.verifyState();
    await this.pushAll();
    this.report.consent = await readPublicationConsent(this.db, this.scope.ownerId);
    if (consentWithheld(this.report.consent)) {
      this.report.awaitingConfirmation = new Set((await this.pendingHeads(this.db)).map((op) => keyOf(op.entity_kind, op.entity_id))).size;
    } else if (this.report.consent === 'granted' && !this.report.deferred && !this.report.waiting) {
      this.report.consent = await advancePublicationConsent(this.db, this.scope.ownerId, 'granted', 'completed');
    }
    return this.report;
  }

  private async consent(db: OpeningsSqlDatabase = this.db): Promise<ConsentState> {
    this.report.consent = await readPublicationConsent(db, this.scope.ownerId);
    return this.report.consent;
  }

  private async continuity(): Promise<string | null> {
    const raw = await readSyncMeta(this.db, SYNC_META_CONTINUITY);
    return raw && decodeCursor(raw) ? raw : null;
  }

  private async hasHistory(): Promise<boolean> {
    return Boolean(
      await this.db.getFirst<{ n: number }>(
        `SELECT 1 AS n FROM sync_entity_state WHERE owner_id = ? AND app_id = ? AND (remote_revision > 0 OR base_revision > 0) LIMIT 1`,
        [this.scope.ownerId, this.scope.appId],
      ),
    );
  }

  private async savedMode(): Promise<SavedMode | null> {
    const raw = await readSyncMeta(this.db, SYNC_META_REMOTE_MODE);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SavedMode;
    } catch {
      return null;
    }
  }

  private async markRepair() {
    await writeSyncMeta(this.db, SYNC_META_REPAIR, '1');
  }

  // One row per unresolved entity in this account database. A new snapshot
  // rebuilds the inbox from scratch, including after restore or discontinuity.
  private async resumeDependencies() {
    if (!this.o.adapter.canDefer) return;
    const rows = await this.db.getAll<{ key: string }>('SELECT key FROM sync_meta WHERE key GLOB ?', [DEPENDENCY_PREFIX + '*']);
    for (const { key } of rows) {
      const entity: RemoteEntity = JSON.parse((await readSyncMeta(this.db, key))!);
      await checkEntity(entity);
      this.check(entity);
      const id = keyOf(entity.entityKind, entity.entityId);
      if (key !== DEPENDENCY_PREFIX + id) throw new InvalidSyncResponse('dependency_key');
      this.deferredRemote.set(id, entity);
    }
  }

  /** Compares the local view of live remote entities with the server checksum. */
  private async verifyState() {
    const scope = [this.scope.ownerId, this.scope.appId];
    const busy =
      (await this.db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status != 'acked' LIMIT 1`, scope)) ||
      (await this.db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE owner_id = ? AND app_id = ? LIMIT 1`, scope));
    this.report.verification = 'pages';
    if (busy) return;
    const rows = await this.db.getAll<{ entity_kind: string; entity_id: string; base_revision: number; digest: string | null }>(
      `SELECT entity_kind, entity_id, base_revision, digest FROM sync_entity_state
       WHERE owner_id = ? AND app_id = ? AND deleted = 0 AND base_revision > 0`,
      scope,
    );
    let total = 0n;
    for (const row of rows) {
      if (this.deferredRemote.has(keyOf(row.entity_kind, row.entity_id))) continue;
      if (!row.digest) return;
      total = addStateTerm(total, entityStateTerm(row.entity_kind, row.entity_id, Number(row.base_revision), row.digest));
    }
    for (const e of this.deferredRemote.values()) {
      if (!e.deleted) total = addStateTerm(total, entityStateTerm(e.entityKind, e.entityId, e.revision, e.digest));
    }
    if (formatStateHash(total) !== this.stateHash) {
      await this.markRepair();
      throw new InvalidSyncResponse('state_hash');
    }
    this.report.verification = 'complete';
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
    await writeSyncMeta(tx, SYNC_META_CONTINUITY, cursor);
  }

  private async checkpointPull(tx: OpeningsSqlDatabase, cursor: string) {
    // Never advance past a dependency without committing its payload as well.
    await this.writeCursor(tx, cursor);
    if (this.o.adapter.canDefer) {
      await tx.run('DELETE FROM sync_meta WHERE key GLOB ?', [DEPENDENCY_PREFIX + '*']);
      for (const [id, entity] of this.deferredRemote) {
        await writeSyncMeta(tx, DEPENDENCY_PREFIX + id, JSON.stringify(entity));
      }
    }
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

  private check(entity: RemoteEntity) {
    const spec = entityKindSpec(entity.entityKind);
    if (!spec || entity.payloadVersion > spec.maxPayload) throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
    if (this.o.adapter.payloadVersion !== undefined && entity.payloadVersion !== this.version) {
      throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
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

    if (mode && mode !== 'discontinuity' && state && entity.revision < base) {
      // Revisions never go back on a continuous history.
      this.regressed = true;
      mode = 'discontinuity';
    }

    if (ops.length) {
      const first = ops[0];
      if (mode === 'discontinuity') {
        await this.hold(tx, first, 'remote_discontinuity');
        await this.rememberRemote(tx, entity, 'remote_discontinuity');
        return;
      }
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
      if (entity.revision < base) throw new InvalidSyncResponse('revision_regression');
      if (entity.revision === base) {
        if (state?.digest && state.digest !== entity.digest && !(entity.deleted && Number(state.deleted))) {
          throw new InvalidSyncResponse('revision_reuse');
        }
        return;
      }
      await this.adopt(tx, entity, true);
      return;
    }

    const local = await this.o.adapter.read(tx, kind, id);
    if (!local) {
      if (mode === 'discontinuity') await this.resetBase(tx, kind, id);
      await this.adopt(tx, entity, true);
      return;
    }
    const digest = await syncPayloadDigest(local.payload);
    if (!entity.deleted && digest === entity.digest) {
      if (mode === 'discontinuity') await this.resetBase(tx, kind, id);
      await this.adopt(tx, entity, false);
      return;
    }
    const synced = base > 0 && state?.digest === digest;
    if (mode !== 'discontinuity' && synced && entity.revision >= base) {
      await this.adopt(tx, entity, true);
      return;
    }
    const reason = mode === 'discontinuity' ? 'remote_discontinuity' : 'reconcile_divergence';
    await this.rememberLocal(tx, kind, id, local.payload, Number(state?.local_revision ?? 0), mode === 'restore' ? 'restored' : 'local', reason);
    await this.rememberRemote(tx, entity, reason);
    this.report.conflicts += 1;
  }

  private async resetBase(tx: OpeningsSqlDatabase, kind: string, id: string) {
    await tx.run(`UPDATE sync_entity_state SET remote_revision = NULL, base_revision = 0 WHERE ${WHERE}`, this.key(kind, id));
  }

  private async pullAll(mode: ReconcileMode | null = null, start?: string, seen?: Set<string>): Promise<string> {
    let cursor = start ?? (await this.checkpoint())!.pull_cursor;
    for (;;) {
      const from = decodeCursor(cursor)!;
      const page = await this.o.transport.pull({ ...this.req, generation: this.generation, cursor, limit: this.pageSize });
      const { floor } = await checkPull(page, from, this.pageSize);
      this.floor = Math.max(this.floor, floor.seq);
      for (const entity of page.entities) this.check(entity);
      await this.applyPage(page.entities, mode, !mode && !page.hasMore, async (tx) => {
        if (!mode && (!this.deferredRemote.size || !page.hasMore)) await this.checkpointPull(tx, page.cursor);
        else if (mode && this.regressed) await this.saveMode(tx, 'discontinuity');
      });
      for (const entity of page.entities) seen?.add(keyOf(entity.entityKind, entity.entityId));
      this.report.pulled += page.entities.length;
      this.stateHash = page.stateHash;
      cursor = page.cursor;
      if (!page.hasMore) return cursor;
    }
  }

  /** Applies one page. Entities whose references are not ready wait for a later page. */
  private async applyPage(entities: RemoteEntity[], mode: ReconcileMode | null, last: boolean, after: (tx: OpeningsSqlDatabase) => Promise<void>) {
    const adapter = this.o.adapter;
    if (!adapter.blocked) {
      await this.transaction(async (tx) => {
        for (const entity of entities) await this.applyRemote(tx, entity, this.regressed && mode ? 'discontinuity' : mode);
        await after(tx);
      });
      return;
    }
    const queue = new Map(this.deferredRemote);
    for (const entity of entities) {
      const k = keyOf(entity.entityKind, entity.entityId);
      const held = queue.get(k);
      if (!held || entity.revision >= held.revision) queue.set(k, entity);
    }
    const previous = this.deferredRemote;
    this.deferredRemote = queue;
    try {
      await this.transaction(async (tx) => {
        const current = () => (this.regressed && mode ? 'discontinuity' : mode);
        let progress = true;
        while (progress && queue.size) {
          progress = false;
          for (const [k, entity] of queue) {
            if (await this.mustWait(tx, entity)) continue;
            queue.delete(k);
            await this.applyRemote(tx, entity, current());
            progress = true;
          }
        }
        if (adapter.regroup && queue.size) {
          for (const [k, parent] of [...queue]) {
            if (parent.deleted || parent.entityKind !== 'game') continue;
            const children = [...queue].filter(([, e]) => e.entityKind === 'annotation' && e.entityId.slice(0, e.entityId.lastIndexOf(':')) === parent.entityId);
            if (!children.length) continue;
            if (mode && !(await this.cleanlySynced(tx, [parent, ...children.map(([, e]) => e)], current()))) continue;
            if (!(await adapter.regroup(tx, parent, children.map(([, e]) => e)))) continue;
            queue.delete(k);
            await this.applyRemote(tx, parent, current());
            for (const [ck, child] of children) {
              queue.delete(ck);
              await this.applyRemote(tx, child, current());
            }
          }
          for (const [k, entity] of queue) {
            if (await this.mustWait(tx, entity)) continue;
            queue.delete(k);
            await this.applyRemote(tx, entity, current());
          }
        }
        if (last) {
          for (const [k, entity] of queue) {
            const reason = (await adapter.blocked!(tx, entity)) ?? 'reference_unresolved';
            if (await adapter.canDefer?.(tx, entity, reason) && await this.cleanlySynced(tx, [entity], current())) continue;
            queue.delete(k);
            await this.refuseRemote(tx, entity, reason, current());
          }
        }
        await after(tx);
      });
    } catch (error) {
      this.deferredRemote = previous;
      throw error;
    }
    if (entities.length) adapter.committed?.();
  }

  private async cleanlySynced(tx: OpeningsSqlDatabase, entities: RemoteEntity[], mode: ReconcileMode | null): Promise<boolean> {
    if (mode === 'discontinuity') return false;
    for (const e of entities) {
      const local = await this.o.adapter.read(tx, e.entityKind as SyncEntityKind, e.entityId);
      if (!local) continue;
      const state = await this.state(tx, e.entityKind, e.entityId);
      const base = Number(state?.base_revision ?? 0);
      if (base === 0 || e.revision <= base || state?.digest !== (await syncPayloadDigest(local.payload))) return false;
    }
    return true;
  }

  private async mustWait(tx: OpeningsSqlDatabase, entity: RemoteEntity): Promise<boolean> {
    const state = await this.state(tx, entity.entityKind, entity.entityId);
    if (state && entity.revision <= Number(state.base_revision)) return false;
    if (await this.inConflict(tx, entity.entityKind, entity.entityId)) return false;
    if ((await this.openOps(tx, entity.entityKind, entity.entityId)).length) return false;
    return (await this.o.adapter.blocked!(tx, entity)) !== null;
  }

  private async refuseRemote(tx: OpeningsSqlDatabase, entity: RemoteEntity, reason: string, mode: ReconcileMode | null) {
    const local = await this.o.adapter.read(tx, entity.entityKind as SyncEntityKind, entity.entityId);
    const state = await this.state(tx, entity.entityKind, entity.entityId);
    if (local) {
      await this.rememberLocal(tx, entity.entityKind, entity.entityId, local.payload, Number(state?.local_revision ?? 0), mode === 'restore' ? 'restored' : 'local', reason);
    }
    await this.rememberRemote(tx, entity, reason);
    this.report.conflicts += 1;
  }

  private async transaction<T>(work: (tx: OpeningsSqlDatabase) => Promise<T>): Promise<T> {
    try {
      return await this.db.withTransaction(async (tx) => {
        await this.guard(tx);
        return work(tx);
      });
    } catch (error) {
      if (error instanceof InvalidSyncResponse) await this.markRepair();
      throw storageFailure(error);
    }
  }

  private saveMode(tx: OpeningsSqlDatabase, mode: ReconcileMode) {
    const saved: SavedMode = { generation: this.generation, epoch: this.epoch, spaceEpoch: this.spaceEpoch, mode };
    return writeSyncMeta(tx, SYNC_META_REMOTE_MODE, JSON.stringify(saved));
  }

  private async reconcile(serverMode: ReconcileMode): Promise<boolean> {
    const saved = await this.savedMode();
    let mode = serverMode;
    if (saved && saved.generation === this.generation && saved.epoch === this.epoch && saved.spaceEpoch === this.spaceEpoch) {
      mode = serverMode === 'discontinuity' ? serverMode : saved.mode;
    } else if (mode === 'initial' && ((await this.hasHistory()) || (await this.checkpoint()) || (await this.continuity()))) {
      mode = 'expired';
    }
    this.report.mode = mode;
    await this.transaction(async (tx) => {
      await this.saveMode(tx, mode);
      await tx.run('DELETE FROM sync_meta WHERE key = ?', [SYNC_META_REPAIR]);
      await tx.run(
        `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at) VALUES (?, ?, '0', 0, 1, ?)
         ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', invalidated = 1, updated_at = excluded.updated_at`,
        [this.scope.ownerId, this.scope.appId, Date.now()],
      );
    });

    await this.settleSent(mode);
    if (mode === 'discontinuity') await this.transaction((tx) => this.holdAll(tx));

    const seen = new Set<string>();
    let page: string | null = null;
    let resume: string | null = null;
    let position: SnapshotPosition | null = null;
    let total = 0;
    do {
      const response = await this.o.transport.snapshot({ ...this.req, generation: this.generation, page, limit: this.pageSize });
      position = await checkSnapshot(response, this.spaceEpoch, this.generation, this.pageSize, position, resume);
      for (const entity of response.entities) this.check(entity);
      await this.applyPage(response.entities, mode, false, async (tx) => {
        if (this.regressed) await this.saveMode(tx, 'discontinuity');
      });
      for (const entity of response.entities) seen.add(keyOf(entity.entityKind, entity.entityId));
      this.report.pulled += response.entities.length;
      resume = response.resumeCursor;
      if (page === null) total = response.total!;
      page = response.nextPage;
    } while (page !== null);
    if (seen.size < total) throw new InvalidSyncResponse('snapshot_incomplete');

    const cursor = await this.pullAll(mode, resume, seen);
    if (this.deferredRemote.size) await this.applyPage([], mode, true, async () => undefined);
    if (this.regressed) mode = 'discontinuity';
    this.report.mode = mode;

    let consent = await this.consent();
    if (mode === 'initial' || consentWithheld(consent)) {
      const pending = await this.unpublished(this.db, seen);
      if (consent === 'not_requested') {
        consent = await advancePublicationConsent(this.db, this.scope.ownerId, 'not_requested', pending > 0 ? 'pending' : 'completed');
        this.report.consent = consent;
      }
      if (consentWithheld(consent)) {
        this.report.awaitingConfirmation = pending;
        this.report.verification = 'pages';
        return false;
      }
    }
    const settled = await this.transaction(async (tx) => {
      if (consentWithheld(await this.consent(tx))) return false;
      if (mode === 'discontinuity') await this.holdAll(tx);
      await this.settleLocalOnly(tx, mode, seen);
      await this.checkpointPull(tx, cursor);
      await this.saveMode(tx, mode);
      return true;
    });
    if (settled) this.o.adapter.committed?.();
    if (!settled) {
      this.report.awaitingConfirmation = await this.unpublished(this.db, seen);
      this.report.verification = 'pages';
      return false;
    }
    checkComplete(
      await this.o.transport.completeReconcile({ ...this.req, generation: this.generation, cursor, settledSeq: await this.settledSeq() }),
      this.generation,
    );
    await this.db.run('DELETE FROM sync_meta WHERE key = ?', [SYNC_META_REMOTE_MODE]);
    return true;
  }

  private async holdAll(tx: OpeningsSqlDatabase) {
    const done = new Set<string>();
    for (const op of await listPendingSyncOps(tx, this.scope.ownerId)) {
      const k = keyOf(op.entity_kind, op.entity_id);
      if (done.has(k)) continue;
      done.add(k);
      await this.hold(tx, op, 'remote_discontinuity');
    }
  }

  /** Local entities that a first publication would send, whatever their outbox state. */
  private async unpublished(db: OpeningsSqlDatabase, seen: Set<string>): Promise<number> {
    const keys = new Set<string>();
    const adapter = this.o.adapter;
    const source = adapter.ids ? adapter.ids(db) : [await adapter.list(db)];
    for await (const batch of source) {
      for (const local of batch) {
        const k = keyOf(local.entityKind, local.entityId);
        if (!seen.has(k)) keys.add(k);
      }
    }
    for (const op of await this.pendingHeads(db)) keys.add(keyOf(op.entity_kind, op.entity_id));
    return keys.size;
  }

  /** Operations that may have reached the server are settled from their receipts. */
  private async settleSent(mode: ReconcileMode | null) {
    const sent: SyncOutboxRow[] = [];
    const pending = this.version !== 1 ? await this.pendingHeads(this.db) : await listPendingSyncOps(this.db, this.scope.ownerId);
    for (const op of pending) {
      if (Number(op.attempt_count) === 0) continue;
      if (this.version !== 1) await this.load(this.db, op);
      if (await this.isolateIfInvalid(op)) continue;
      sent.push(op);
    }
    const byId = new Map(sent.map((op) => [op.op_id, op]));
    for (const batch of batchRemoteOps(sent.map((row) => this.remoteOp(row)))) {
      const response = await this.o.transport.lookup({ ...this.req, generation: this.generation, ops: batch });
      await checkLookup(response, batch);
      for (let i = 0; i < batch.length; i++) {
        const row = byId.get(batch[i].opId)!;
        const current = await this.db.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [row.op_id]);
        if (!current || current.status !== 'retry') continue;
        const result = response.results[i];
        if (result) {
          await this.transaction(async (tx) => {
            await markSyncOpInFlight(tx, row.op_id, this.scope);
            await this.settleIn(tx, row, result);
          });
        } else if (mode === 'restore' || mode === 'expired' || mode === 'discontinuity') {
          await this.transaction((tx) =>
            this.hold(tx, row, mode === 'discontinuity' ? 'remote_discontinuity' : 'unconfirmed_after_reconcile', mode === 'restore' ? 'restored' : 'local'),
          );
        }
      }
    }
  }

  /** A permanently unpublishable operation is set aside with its content kept. */
  private async isolateIfInvalid(row: SyncOutboxRow): Promise<boolean> {
    const code = await this.invalidOp(row);
    if (!code) return false;
    await this.transaction((tx) => this.isolate(tx, row, code!));
    return true;
  }

  private async isolate(tx: OpeningsSqlDatabase, row: SyncOutboxRow, code: string) {
    await markSyncOpBlocked(tx, row.op_id, `isolated:${code}:${utf8Length(row.payload)}`, this.scope);
    this.report.rejected += 1;
  }

  private async settleLocalOnly(tx: OpeningsSqlDatabase, mode: ReconcileMode, seen: Set<string>) {
    const origin: SyncConflictOrigin = mode === 'restore' ? 'restored' : 'local';
    const present = new Set<string>();
    const rank = (kind: string) => entityKindSpec(kind)?.rank ?? 99;
    const adapter = this.o.adapter;
    const source = adapter.batches
      ? adapter.batches(tx)
      : [(await adapter.list(tx)).sort((a, b) => rank(a.entityKind) - rank(b.entityKind) || compareIds(a.entityId, b.entityId))];

    const vanished: Array<{ local: LocalEntity; state: StateRow; digest: string }> = [];
    let synced = 0;
    for await (const batch of source) for (const local of batch) {
      const k = keyOf(local.entityKind, local.entityId);
      present.add(k);
      const state = await this.state(tx, local.entityKind, local.entityId);
      if (Number(state?.base_revision ?? 0) > 0) synced += 1;
      if (seen.has(k) || (await this.inConflict(tx, local.entityKind, local.entityId))) continue;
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
      const reason = mode === 'discontinuity' ? 'remote_discontinuity' : 'absent_remotely';
      if (ops.length) {
        await this.hold(tx, ops[0], reason, origin);
        continue;
      }
      const digest = await syncPayloadDigest(local.payload);
      // Absence only means an expired tombstone when tombstones were actually compacted.
      if (mode !== 'discontinuity' && this.floor > 0 && Number(state?.base_revision ?? 0) > 0 && state!.digest === digest) {
        vanished.push({ local, state: state!, digest });
        continue;
      }
      await this.rememberLocal(tx, local.entityKind, local.entityId, local.payload, Number(state?.local_revision ?? 0), origin, reason);
      this.report.conflicts += 1;
    }
    const mass = isMassDelete(vanished.length, synced);
    if (this.o.adapter.blocked && !mass) {
      vanished.sort((a, b) => rank(b.local.entityKind) - rank(a.local.entityKind) || compareIds(b.local.entityId, a.local.entityId));
      const ordered: typeof vanished = [];
      let rest = vanished.splice(0);
      while (rest.length) {
        const later: typeof vanished = [];
        for (const item of rest) {
          const gone: RemoteEntity = {
            entityKind: item.local.entityKind, entityId: item.local.entityId, revision: Number(item.state.remote_revision ?? item.state.base_revision),
            changeSeq: 0, deleted: true, payloadVersion: this.version, payload: '', digest: item.digest, originInstallId: '', anchor: '',
          };
          if (await this.o.adapter.blocked(tx, gone)) later.push(item);
          else await this.adopt(tx, gone, true);
        }
        if (later.length === rest.length) {
          ordered.push(...later);
          break;
        }
        rest = later;
      }
      vanished.push(...ordered);
    }
    for (const { local, state, digest } of vanished) {
      if (mass) {
        await this.rememberLocal(tx, local.entityKind, local.entityId, local.payload, Number(state.local_revision), origin, 'mass_absence');
        this.report.conflicts += 1;
        continue;
      }
      const gone: RemoteEntity = {
        entityKind: local.entityKind, entityId: local.entityId, revision: Number(state.remote_revision ?? state.base_revision),
        changeSeq: 0, deleted: true, payloadVersion: this.version, payload: '', digest, originInstallId: '', anchor: '',
      };
      const blocked = this.o.adapter.blocked ? await this.o.adapter.blocked(tx, gone) : null;
      if (blocked) {
        await this.rememberLocal(tx, local.entityKind, local.entityId, local.payload, Number(state.local_revision), origin, blocked);
        this.report.conflicts += 1;
        continue;
      }
      await this.adopt(tx, gone, true);
    }
    for (const op of await this.pendingHeads(tx)) {
      const k = keyOf(op.entity_kind, op.entity_id);
      if (seen.has(k) || present.has(k)) continue;
      present.add(k);
      await this.load(tx, op);
      if (mode === 'initial' && Number(op.base_revision) === 0) continue;
      await this.hold(tx, op, 'absent_remotely', origin);
    }
  }

  private async parentKey(tx: OpeningsSqlDatabase, row: SyncOutboxRow): Promise<string | null> {
    if (this.version !== 1) {
      if (row.entity_kind === 'annotation') {
        const cut = row.entity_id.lastIndexOf(':');
        return cut > 0 ? keyOf('game', row.entity_id.slice(0, cut)) : null;
      }
      if (row.op_kind !== 'delete') {
        const cached = this.parents.get(row.op_id);
        if (cached?.digest === row.digest) return cached.parent;
        const parent = entityParent(row.entity_kind, row.entity_id, row.payload, this.version);
        const k = parent ? keyOf(parent.kind, parent.id) : null;
        this.parents.set(row.op_id, { digest: row.digest, parent: k });
        return k;
      }
    } else {
      const parent = entityParent(row.entity_kind, row.entity_id, row.payload);
      if (parent) return keyOf(parent.kind, parent.id);
    }
    if (row.op_kind !== 'delete' || row.entity_kind === 'annotation') return null;
    const tomb = await tx.getFirst<{ parent_id: string | null }>(`SELECT parent_id FROM sync_tombstones WHERE ${WHERE}`, this.key(row.entity_kind, row.entity_id));
    return tomb?.parent_id ? keyOf('folder', tomb.parent_id) : null;
  }

  private cyclic(start: string, parents: Map<string, string | null>): boolean {
    let at = parents.get(start) ?? null;
    for (let n = 0; at && n <= parents.size; n++) {
      if (at === start) return true;
      at = parents.get(at) ?? null;
    }
    return false;
  }

  /** Pending operations without their payloads, so a large outbox is not held in memory. */
  private pendingHeads(tx: OpeningsSqlDatabase) {
    return tx.getAll<SyncOutboxRow>(
      `SELECT op_id, owner_id, app_id, seq, entity_kind, entity_id, op_kind, local_revision, base_revision, digest,
              '' AS payload, status, created_at, updated_at, attempt_count, last_error, ack_proof, origin_install_id, restore_epoch
       FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq ASC`,
      [this.scope.ownerId, this.scope.appId],
    );
  }

  private async load(tx: OpeningsSqlDatabase, row: SyncOutboxRow) {
    row.payload = (await tx.getFirst<{ payload: string }>('SELECT payload FROM sync_outbox WHERE op_id = ?', [row.op_id]))!.payload;
  }

  private async nextBatch(skip: Set<string>, limit: number): Promise<SyncOutboxRow[]> {
    return this.transaction(async (tx) => {
      // Checked in the transaction that takes the batch, so a recorded deferral stops every later batch.
      if (consentWithheld(await this.consent(tx))) return [];
      const lean = this.version !== 1;
      const rows = lean ? await this.pendingHeads(tx) : await listPendingSyncOps(tx, this.scope.ownerId);
      const heads = new Map<string, SyncOutboxRow>();
      for (const row of rows) {
        const k = keyOf(row.entity_kind, row.entity_id);
        if (!heads.has(k)) heads.set(k, row);
      }
      const parents = new Map<string, string | null>();
      const deletingChildren = new Map<string, string[]>();
      if (this.version !== 1) {
        // Every payload is validated before its references are read.
        for (const [k, row] of heads) {
          if (this.checked.get(row.op_id) === row.digest && (row.op_kind === 'delete' || row.entity_kind === 'annotation' || this.parents.get(row.op_id)?.digest === row.digest)) continue;
          await this.load(tx, row);
          const code = await this.invalidOp(row);
          if (code) {
            await this.isolate(tx, row, code);
            heads.delete(k);
            continue;
          }
          await this.parentKey(tx, row);
          row.payload = '';
        }
      }
      for (const [k, row] of heads) {
        const parent = await this.parentKey(tx, row);
        parents.set(k, parent);
        if (parent && row.op_kind === 'delete') deletingChildren.set(parent, [...(deletingChildren.get(parent) ?? []), k]);
      }
      const batch: SyncOutboxRow[] = [];
      let bytes = 0;
      let waiting = 0;
      for (const [k, row] of heads) {
        if (skip.has(k)) continue;
        const parent = parents.get(k);
        let blocked = false;
        if (row.op_kind === 'delete') {
          blocked = deletingChildren.has(k);
        } else if (parent) {
          const p = heads.get(parent);
          // A dependent waits until its parent is acknowledged.
          if (p) blocked = !this.cyclic(k, parents);
          else {
            const cut = parent.indexOf('\n');
            blocked = await this.inConflict(tx, parent.slice(0, cut), parent.slice(cut + 1));
          }
        }
        if (blocked) {
          waiting += 1;
          continue;
        }
        if (lean) {
          if (batch.length >= limit) break;
          await this.load(tx, row);
        }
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
        const op = this.remoteOp(row);
        const code = await this.invalidOp(row);
        if (code) {
          await this.isolate(tx, row, code);
          continue;
        }
        const size = remoteOpBytes(op);
        if (batch.length >= limit || (batch.length && bytes + size > SYNC_LIMITS.pushBytes)) break;
        batch.push(row);
        bytes += size;
      }
      this.report.waiting = waiting;
      for (const row of batch) await markSyncOpInFlight(tx, row.op_id, this.scope);
      return batch;
    });
  }

  private async pushAll() {
    const deferred = new Set<string>();
    let limit: number = SYNC_LIMITS.pushOps;
    let freed = false;
    for (;;) {
      const rows = await this.nextBatch(deferred, limit);
      if (!rows.length) {
        if (deferred.size && freed) {
          deferred.clear();
          freed = false;
          continue;
        }
        this.report.deferred = deferred.size;
        return;
      }
      const ops = rows.map((row) => this.remoteOp(row));
      let results: OpResult[];
      let head: SyncCursor;
      try {
        const response = await this.o.transport.push({
          ...this.req,
          generation: this.generation,
          settledSeq: await this.settledSeq(),
          ops,
          ...(this.o.confirmMassDelete ? { confirmMassDelete: true } : {}),
        });
        head = await checkPush(response, ops, this.spaceEpoch);
        for (const r of response.results) if (r.outcome === 'conflict' && r.remote) this.check(r.remote);
        results = response.results;
      } catch (error) {
        const code = error instanceof SyncTransportError ? error.code : 'unavailable';
        await this.db.withTransaction(async (tx) => {
          for (const row of rows) {
            const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
            if (now?.status !== 'in_flight') continue;
            if (code === 'batch_too_large' && rows.length === 1) await this.isolate(tx, row, 'payload_too_large');
            else await markSyncOpRetry(tx, row.op_id, code, this.scope);
          }
        });
        if (code === 'batch_too_large') {
          limit = Math.max(1, Math.floor(rows.length / 2));
          continue;
        }
        throw error;
      }
      await this.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i++) {
          const result = results[i];
          await this.settleIn(tx, rows[i], result);
          if (result.outcome === 'deferred') deferred.add(keyOf(rows[i].entity_kind, rows[i].entity_id));
          if (result.outcome === 'applied' && (rows[i].op_kind === 'delete' || ops[i].baseRevision > 0)) freed = true;
        }
        await this.skipOwnChanges(tx, results, head);
      });
    }
  }

  /** When the only new changes are ours, the cursor moves past them without downloading them again. */
  private async skipOwnChanges(tx: OpeningsSqlDatabase, results: OpResult[], head: SyncCursor) {
    const applied = results.flatMap((r) => (r.outcome === 'applied' && !r.replayed ? [r.changeSeq] : []));
    if (!applied.length || applied[applied.length - 1] !== head.seq) return;
    const row = await tx.getFirst<{ pull_cursor: string; invalidated: number }>(
      'SELECT pull_cursor, invalidated FROM sync_checkpoint WHERE owner_id = ? AND app_id = ?',
      [this.scope.ownerId, this.scope.appId],
    );
    const cursor = row && !Number(row.invalidated) ? decodeCursor(row.pull_cursor) : null;
    if (!cursor || applied.some((seq, i) => seq !== cursor.seq + i + 1)) return;
    await this.writeCursor(tx, encodeCursor(head.spaceEpoch, head.seq, head.anchor));
  }

  private async settleIn(tx: OpeningsSqlDatabase, row: SyncOutboxRow, result: OpResult) {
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
      await markSyncOpConflict(tx, row.op_id, { payload: '', revision: 0 }, this.scope);
      await tx.run('UPDATE sync_outbox SET last_error = ? WHERE op_id = ?', [result.reason, row.op_id]);
      if (result.remote) await this.rememberRemote(tx, result.remote, result.reason);
      this.report.conflicts += 1;
    } else if (result.outcome === 'rejected') {
      await this.isolate(tx, row, result.code);
    } else if (result.outcome === 'deferred') {
      await markSyncOpRetry(tx, row.op_id, result.code, this.scope);
    }
  }
}

export type IsolatedSyncOp = { opId: string; entityKind: string; entityId: string; code: string; bytes: number };

/** Diagnostic list of operations set aside because they cannot be published. */
export async function listIsolatedSyncOps(db: OpeningsSqlDatabase, ownerId: string): Promise<IsolatedSyncOp[]> {
  const scope = await assertSyncScope(db, ownerId);
  const rows = await db.getAll<SyncOutboxRow>(
    `SELECT * FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'blocked' AND last_error LIKE 'isolated:%' ORDER BY seq`,
    [scope.ownerId, scope.appId],
  );
  return rows.map((row) => {
    const [, code, bytes] = row.last_error!.split(':');
    return { opId: row.op_id, entityKind: row.entity_kind, entityId: row.entity_id, code, bytes: Number(bytes) };
  });
}

/**
 * Explicit recovery after the user corrected an isolated entity.
 * The isolated operation is retired and a new operation carries the corrected content.
 */
export async function recoverIsolatedSyncEntity(
  db: OpeningsSqlDatabase, ownerId: string, entityKind: SyncEntityKind, entityId: string, payload: string, payloadVersion = 1,
): Promise<string> {
  return db.withTransaction(async (tx) => {
    const scope = await assertSyncScope(tx, ownerId);
    const key = [scope.ownerId, scope.appId, entityKind, entityId];
    const rows = await tx.getAll<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE ${WHERE} AND status != 'acked' ORDER BY seq`, key);
    const isolated = rows.find((row) => row.status === 'blocked' && row.last_error?.startsWith('isolated:'));
    if (!isolated) throw new SqlitePreviewError('sqlitepreview_remote_sync_not_isolated');
    const remote = await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${WHERE} AND origin != 'local' LIMIT 1`, key);
    if (remote) throw new SqlitePreviewError('sqlitepreview_remote_sync_conflict_open');
    const digest = await syncPayloadDigest(payload);
    const deleting = rows[rows.length - 1].op_kind === 'delete';
    const probe: RemoteOp = { ...remoteOpFromOutbox(isolated, payloadVersion), opId: 'probe', kind: deleting ? 'delete' : 'upsert', payload, digest };
    const invalid = validateRemoteOp(probe) ?? validatePayload(entityKind, entityId, payloadVersion, payload, deleting);
    if (invalid) throw new SqlitePreviewError(`sqlitepreview_remote_sync_${invalid}`);
    await tx.run(`DELETE FROM sync_outbox WHERE ${WHERE} AND status != 'acked'`, key);
    await tx.run(`DELETE FROM sync_conflicts WHERE ${WHERE}`, key);
    const opId = await recordSyncMutation(tx, { ownerId, entityKind, entityId, opKind: deleting ? 'delete' : 'update', localRevision: 1, payload });
    if (!opId) throw new SqlitePreviewError('sqlitepreview_remote_sync_disarmed');
    return opId;
  });
}
