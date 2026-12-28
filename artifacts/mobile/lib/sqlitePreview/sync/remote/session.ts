/**
 * One sync cycle over the 05B outbox. Product sync stays off.
 * Responsibilities live in dedicated modules; this one orders the steps.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { supabaseUserIdFromOwner } from '../../remoteOwner.ts';
import { runSyncMaintenance, syncMaintenanceDue } from '../maintenance.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import {
  assertSyncScope, isLocalSyncArmed, markSyncOpInFlight, markSyncOpRetry, recordSyncMutation, recoverInFlightSyncOps,
  syncPayloadDigest, syncSequenceFloor, type SyncOutboxRow,
} from '../outbox.ts';
import { SYNC_META_INSTALL_ID, SYNC_META_RESTORE_EPOCH, type SyncEntityKind } from '../schema.ts';
import { META, metaCount } from '../technical.ts';
import { profileOf, remoteOpFromOutbox, type SyncLocalAdapter } from './adapter.ts';
import { Applier } from './applier.ts';
import { noteAbsent } from './conflicts.ts';
import { advancePublicationConsent, consentWithheld, decidePublicationConsent, readPublicationConsent, type ConsentState } from './consent.ts';
import { entityFrom, fetchVersions, heldContent, refOf, type ContentContext } from './content.ts';
import {
  REMOTE_SYNC_ENABLED, SYNC_LIMITS, SYNC_PROTOCOL_VERSION, SyncTransportError, addStateTerm, decodeCursor, encodeCursor,
  contentMemoryBytes, entityKindSpec, entityStateTerm, entityWireBytes, formatStateHash, opRef, remoteOpBytes, remoteOpWireBytes,
  validatePayload, validateRemoteOp, wireGroupBytes,
  type OpResult, type PageBudget, type ReconcileMode, type RemoteAppId, type RemoteEntity, type RemoteOp, type SyncCursor,
  type SyncRequestScope, type SyncTransport, type WireEntity,
} from './contract.ts';
import { checkDependencies, clearDependencies, dependencyCount, dependencyKeys, readDependency, waitingOn } from './dependencies.ts';
import { adaptiveRead, clearRetryDeadline, readRetryDeadline, recordRetryDeadline, requestSize, responseTooLarge, SyncLimits, tooLarge, type LimitKind } from './limits.ts';
import { collect, nowMs, type SyncCollector, type SyncMeasure } from './metrics.ts';
import { OutboxIndex } from './outboxIndex.ts';
import { clearProgress, DEFAULT_SLICE, markSeen, readProgress, seenCount, wasSeen, writeProgress, type ReconcileProgress, type SliceBudget } from './progress.ts';
import { Receipts } from './receipts.ts';
import { LocalReconciler } from './reconcile.ts';
import { readSyncStatus, recordCycleOutcome, type SyncStatus } from './status.ts';
import { ENTITY_WHERE, keyOf, SYNC_META_CONTINUITY, SYNC_META_REMOTE_MODE, SYNC_META_REPAIR, SyncStore, yieldToLocal } from './store.ts';
import { InvalidSyncResponse, checkComplete, checkLookup, checkOpen, checkPull, checkPush, checkSnapshot } from './validate.ts';

export { remoteOpFromOutbox, type LocalEntity, type SyncLocalAdapter } from './adapter.ts';
export { SYNC_META_CONTINUITY, SYNC_META_REMOTE_MODE, SYNC_META_REPAIR } from './store.ts';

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
  slice?: Partial<SliceBudget>;
  limits?: Partial<Record<LimitKind, number>>;
  measure?: SyncCollector<SyncMeasure>;
  now?: () => number;
  /** Random source in [0, 1) for the upward spread of retry delays. */
  random?: () => number;
  /** Observer called between reconciliation slices. */
  between?: (phase: string) => Promise<void>;
  maintenance?: boolean;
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
  /** Technical check only. `pages` means only the received pages were checked. */
  verification: 'none' | 'pages' | 'complete';
  /** Business state for the interface. */
  status?: SyncStatus;
};

type SavedMode = { generation: number; epoch: number; spaceEpoch: string; mode: ReconcileMode };

const running = new WeakMap<OpeningsSqlDatabase, Promise<unknown>>();

export const isSyncRunning = (db: OpeningsSqlDatabase) => running.has(db);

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
  private readonly now: () => number;
  private store!: SyncStore;
  private applier!: Applier;
  private limits!: SyncLimits;
  private content!: ContentContext;
  private receipts!: Receipts;
  private req!: SyncRequestScope;
  private generation = 0;
  private spaceEpoch = '';
  private floor = 0;
  private stateHash = '';
  private unsettledDependencies = false;
  private readonly report: SyncCycleReport = {
    mode: null, dependencies: 0, pulled: 0, pushed: 0, conflicts: 0, rejected: 0, seeded: 0, deferred: 0, waiting: 0, awaitingConfirmation: 0,
    consent: 'not_requested', verification: 'none',
  };

  constructor(options: SyncSessionOptions) {
    this.o = options;
    this.db = options.db;
    this.now = options.now ?? Date.now;
  }

  private get pageSize() { return this.o.pageSize ?? SYNC_LIMITS.pullRows; }
  private get version() { return this.o.adapter.payloadVersion ?? profileOf(this.o.adapter).game!.minPayload; }
  private get scope() { return { ...this.req, generation: this.generation }; }
  private remoteOp(row: SyncOutboxRow): RemoteOp { return remoteOpFromOutbox(row, this.version); }

  private async invalidOp(row: SyncOutboxRow): Promise<string | null> {
    const op = this.remoteOp(row);
    const code = validateRemoteOp(op, profileOf(this.o.adapter));
    if (code) return code;
    if ((await syncPayloadDigest(row.payload)) !== row.digest) return 'digest_mismatch';
    return validatePayload(op.entityKind, op.entityId, op.payloadVersion, op.payload, op.kind === 'delete');
  }

  private check(entity: Pick<RemoteEntity, 'entityKind' | 'payloadVersion'>) {
    const spec = entityKindSpec(entity.entityKind, profileOf(this.o.adapter));
    if (!spec || entity.payloadVersion > spec.maxPayload || entity.payloadVersion < spec.minPayload) throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
    if (this.o.adapter.payloadVersion !== undefined && entity.payloadVersion !== this.version) {
      throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
    }
  }

  private async validated<T>(method: string, work: () => Promise<T> | T): Promise<T> {
    const t0 = nowMs();
    try { return await work(); } finally { collect<SyncMeasure>(this.o.measure, () => ({ kind: 'validate', method, ms: nowMs() - t0 })); }
  }

  async run(): Promise<SyncCycleReport> {
    const userId = supabaseUserIdFromOwner(this.o.ownerId);
    if (!userId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    const scope = await assertSyncScope(this.db, this.o.ownerId);
    if (scope.appId !== 'preview' && scope.appId !== 'dev') throw new SyncTransportError('unsupported_app');
    if (!(await isLocalSyncArmed(this.db))) throw new SqlitePreviewError('sqlitepreview_remote_sync_disarmed');
    const installId = await readSyncMeta(this.db, SYNC_META_INSTALL_ID);
    if (!installId) throw new SqlitePreviewError('sqlitepreview_sync_install_missing');
    const epoch = Number((await readSyncMeta(this.db, SYNC_META_RESTORE_EPOCH)) ?? '0');
    this.store = new SyncStore(this.db, scope, installId, epoch, this.o.measure);
    this.req = { protocol: SYNC_PROTOCOL_VERSION, expectedUserId: userId, appId: scope.appId as RemoteAppId, installId };
    this.applier = new Applier(this.store, this.o.adapter, () => { this.report.conflicts += 1; });
    this.applier.budget = { ...DEFAULT_SLICE, ...this.o.slice };
    this.limits = await new SyncLimits(this.db, this.now, this.o.limits).load();

    const deadline = await readRetryDeadline(this.db);
    if (deadline && deadline.at > this.now()) {
      throw new SyncTransportError(deadline.code as SyncTransportError['code'], deadline.at - this.now());
    }
    try {
      await this.cycle();
    } catch (error) {
      if (error instanceof SyncTransportError) {
        await this.store.transaction(async (tx) => {
          await recordRetryDeadline(tx, error, this.now(), (this.o.random ?? Math.random)());
          await recordCycleOutcome(tx, { error: { code: error.code, reason: error.reason }, deferred: this.report.deferred, waiting: this.report.waiting, at: this.now(), synced: false });
        }).catch(() => undefined);
      } else if (this.store) {
        await this.store.transaction((tx) => recordCycleOutcome(tx, { error: { code: 'unavailable', reason: 'unavailable' }, deferred: this.report.deferred, waiting: this.report.waiting, at: this.now(), synced: false })).catch(() => undefined);
      }
      throw error;
    }
    if (this.o.maintenance !== false && (await syncMaintenanceDue(this.db, this.now()))) {
      await runSyncMaintenance(this.db, scope.ownerId, { now: this.now(), maxSlices: 20, between: yieldToLocal });
    }
    await this.store.transaction(async (tx) => {
      await clearRetryDeadline(tx);
      const outcome = { error: null, deferred: this.report.deferred, waiting: this.report.waiting, at: this.now() };
      await recordCycleOutcome(tx, { ...outcome, synced: false });
      if ((await readSyncStatus(tx, scope.ownerId)).state === 'synced') await recordCycleOutcome(tx, { ...outcome, synced: true });
    });
    this.report.status = await readSyncStatus(this.db, scope.ownerId);
    return this.report;
  }

  private async cycle() {
    const { store } = this;
    const owner = store.scope.ownerId;
    await recoverInFlightSyncOps(this.db, owner);
    this.report.consent = this.o.initialPublication
      ? await decidePublicationConsent(this.db, owner, this.o.initialPublication)
      : await readPublicationConsent(this.db, owner);
    const checkpoint = await store.checkpoint();
    const cursor = checkpoint && !Number(checkpoint.invalidated) && decodeCursor(checkpoint.pull_cursor) ? checkpoint.pull_cursor : null;
    const continuity = await this.continuity();
    const repair = (await readSyncMeta(this.db, SYNC_META_REPAIR)) === '1';
    const history = await this.hasHistory();
    // The continuity record lets the server notice a reset even when the checkpoint is invalidated.
    const presented = repair ? null : (cursor ?? continuity);
    const opened = await this.o.transport.open({ ...this.req, restoreEpoch: store.epoch, cursor: presented, settledSeq: await this.settledSeq() });
    const { head, floor } = await this.validated('open', () => checkOpen(opened));
    this.generation = opened.generation;
    this.spaceEpoch = opened.spaceEpoch;
    this.applier.spaceEpoch = opened.spaceEpoch;
    this.floor = floor.seq;
    this.stateHash = opened.stateHash;
    this.content = {
      store, transport: this.o.transport, scope: this.scope, limits: this.limits,
      local: async (db, kind, id) => (await this.o.adapter.read(db, kind, id))?.payload ?? null,
    };
    this.receipts = new Receipts(store, this.applier, this.content, {
      version: this.version, invalid: (r) => this.invalidOp(r), check: (e) => this.check(e), report: this.report,
      archiveAcks: this.o.maintenance !== false,
    });

    const known = continuity ? decodeCursor(continuity) : null;
    const saved = await this.savedMode();
    const resumed = saved !== null && saved.generation === this.generation && saved.epoch === store.epoch && saved.spaceEpoch === opened.spaceEpoch;
    const broken =
      (known !== null && (known.spaceEpoch !== head.spaceEpoch || head.seq < known.seq || (head.seq === known.seq && head.anchor !== known.anchor))) ||
      (known === null && history && !resumed);
    if (broken && opened.state === 'ready') {
      await store.markRepair();
      throw new InvalidSyncResponse('continuity_unnoticed');
    }

    if (opened.state === 'reconciling') {
      const done = await this.reconcile(broken ? 'discontinuity' : (opened.mode ?? 'expired'));
      if (!done) {
        if (this.receipts.blockedError) throw this.receipts.blockedError;
        return;
      }
    } else if (!cursor) {
      await store.markRepair();
      throw new SyncTransportError('reconcile_required');
    } else {
      if (await readSyncMeta(this.db, META.reconcile)) await clearProgress(store);
      await this.receipts.settleSent(null);
      if (this.o.adapter.canDefer && (await readSyncMeta(this.db, META.checkedDependencies)) !== cursor) {
        await checkDependencies(this.db, (e) => this.check(e));
        if (await dependencyCount(this.db)) await store.transaction((tx) => writeSyncMeta(tx, META.checkedDependencies, cursor));
      }
      this.unsettledDependencies = (await readSyncMeta(this.db, META.streaming)) !== null;
    }
    if (opened.state === 'reconciling' || opened.head !== cursor || this.unsettledDependencies || (await readSyncMeta(this.db, META.resume))) await this.pullAll();
    this.report.dependencies = await dependencyCount(this.db);
    await this.verifyState();
    await this.pushAll();
    if (this.receipts.blockedError) throw this.receipts.blockedError;
    this.report.consent = await readPublicationConsent(this.db, owner);
    if (consentWithheld(this.report.consent)) {
      const n = await this.db.getFirst<{ n: number }>(
        `SELECT COUNT(*) AS n FROM (SELECT DISTINCT entity_kind, entity_id FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight'))`,
        store.owner,
      );
      this.report.awaitingConfirmation = Number(n?.n ?? 0);
    } else if (this.report.consent === 'granted' && !this.report.deferred && !this.report.waiting) {
      this.report.consent = await advancePublicationConsent(this.db, owner, 'granted', 'completed');
    }
  }

  private async consent(db: OpeningsSqlDatabase = this.db): Promise<ConsentState> {
    this.report.consent = await readPublicationConsent(db, this.store.scope.ownerId);
    return this.report.consent;
  }

  private async continuity(): Promise<string | null> {
    const raw = await readSyncMeta(this.db, SYNC_META_CONTINUITY);
    return raw && decodeCursor(raw) ? raw : null;
  }

  private async hasHistory(): Promise<boolean> {
    return Boolean(await this.db.getFirst<{ n: number }>(
      `SELECT 1 AS n FROM sync_entity_state WHERE owner_id = ? AND app_id = ? AND (remote_revision > 0 OR base_revision > 0) LIMIT 1`, this.store.owner,
    ));
  }

  private async savedMode(): Promise<SavedMode | null> {
    const raw = await readSyncMeta(this.db, SYNC_META_REMOTE_MODE);
    if (!raw) return null;
    try { return JSON.parse(raw) as SavedMode; } catch { return null; }
  }

  /** Compares the local view of live remote entities with the server checksum. */
  private async verifyState() {
    const owner = this.store.owner;
    const busy =
      (await this.db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight', 'conflict', 'blocked') LIMIT 1`, owner)) ||
      (await this.db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE owner_id = ? AND app_id = ? LIMIT 1`, owner));
    this.report.verification = 'pages';
    if (busy) return;
    // The local view only changes through sync writes, which move the cursor.
    const cursor = (await this.store.checkpoint())?.pull_cursor ?? '';
    const stamp = `${cursor}|${this.stateHash}|${this.report.dependencies}`;
    if ((await readSyncMeta(this.db, META.verified)) === stamp) { this.report.verification = 'complete'; return; }
    const deps = new Map<string, { revision: number; digest: string; deleted: boolean }>();
    for await (const keys of dependencyKeys(this.db)) {
      for (const k of keys) {
        const e = (await readDependency(this.db, k))!;
        deps.set(k, { revision: e.revision, digest: e.digest, deleted: e.deleted });
      }
    }
    let total = 0n;
    let kind = '';
    let id = '';
    for (;;) {
      const rows = await this.db.getAll<{ entity_kind: string; entity_id: string; base_revision: number; digest: string | null; deleted: number }>(
        `SELECT entity_kind, entity_id, base_revision, digest, deleted FROM sync_entity_state
         WHERE owner_id = ? AND app_id = ? AND (entity_kind, entity_id) > (?, ?) ORDER BY entity_kind, entity_id LIMIT 1000`,
        [...owner, kind, id],
      );
      for (const row of rows) {
        if (Number(row.deleted) || Number(row.base_revision) <= 0) continue;
        if (deps.size && deps.has(keyOf(row.entity_kind, row.entity_id))) continue;
        if (!row.digest) return;
        total = addStateTerm(total, entityStateTerm(row.entity_kind, row.entity_id, Number(row.base_revision), row.digest));
      }
      if (rows.length < 1000) break;
      kind = rows[rows.length - 1]!.entity_kind;
      id = rows[rows.length - 1]!.entity_id;
    }
    for (const [k, e] of deps) {
      const cut = k.indexOf('\n');
      if (!e.deleted) total = addStateTerm(total, entityStateTerm(k.slice(0, cut), k.slice(cut + 1), e.revision, e.digest));
    }
    if (formatStateHash(total) !== this.stateHash) {
      await this.store.markRepair();
      throw new InvalidSyncResponse('state_hash');
    }
    await this.store.transaction((tx) => writeSyncMeta(tx, META.verified, stamp));
    this.report.verification = 'complete';
  }

  private async settledSeq(): Promise<number> {
    const row = await this.db.getFirst<{ n: number | null }>(
      `SELECT MIN(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight')`, this.store.owner,
    );
    const pending = await this.db.getFirst<{ n: number | null }>(
      `SELECT MIN(o.seq) AS n FROM sync_meta m JOIN sync_outbox o ON o.op_id = substr(m.key, ?) WHERE m.key >= ? AND m.key < ?`,
      [META.pendingConflict.length + 1, META.pendingConflict, META.pendingConflict.slice(0, -1) + ';'],
    );
    const candidates = [row?.n, pending?.n].filter((n) => n != null).map(Number);
    return candidates.length ? Math.min(...candidates) - 1 : (await syncSequenceFloor(this.db)) - 1;
  }

  /** Digests of remote conflict versions, so that pages do not send them again. */
  private async knownDigests(): Promise<string[]> {
    const rows = await this.db.getAll<{ digest: string }>(
      `SELECT DISTINCT digest FROM sync_conflicts WHERE owner_id = ? AND app_id = ? AND origin = 'remote' AND op_kind != 'delete'
       ORDER BY created_at DESC LIMIT ?`, [...this.store.owner, SYNC_LIMITS.knownDigests],
    );
    return rows.map((r) => r.digest);
  }

  private async page<Q extends PageBudget & { limit: number }, R>(build: (limit: number, budget: PageBudget) => Q, send: (q: Q) => Promise<R>, check: (r: R, q: Q) => Promise<unknown>): Promise<R> {
    const all = await this.knownDigests();
    const { limits } = this;
    let sent!: Q;
    let size = 0;
    let rows = 0;
    return adaptiveRead(limits, ['page', 'pageRows', 'known', 'pageRequest'], async () => {
      const maxBytes = limits.get('page');
      const limit = Math.min(this.pageSize, limits.get('pageRows'));
      const budget: PageBudget = maxBytes < SYNC_LIMITS.responseBytes ? { maxBytes } : {};
      let count = Math.min(all.length, limits.get('known'));
      if (count) {
        const base = requestSize(build(limit, { ...budget, known: [] }));
        count = Math.max(0, Math.min(count, Math.floor((limits.get('pageRequest') - base) / 67)));
      }
      sent = build(limit, count ? { ...budget, known: all.slice(0, count) } : budget);
      size = requestSize(sent);
      rows = limit;
      const r = await send(sent);
      const entities = (r as { entities?: unknown } | null)?.entities;
      if (Array.isArray(entities) && entities.length) rows = Math.min(limit, entities.length);
      await this.validated('page', () => check(r, sent));
      return r;
    }, async (error) => {
      if (error instanceof InvalidSyncResponse && error.detail === 'page_bytes') return limits.shrink('pageRows', rows);
      let reduced = false;
      const known = sent.known?.length ?? 0;
      if (!responseTooLarge(error) && known) {
        reduced = (await limits.shrink('known', known, 4)) || reduced;
        reduced = (await limits.shrink('pageRequest', size)) || reduced;
      }
      if (await limits.shrink('page', sent.maxBytes ?? SYNC_LIMITS.responseBytes)) reduced = true;
      // HTTP 413 stays ambiguous, but a page already at the 64 KiB floor can still
      // exceed a tighter path limit. Reducing rows is then the remaining progress.
      else if ((responseTooLarge(error) || tooLarge(error)) && (await limits.shrink('pageRows', sent.limit))) reduced = true;
      return reduced;
    });
  }

  /** Completes deferred and held entities. Null when a deferred version changed meanwhile. */
  private async materialize(entities: WireEntity[]): Promise<RemoteEntity[] | null> {
    const out: RemoteEntity[] = [];
    const deferred = new Map<number, ReturnType<typeof refOf>>();
    for (const [i, e] of entities.entries()) {
      if (!e.content) { out[i] = e; continue; }
      const ref = refOf(e);
      if (e.content === 'held') {
        const payload = await heldContent(this.content, ref);
        if (payload === null) return null;
        out[i] = entityFrom(ref, payload);
      } else deferred.set(i, ref);
    }
    let missing = false;
    const index = new Map([...deferred].map(([i, r]) => [r, i]));
    if (deferred.size) {
      await fetchVersions(this.content, [...deferred.values()], async (ref, entity) => {
        if (!entity) missing = true;
        else out[index.get(ref)!] = entity;
      });
    }
    return missing ? null : out;
  }

  /**
   * Resolves and applies a page in groups of bounded content. `after` runs with
   * the last group only, so an interruption replays the page from its start.
   */
  private async applyWire(entities: WireEntity[], mode: ReconcileMode | null, after: (tx: OpeningsSqlDatabase) => Promise<void>, each: (tx: OpeningsSqlDatabase, part: RemoteEntity[]) => Promise<void>): Promise<boolean> {
    for (const e of entities) this.check(e);
    if (!entities.length) {
      await this.applier.applySliced([], mode, after, each);
      return true;
    }
    let at = 0;
    for (;;) {
      const start = at;
      let bytes = 0;
      while (at < entities.length) {
        const e = entities[at]!;
        const size = wireGroupBytes(e);
        if (at > start && bytes + size > SYNC_LIMITS.responseBytes) break;
        bytes += size;
        at++;
      }
      const group = await this.materialize(entities.slice(start, at));
      if (!group) return false;
      let from = 0;
      while (from < group.length) {
        let used = 0;
        let to = from;
        while (to < group.length) {
          const size = contentMemoryBytes(group[to]!.payload) + entityWireBytes(group[to]!);
          if (to > from && used + size > SYNC_LIMITS.responseBytes) break;
          used += size;
          to++;
        }
        const last = at >= entities.length && to >= group.length;
        await this.applier.applySliced(group.slice(from, to), mode, last ? after : async () => undefined, each);
        from = to;
      }
      if (at >= entities.length) return true;
    }
  }

  private async pullAll(progress?: ReconcileProgress): Promise<string> {
    const { store } = this;
    let cursor = progress ? progress.cursor! : (await store.checkpoint())!.pull_cursor;
    let retries = 0;
    if (!progress && !(await readSyncMeta(this.db, META.resume))) await store.transaction((tx) => writeSyncMeta(tx, META.resume, '1'));
    for (;;) {
      const from = decodeCursor(cursor)!;
      const page = await this.page(
        (limit, b) => ({ ...this.scope, cursor, limit, ...b }),
        (q) => this.o.transport.pull(q),
        (r, q) => checkPull(r, from, q.limit, q),
      );
      this.floor = Math.max(this.floor, decodeCursor(page.floor)!.seq);
      const mode = progress?.mode ?? null;
      const applied = await this.applyWire(page.entities, mode, async (tx) => {
        if (!progress) {
          await store.writeCursor(tx, page.cursor);
        }
        else {
          progress.cursor = page.cursor;
          progress.floor = this.floor;
          if (this.applier.regressed) { progress.mode = 'discontinuity'; await this.saveMode(tx, 'discontinuity'); }
          if (!page.hasMore) progress.phase = 'settle';
          await writeProgress(tx, progress);
        }
      }, async (tx, part) => {
        if (progress) for (const e of part) await markSeen(tx, e.entityKind, e.entityId);
        else if (this.applier.touched.size) await writeSyncMeta(tx, META.streaming, '1');
      });
      if (!applied) {
        if (++retries > 5) throw new SyncTransportError('unavailable');
        continue;
      }
      retries = 0;
      this.report.pulled += page.entities.length;
      this.stateHash = page.stateHash;
      cursor = page.cursor;
      if (!page.hasMore) {
        if (!progress) {
          await this.settleDependencies(null);
          await store.transaction(async (tx) => {
            await tx.run('DELETE FROM sync_meta WHERE key = ?', [META.resume]);
            if (await readSyncMeta(tx, META.streaming)) {
              await tx.run('DELETE FROM sync_meta WHERE key = ?', [META.streaming]);
              await writeSyncMeta(tx, META.checkedDependencies, cursor);
            }
          });
        }
        return cursor;
      }
    }
  }

  private async settleDependencies(mode: ReconcileMode | null) {
    if (!this.o.adapter.blocked) return;
    if (!mode && !this.unsettledDependencies) {
      if (await dependencyCount(this.db)) {
        const ops = await this.db.getAll<{ entity_kind: string; entity_id: string }>(
          `SELECT DISTINCT entity_kind, entity_id FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'conflict', 'blocked')`, this.store.owner);
        for (const op of ops) {
          const k = keyOf(op.entity_kind, op.entity_id);
          const cut = op.entity_kind === 'annotation' ? op.entity_id.lastIndexOf(':') : -1;
          for (const w of cut > 0 ? [k, keyOf('game', op.entity_id.slice(0, cut))] : [k]) {
            for (const d of await waitingOn(this.db, w)) this.applier.touched.add(d);
          }
          if (await readSyncMeta(this.db, META.dependency + k)) this.applier.touched.add(k);
        }
      }
      const keys = [...this.applier.touched];
      this.applier.touched.clear();
      for (let i = 0; i < keys.length; i += 100) await this.applier.settleDependencies(keys.slice(i, i + 100), null);
      return;
    }
    this.unsettledDependencies = false;
    this.applier.touched.clear();
    if (!(await dependencyCount(this.db))) return;
    for (let released = 1; released; ) {
      released = 0;
      for await (const keys of dependencyKeys(this.db)) released += await this.applier.releaseDependencies(keys, mode);
    }
    for await (const keys of dependencyKeys(this.db)) await this.applier.settleDependencies(keys, mode);
  }

  private saveMode(tx: OpeningsSqlDatabase, mode: ReconcileMode) {
    const saved: SavedMode = { generation: this.generation, epoch: this.store.epoch, spaceEpoch: this.spaceEpoch, mode };
    return writeSyncMeta(tx, SYNC_META_REMOTE_MODE, JSON.stringify(saved));
  }

  private async reconcile(serverMode: ReconcileMode): Promise<boolean> {
    const { store } = this;
    const owner = store.scope.ownerId;
    const saved = await this.savedMode();
    let mode = serverMode;
    if (saved && saved.generation === this.generation && saved.epoch === store.epoch && saved.spaceEpoch === this.spaceEpoch) {
      mode = serverMode === 'discontinuity' ? serverMode : saved.mode;
    } else if (mode === 'initial' && ((await this.hasHistory()) || (await store.checkpoint()) || (await this.continuity()))) {
      mode = 'expired';
    }
    let p = await readProgress(store, this.spaceEpoch, this.generation);
    if (p && p.mode !== mode) p = null;
    this.report.mode = mode;
    const local = new LocalReconciler(store, this.applier, {
      version: this.version, budget: { ...DEFAULT_SLICE, ...this.o.slice }, report: this.report, between: this.o.between,
    });

    if (!p) {
      await clearProgress(store);
      await store.transaction(async (tx) => {
        await this.saveMode(tx, mode);
        await tx.run('DELETE FROM sync_meta WHERE key IN (?, ?)', [SYNC_META_REPAIR, META.verified]);
        await clearDependencies(tx);
        await tx.run(
          `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at) VALUES (?, ?, '0', 0, 1, ?)
           ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', invalidated = 1, updated_at = excluded.updated_at`,
          [...store.owner, Date.now()],
        );
      });
      await this.receipts.settleSent(mode);
      if (this.receipts.blockedError) throw this.receipts.blockedError;
      if (mode === 'discontinuity') await local.holdAll();
      p = {
        ownerId: owner, appId: store.scope.appId, installId: store.installId, epoch: store.epoch, spaceEpoch: this.spaceEpoch,
        generation: this.generation, mode, phase: 'snapshot', page: null, resume: null, position: null, total: 0, cursor: null,
        floor: this.floor, scanSeq: 0, after: null, synced: 0, mass: null, orphanSeq: 0,
      };
    }
    const progress = p;
    this.floor = Math.max(this.floor, progress.floor);
    // While waiting for consent, remote changes made meanwhile are read before the scan starts.
    if (progress.phase === 'scan' && progress.scanSeq === 0) progress.phase = 'catchup';

    try {
      let retries = 0;
      while (progress.phase === 'snapshot') {
        const response = await this.page(
          (limit, b) => ({ ...this.scope, page: progress.page, limit, ...b }),
          (q) => this.o.transport.snapshot(q),
          (r, q) => checkSnapshot(r, this.spaceEpoch, this.generation, q.limit, progress.position, progress.resume, q),
        );
        const position = await checkSnapshotPosition(response, progress);
        const next = { ...progress };
        const applied = await this.applyWire(response.entities, progress.mode, async (tx) => {
          if (this.applier.regressed) { next.mode = 'discontinuity'; await this.saveMode(tx, 'discontinuity'); }
          if (progress.page === null) next.total = response.total!;
          next.resume = response.resumeCursor;
          next.position = position;
          next.page = response.nextPage;
          if (response.nextPage === null) {
            if ((await seenCount(tx)) < next.total) throw new InvalidSyncResponse('snapshot_incomplete');
            next.phase = 'catchup';
            next.cursor = response.resumeCursor;
          }
          await writeProgress(tx, next);
        }, async (tx, part) => {
          for (const e of part) await markSeen(tx, e.entityKind, e.entityId);
          if (this.applier.regressed) await this.saveMode(tx, 'discontinuity');
        });
        if (!applied) {
          if (++retries > 5) throw new SyncTransportError('unavailable');
          continue;
        }
        retries = 0;
        Object.assign(progress, next);
        this.report.pulled += response.entities.length;
      }
      if (progress.phase === 'catchup') await this.pullAll(progress);
    } catch (error) {
      if (error instanceof SyncTransportError && (error.code === 'cursor_expired' || error.code === 'invalid_cursor' || error.code === 'invalid_response')) {
        await clearProgress(store);
      }
      throw error;
    }

    if (progress.phase === 'settle') {
      await this.settleDependencies(progress.mode);
      if (this.applier.regressed) progress.mode = 'discontinuity';
      progress.phase = 'scan';
      if (progress.mode !== 'discontinuity') await noteAbsent(store, this.spaceEpoch, wasSeen);
      await store.transaction(async (tx) => { await this.saveMode(tx, progress.mode); await writeProgress(tx, progress); });
    }
    mode = progress.mode;
    this.report.mode = mode;
    this.report.dependencies = await dependencyCount(this.db);

    let consent = await this.consent();
    if ((mode === 'initial' && consent === 'not_requested') || consentWithheld(consent)) {
      const pending = await local.unpublished();
      if (consent === 'not_requested') {
        consent = await advancePublicationConsent(this.db, owner, 'not_requested', pending > 0 ? 'pending' : 'completed');
        this.report.consent = consent;
      }
      if (consentWithheld(consent)) {
        this.report.awaitingConfirmation = pending;
        this.report.verification = 'pages';
        return false;
      }
    }
    if (mode === 'discontinuity') await local.holdAll();
    const cursor = progress.cursor!;
    let settled = await local.run(progress);
    if (settled) {
      // Short final barrier: late operations, cursor and mode are committed together.
      settled = await store.transaction(async (tx) => {
        if (consentWithheld(await this.consent(tx))) return false;
        while (!(await local.orphans(tx, progress, mode === 'restore' ? 'restored' : 'local', 500))) { /* drain */ }
        await store.writeCursor(tx, cursor);
        await this.saveMode(tx, mode);
        await writeProgress(tx, progress);
        return true;
      });
    }
    if (!settled) {
      this.report.awaitingConfirmation = await local.unpublished();
      this.report.verification = 'pages';
      return false;
    }
    this.o.adapter.committed?.();
    await this.o.between?.('finalize');
    checkComplete(
      await this.o.transport.completeReconcile({ ...this.scope, cursor, settledSeq: await this.settledSeq() }),
      this.generation,
    );
    await store.transaction((tx) => tx.run('DELETE FROM sync_meta WHERE key = ?', [SYNC_META_REMOTE_MODE]));
    await clearProgress(store);
    return true;
  }

  private async nextBatch(index: OutboxIndex, skip: Set<string>, limit: number): Promise<SyncOutboxRow[]> {
    const { store } = this;
    await index.refresh();
    return store.transaction(async (tx) => {
      // Checked in the transaction that takes the batch, so a recorded deferral stops every later batch.
      if (consentWithheld(await this.consent(tx))) return [];
      const batch: SyncOutboxRow[] = [];
      let bytes = 0;
      let wire = 0;
      const waiting = { n: 0 };
      for await (const head of index.ready(tx, skip, waiting)) {
        if (batch.length >= limit) break;
        const row = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [head.op_id]);
        if (!row || (row.status !== 'pending' && row.status !== 'retry')) continue;
        if (row.status === 'pending' && Number(row.attempt_count) === 0) {
          const state = await store.state(tx, row.entity_kind, row.entity_id);
          const base = Number(state?.base_revision ?? 0);
          if (base > Number(row.base_revision)) {
            await tx.run(`UPDATE sync_outbox SET base_revision = ? WHERE op_id = ? AND status = 'pending' AND attempt_count = 0`, [base, row.op_id]);
            row.base_revision = base;
          }
        }
        if (row.digest !== head.digest) {
          const code = await this.invalidOp(row);
          if (code) { await this.receipts.isolate(tx, row, code); continue; }
          // Its parent may have changed; the next refresh re-indexes it.
          continue;
        }
        const op = this.remoteOp(row);
        const size = remoteOpBytes(op);
        const sent = remoteOpWireBytes(op);
        if (batch.length && (bytes + size > SYNC_LIMITS.pushBytes || wire + sent > SYNC_LIMITS.requestBytes)) break;
        batch.push(row);
        bytes += size;
        wire += sent;
      }
      this.report.waiting = waiting.n;
      for (const row of batch) await markSyncOpInFlight(tx, row.op_id, store.scope);
      return batch;
    });
  }

  private async pushAll() {
    const { store } = this;
    // A conflict still waiting for its content is never published again.
    if (await metaCount(this.db, META.pendingConflict)) await this.receipts.resolveConflicts();
    const index = new OutboxIndex(store, { version: this.version, invalid: (r) => this.invalidOp(r), isolate: (tx, r, c) => this.receipts.isolate(tx, r, c) });
    const deferred = new Set<string>();
    let freed = false;
    let empty = 0;
    for (;;) {
      const blocked = this.receipts.blocked;
      const skip = blocked.size ? new Set([...deferred, ...blocked]) : deferred;
      const rows = await this.nextBatch(index, skip, this.limits.get('push'));
      if (!rows.length) {
        if (!consentWithheld(this.report.consent) && index.size > skip.size + this.report.waiting && empty++ < 3) {
          await index.resync();
          continue;
        }
        if (deferred.size && freed) {
          deferred.clear();
          freed = false;
          continue;
        }
        this.report.deferred = deferred.size;
        return;
      }
      empty = 0;
      const ops = rows.map((row) => this.remoteOp(row));
      let results: OpResult[];
      let head: SyncCursor;
      try {
        const response = await this.o.transport.push({
          ...this.scope, settledSeq: await this.settledSeq(), ops,
          ...(this.o.confirmMassDelete ? { confirmMassDelete: true } : {}),
        });
        head = await this.validated('push', () => checkPush(response, ops, this.spaceEpoch));
        for (const r of response.results) if (r.outcome === 'conflict' && r.remote) this.check(r.remote);
        results = response.results;
      } catch (error) {
        const code = error instanceof SyncTransportError ? error.code : 'unavailable';
        await this.db.withTransaction(async (tx) => {
          for (const row of rows) {
            const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
            if (now?.status === 'in_flight') await markSyncOpRetry(tx, row.op_id, code, store.scope);
          }
        });
        if (!tooLarge(error)) throw error;
        if (rows.length > 1 && (await this.limits.shrink('push', rows.length))) continue;
        await this.refusedAlone(rows[0]!, ops[0]!);
        await index.settle([keyOf(rows[0]!.entity_kind, rows[0]!.entity_id)]);
        continue;
      }
      await this.limits.succeeded('push');
      await store.transaction(async (tx) => {
        for (let i = 0; i < rows.length; i++) {
          const result = results[i]!;
          await this.receipts.settleIn(tx, rows[i]!, result);
          if (result.outcome === 'deferred') deferred.add(keyOf(rows[i]!.entity_kind, rows[i]!.entity_id));
          if (result.outcome === 'applied' && (rows[i]!.op_kind === 'delete' || ops[i]!.baseRevision > 0)) freed = true;
        }
        await this.skipOwnChanges(tx, results, head);
      });
      await this.receipts.resolveConflicts();
      await index.settle(rows.map((r) => keyOf(r.entity_kind, r.entity_id)));
    }
  }

  /**
   * A single operation was refused for its size. Its receipt is checked first:
   * it is set aside only when the server confirms it never applied it.
   */
  private async refusedAlone(row: SyncOutboxRow, op: RemoteOp) {
    const ref = opRef(op);
    const response = await this.o.transport.lookup({ ...this.scope, ops: [ref] });
    await checkLookup(response, [ref]);
    const result = response.results[0];
    await this.store.transaction(async (tx) => {
      const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
      if (now?.status !== 'retry') return;
      if (result) {
        await markSyncOpInFlight(tx, row.op_id, this.store.scope);
        await this.receipts.settleIn(tx, row, result);
      } else await this.receipts.isolate(tx, row, 'payload_too_large');
    });
    await this.receipts.resolveConflicts();
  }

  /** When the only new changes are ours, the cursor moves past them without downloading them again. */
  private async skipOwnChanges(tx: OpeningsSqlDatabase, results: OpResult[], head: SyncCursor) {
    const applied = results.flatMap((r) => (r.outcome === 'applied' && !r.replayed ? [r.changeSeq] : []));
    if (!applied.length || applied[applied.length - 1] !== head.seq) return;
    const row = await this.store.checkpoint(tx);
    const cursor = row && !Number(row.invalidated) ? decodeCursor(row.pull_cursor) : null;
    if (!cursor || applied.some((seq, i) => seq !== cursor.seq + i + 1)) return;
    await this.store.writeCursor(tx, encodeCursor(head.spaceEpoch, head.seq, head.anchor));
  }
}

async function checkSnapshotPosition(r: { entities: WireEntity[] }, p: ReconcileProgress) {
  const last = r.entities[r.entities.length - 1];
  if (!last) return p.position;
  const rank = entityKindSpec(last.entityKind)?.rank;
  return rank === undefined ? p.position : { rank, id: last.entityId };
}

export type IsolatedSyncOp = { opId: string; entityKind: string; entityId: string; code: string; bytes: number };

/** Diagnostic list of operations set aside because they cannot be published. */
export async function listIsolatedSyncOps(db: OpeningsSqlDatabase, ownerId: string): Promise<IsolatedSyncOp[]> {
  const scope = await assertSyncScope(db, ownerId);
  const rows = await db.getAll<SyncOutboxRow>(
    `SELECT op_id, entity_kind, entity_id, last_error FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'blocked' AND last_error LIKE 'isolated:%' ORDER BY seq`,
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
  db: OpeningsSqlDatabase, ownerId: string, entityKind: SyncEntityKind, entityId: string, payload: string, payloadVersion = 2,
  kinds?: SyncLocalAdapter['kinds'],
): Promise<string> {
  return db.withTransaction(async (tx) => {
    const scope = await assertSyncScope(tx, ownerId);
    const key = [scope.ownerId, scope.appId, entityKind, entityId];
    const rows = await tx.getAll<SyncOutboxRow>(`SELECT * FROM sync_outbox WHERE ${ENTITY_WHERE} AND status != 'acked' ORDER BY seq`, key);
    const isolated = rows.find((row) => row.status === 'blocked' && row.last_error?.startsWith('isolated:'));
    if (!isolated) throw new SqlitePreviewError('sqlitepreview_remote_sync_not_isolated');
    const remote = await tx.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${ENTITY_WHERE} AND origin != 'local' LIMIT 1`, key);
    if (remote) throw new SqlitePreviewError('sqlitepreview_remote_sync_conflict_open');
    const digest = await syncPayloadDigest(payload);
    const deleting = rows[rows.length - 1].op_kind === 'delete';
    const probe: RemoteOp = { ...remoteOpFromOutbox(isolated, payloadVersion), opId: 'probe', kind: deleting ? 'delete' : 'upsert', payload, digest };
    const invalid = validateRemoteOp(probe, kinds) ?? validatePayload(entityKind, entityId, payloadVersion, payload, deleting);
    if (invalid) throw new SqlitePreviewError(`sqlitepreview_remote_sync_${invalid}`);
    await tx.run(`DELETE FROM sync_outbox WHERE ${ENTITY_WHERE} AND status != 'acked'`, key);
    await tx.run(`DELETE FROM sync_conflicts WHERE ${ENTITY_WHERE}`, key);
    const opId = await recordSyncMutation(tx, { ownerId, entityKind, entityId, opKind: deleting ? 'delete' : 'update', localRevision: 1, payload });
    if (!opId) throw new SqlitePreviewError('sqlitepreview_remote_sync_disarmed');
    return opId;
  });
}
