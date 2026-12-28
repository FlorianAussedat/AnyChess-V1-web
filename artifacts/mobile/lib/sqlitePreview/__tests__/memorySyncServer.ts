/**
 * In-memory reference server for the 05C protocol. Test-only.
 * It mirrors the final SQL chain in docs/0.1.0 (05C, 05D.1, 05D.2A and 05D.2A bis).
 * The default profile admits only version 2 payloads.
 */
import { syncPayloadDigest } from '../sync/outbox.ts';
import { payloadTarget } from '../sync/libraryEntities.ts';
import { encodeBase64 } from '../sync/remote/validate.ts';
import { LIBRARY_PAYLOAD_VERSION, type AnnotationPayload, type GamePayload } from '../sync/payload.ts';
import {
  DAY_MS,
  base64Length,
  chunkWireBytes,
  contentCapacity,
  entityWireBytes,
  responseBudget,
  validateOpRef,
  versionRef,
  REMOTE_ENTITY_KINDS,
  type ContentChunk,
  type ContentRequest,
  type ContentResponse,
  type EntityKinds,
  type OpRef,
  type PageBudget,
  type WireEntity,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SyncTransportError,
  addStateTerm,
  compareIds,
  decodeCursor,
  entityParent,
  entityStateTerm,
  pageHash,
  formatStateHash,
  genesisAnchor,
  isCounter,
  nextAnchor,
  encodeCursor,
  entityKindSpec,
  isMassDelete,
  remoteAckProof,
  remoteOpBytes,
  remoteOpFingerprint,
  utf8Length,
  validRemoteId,
  validateRemoteOp,
  validatePayload,
  type CompleteReconcileRequest,
  type CompleteReconcileResponse,
  type ConflictReason,
  type InstallationState,
  type LookupRequest,
  type LookupResponse,
  type OpenRequest,
  type OpenResponse,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type ReconcileMode,
  type RemoteAppId,
  type RemoteEntity,
  type RemoteOp,
  type OpResult,
  type SnapshotRequest,
  type SnapshotResponse,
  type SyncRequestScope,
  type SyncTransport,
} from '../sync/remote/contract.ts';

type StoredEntity = RemoteEntity & { updatedAt: number };
type Receipt = {
  fingerprint: string;
  outcome: 'applied' | 'converged' | 'conflict';
  reason: ConflictReason | null;
  revision: number;
  changeSeq: number;
  installId: string;
  seq: number;
  createdAt: number;
};
type Installation = {
  generation: number;
  state: InstallationState;
  mode: ReconcileMode | null;
  restoreEpoch: number;
  lastSeen: number;
  cursor: number;
  settledSeq: number;
  receiptFloor: number;
  snapshotCursor: number | null;
  snapshotDone: boolean;
  deleteWindow: number;
  deletes: number;
  issued: number;
};
type Space = {
  epoch: string;
  head: number;
  floor: number;
  live: number;
  bytes: number;
  chain: string;
  floorAnchor: string | null;
  stateHash: bigint;
  anchors: Map<number, { anchor: string; at: number }>;
  entities: Map<string, StoredEntity>;
  receipts: Map<string, Receipt>;
  installations: Map<string, Installation>;
  /** Versions pinned by conflict receipts. */
  versions: Map<string, StoredEntity>;
};

/** Rollback copy. Entities, receipts and anchors are replaced, never mutated. */
function snapshotSpace(space: Space): Space {
  return {
    ...space,
    anchors: new Map(space.anchors),
    entities: new Map(space.entities),
    receipts: new Map(space.receipts),
    versions: new Map(space.versions),
    installations: new Map([...space.installations].map(([k, v]) => [k, { ...v }])),
  };
}

export type Fault = { method: keyof SyncTransport; when: 'before' | 'after'; error?: SyncTransportError };

const key = (kind: string, id: string) => `${kind}\n${id}`;
const versionKey = (kind: string, id: string, revision: number) => `${kind}\n${id}\n${revision}`;
const RETENTION = SYNC_LIMITS.retentionDays * DAY_MS;

function publicEntity(entity: StoredEntity): RemoteEntity {
  const { updatedAt: _ignored, ...rest } = entity;
  return { ...rest };
}

export class MemorySyncServer {
  now = Date.UTC(2026, 11, 27);
  quotaBytes: number = SYNC_LIMITS.spaceBytes;
  readonly calls: Array<keyof SyncTransport> = [];
  private spaces = new Map<string, Space>();
  private faults: Fault[] = [];
  private epochs = 0;
  private static instances = 0;
  private readonly epochPrefix = `00000000-0000-4000-${(0x8000 + MemorySyncServer.instances++).toString(16)}-`;
  private lock: Promise<unknown> = Promise.resolve();

  readonly kinds: EntityKinds;
  disabled = false;

  constructor(kinds: EntityKinds = REMOTE_ENTITY_KINDS) {
    this.kinds = kinds;
  }

  fault(fault: Fault) {
    this.faults.push(fault);
  }

  advanceDays(days: number) {
    this.now += days * DAY_MS;
  }

  space(userId: string, appId: RemoteAppId): Space | undefined {
    return this.spaces.get(`${userId}/${appId}`);
  }

  entities(userId: string, appId: RemoteAppId): RemoteEntity[] {
    return [...(this.space(userId, appId)?.entities.values() ?? [])].map(publicEntity);
  }

  entity(userId: string, appId: RemoteAppId, kind: string, id: string): RemoteEntity | null {
    const found = this.space(userId, appId)?.entities.get(key(kind, id));
    return found ? publicEntity(found) : null;
  }

  /** A transport bound to one authenticated user, like a Supabase session. */
  transport(userId: string | null): SyncTransport {
    const call = <Q extends SyncRequestScope, R>(method: keyof SyncTransport, run: (user: string, q: Q) => Promise<R> | R) =>
      (request: Q): Promise<R> => {
        const result = this.lock.then(async () => {
          this.calls.push(method);
          const index = this.faults.findIndex((f) => f.method === method);
          const fault = index >= 0 ? this.faults.splice(index, 1)[0] : null;
          if (fault?.when === 'before') throw fault.error ?? new SyncTransportError('unavailable');
          if (this.disabled) throw new SyncTransportError('service_disabled');
          if (!userId) throw new SyncTransportError('unauthenticated');
          const copy = structuredClone(request);
          if (copy.protocol !== SYNC_PROTOCOL_VERSION) throw new SyncTransportError('unsupported_protocol');
          if (copy.expectedUserId !== userId) throw new SyncTransportError('owner_mismatch');
          if (copy.appId !== 'preview' && copy.appId !== 'dev') throw new SyncTransportError('unsupported_app');
          if (!validRemoteId(copy.installId)) throw new SyncTransportError('invalid_request');
          const id = `${userId}/${copy.appId}`;
          const before = this.spaces.get(id);
          const backup = before ? snapshotSpace(before) : undefined;
          let response: R;
          try {
            response = await run(userId, copy);
          } catch (error) {
            if (backup) this.spaces.set(id, backup);
            else this.spaces.delete(id);
            throw error;
          }
          if (fault?.when === 'after') throw fault.error ?? new SyncTransportError('unavailable');
          return structuredClone(response);
        });
        this.lock = result.catch(() => undefined);
        return result;
      };
    return {
      open: call('open', (u, q: OpenRequest) => this.open(u, q)),
      push: call('push', (u, q: PushRequest) => this.push(u, q)),
      lookup: call('lookup', (u, q: LookupRequest) => this.lookup(u, q)),
      pull: call('pull', (u, q: PullRequest) => this.pull(u, q)),
      snapshot: call('snapshot', (u, q: SnapshotRequest) => this.snapshot(u, q)),
      completeReconcile: call('completeReconcile', (u, q: CompleteReconcileRequest) => this.complete(u, q)),
      content: call('content', (u, q: ContentRequest) => this.content(u, q)),
    };
  }

  /** Copies the whole server state, as a database backup would. */
  backup(): Map<string, Space> {
    return structuredClone(this.spaces);
  }

  restore(copy: Map<string, Space>) {
    this.spaces = structuredClone(copy);
  }

  /** Same rules as anychess_sync.compact(). */
  compact() {
    const cutoff = this.now - RETENTION;
    for (const space of this.spaces.values()) {
      const active = [...space.installations.values()].filter((i) => i.lastSeen >= cutoff);
      const lowest = Math.min(space.head, ...active.map((i) => i.cursor));
      for (const [k, entity] of space.entities) {
        if (entity.deleted && entity.updatedAt < cutoff && entity.changeSeq <= lowest) {
          if (entity.changeSeq > space.floor) {
            space.floor = entity.changeSeq;
            space.floorAnchor = entity.anchor;
          }
          space.entities.delete(k);
        }
      }
      for (const [opId, receipt] of space.receipts) {
        if (receipt.createdAt >= cutoff) continue;
        const install = space.installations.get(receipt.installId);
        if (install && install.lastSeen >= cutoff && receipt.seq > install.settledSeq) continue;
        // An unsettled conflict stays recoverable however long its installation is away.
        if (receipt.outcome === 'conflict' && (!install || receipt.seq > install.settledSeq)) continue;
        if (install) install.receiptFloor = Math.max(install.receiptFloor, receipt.seq);
        space.receipts.delete(opId);
      }
      const pinned = new Set([...space.receipts.values()].filter((r) => r.outcome === 'conflict').map((r) => r.changeSeq));
      for (const [k, v] of space.versions) if (!pinned.has(v.changeSeq)) space.versions.delete(k);
      const held = new Set(active.flatMap((i) => [i.cursor, i.issued, i.snapshotCursor ?? -1]));
      for (const [seq, a] of space.anchors) {
        if (seq < space.floor || (a.at < cutoff && !held.has(seq))) space.anchors.delete(seq);
      }
    }
  }

  private async ensureSpace(user: string, appId: RemoteAppId): Promise<Space> {
    const id = `${user}/${appId}`;
    let space = this.spaces.get(id);
    if (!space) {
      this.epochs += 1;
      const epoch = this.epochPrefix + String(this.epochs).padStart(12, '0');
      space = {
        epoch,
        chain: await genesisAnchor(epoch),
        floorAnchor: null,
        stateHash: 0n,
        anchors: new Map(),
        head: 0, floor: 0, live: 0, bytes: 0,
        entities: new Map(), receipts: new Map(), installations: new Map(), versions: new Map(),
      };
      this.spaces.set(id, space);
    }
    return space;
  }

  private reconcile(install: Installation, mode: ReconcileMode) {
    install.generation += 1;
    install.state = 'reconciling';
    install.mode = mode;
    install.snapshotCursor = null;
    install.snapshotDone = false;
  }

  private async anchorAt(space: Space, seq: number): Promise<string | null> {
    if (seq === 0) return genesisAnchor(space.epoch);
    if (seq === space.head) return space.chain;
    if (seq === space.floor && space.floorAnchor) return space.floorAnchor;
    const kept = space.anchors.get(seq);
    if (kept) return kept.anchor;
    for (const e of space.entities.values()) if (e.changeSeq === seq) return e.anchor;
    return null;
  }

  private async issue(space: Space, seq: number, install?: Installation): Promise<string> {
    const anchor = (await this.anchorAt(space, seq))!;
    const kept = space.anchors.get(seq);
    if (seq > 0 && (!kept || this.now - kept.at > DAY_MS)) space.anchors.set(seq, { anchor, at: this.now });
    if (install) install.issued = seq;
    return encodeCursor(space.epoch, seq, anchor);
  }

  private async classify(space: Space, raw: string): Promise<{ seq: number } | { error: 'invalid_cursor' | 'cursor_expired' | 'discontinuity' | 'unanchored' }> {
    const cursor = decodeCursor(raw);
    if (!cursor) return { error: 'invalid_cursor' };
    if (cursor.spaceEpoch !== space.epoch || cursor.seq > space.head) return { error: 'discontinuity' };
    if (cursor.seq < space.floor) return { error: 'cursor_expired' };
    const anchor = await this.anchorAt(space, cursor.seq);
    if (anchor === null) return { error: 'unanchored' };
    if (anchor !== cursor.anchor) return { error: 'discontinuity' };
    return { seq: cursor.seq };
  }

  private async open(user: string, q: OpenRequest): Promise<OpenResponse> {
    if (!isCounter(q.restoreEpoch) || !isCounter(q.settledSeq)) throw new SyncTransportError('invalid_request');
    const space = await this.ensureSpace(user, q.appId);
    const seen = q.cursor == null ? null : await this.classify(space, q.cursor);
    const known = space.installations.get(q.installId);
    const unanchored = seen !== null && 'error' in seen && seen.error === 'unanchored';
    const broken = (seen !== null && 'error' in seen && seen.error === 'discontinuity') ||
      (unanchored && (!known || this.now - known.lastSeen <= RETENTION));
    let install = space.installations.get(q.installId);
    if (!install) {
      if (space.installations.size >= SYNC_LIMITS.installations) {
        const oldest = [...space.installations.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
        if (this.now - oldest[1].lastSeen <= RETENTION) throw new SyncTransportError('quota_exceeded');
        space.installations.delete(oldest[0]);
      }
      install = {
        generation: 1, state: 'reconciling', mode: broken ? 'discontinuity' : q.restoreEpoch > 0 ? 'restore' : 'initial',
        restoreEpoch: q.restoreEpoch, lastSeen: this.now, cursor: 0, settledSeq: q.settledSeq,
        receiptFloor: 0, snapshotCursor: null, snapshotDone: false, deleteWindow: this.now, deletes: 0, issued: 0,
      };
      space.installations.set(q.installId, install);
    } else {
      const valid = seen !== null && 'seq' in seen;
      if (broken && install.mode !== 'discontinuity') {
        install.restoreEpoch = q.restoreEpoch;
        this.reconcile(install, 'discontinuity');
      } else if (q.restoreEpoch !== install.restoreEpoch) {
        install.restoreEpoch = q.restoreEpoch;
        this.reconcile(install, install.mode === 'discontinuity' ? 'discontinuity' : 'restore');
      } else if (this.now - install.lastSeen > RETENTION && (install.mode === null || install.mode === 'initial')) {
        this.reconcile(install, 'expired');
      } else if (install.state === 'ready' && !valid) {
        this.reconcile(install, 'expired');
      }
      if (install.state === 'ready' && seen && 'seq' in seen) install.cursor = Math.max(install.cursor, seen.seq);
      install.settledSeq = Math.max(install.settledSeq, q.settledSeq);
      install.lastSeen = this.now;
    }
    return {
      protocol: SYNC_PROTOCOL_VERSION,
      spaceEpoch: space.epoch,
      head: await this.issue(space, space.head),
      floor: await this.floorCursor(space),
      liveCount: space.live,
      stateHash: formatStateHash(space.stateHash),
      generation: install.generation,
      state: install.state,
      mode: install.mode,
    };
  }

  private session(user: string, q: SyncRequestScope & { generation: number }) {
    const space = this.space(user, q.appId);
    const install = space?.installations.get(q.installId);
    if (!space || !install || install.generation !== q.generation) throw new SyncTransportError('stale_generation');
    if (this.now - install.lastSeen > RETENTION) throw new SyncTransportError('reconcile_required');
    install.lastSeen = this.now;
    return { space, install };
  }

  private async floorCursor(space: Space) {
    return encodeCursor(space.epoch, space.floor, space.floorAnchor ?? (await genesisAnchor(space.epoch)));
  }

  private async cursorOf(space: Space, raw: string): Promise<number> {
    const c = await this.classify(space, raw);
    if ('error' in c) throw new SyncTransportError(c.error === 'invalid_cursor' ? 'invalid_cursor' : 'cursor_expired');
    return c.seq;
  }

  private checkBatch(ops: Array<RemoteOp | OpRef>) {
    if (!Array.isArray(ops) || ops.length === 0) throw new SyncTransportError('invalid_request');
    if (ops.length > SYNC_LIMITS.pushOps) throw new SyncTransportError('batch_too_large');
    const bytes = ops.reduce((sum, op) => sum + (typeof (op as RemoteOp)?.payload === 'string' ? remoteOpBytes(op as RemoteOp) : 512), 0);
    if (bytes > SYNC_LIMITS.pushBytes) throw new SyncTransportError('batch_too_large');
  }

  private pinned(space: Space, op: OpRef, receipt: Receipt) {
    if (receipt.revision === 0) return null;
    const v = space.versions.get(versionKey(op.entityKind, op.entityId, receipt.revision));
    return v ? versionRef(publicEntity(v)) : null;
  }

  private replay(space: Space, op: OpRef, receipt: Receipt, fingerprint: string): OpResult {
    if (receipt.fingerprint !== fingerprint) return { opId: op.opId, outcome: 'rejected', code: 'op_id_reused' };
    if (receipt.outcome === 'conflict') {
      return { opId: op.opId, outcome: 'conflict', reason: receipt.reason!, remote: this.pinned(space, op, receipt), replayed: true };
    }
    return {
      opId: op.opId, outcome: receipt.outcome, revision: receipt.revision, changeSeq: receipt.changeSeq,
      proof: remoteAckProof(op.opId, op.digest), replayed: true,
    };
  }

  private async lookup(user: string, q: LookupRequest): Promise<LookupResponse> {
    const { space } = this.session(user, q);
    this.checkBatch(q.ops);
    const results: Array<OpResult | null> = [];
    for (const ref of q.ops) {
      if (ref && typeof ref === 'object' && !('payload' in ref)) {
        const invalid = validateOpRef(ref, this.kinds);
        if (invalid) { results.push({ opId: ref.opId, outcome: 'rejected', code: invalid }); continue; }
        const receipt = space.receipts.get(ref.opId);
        results.push(receipt ? this.replay(space, ref, receipt, await remoteOpFingerprint(ref)) : null);
        continue;
      }
      const op = ref as RemoteOp;
      const invalid = validateRemoteOp(op, this.kinds);
      if (invalid) {
        results.push({ opId: op.opId, outcome: 'rejected', code: invalid });
        continue;
      }
      if ((await syncPayloadDigest(op.payload)) !== op.digest) {
        results.push({ opId: op.opId, outcome: 'rejected', code: 'digest_mismatch' });
        continue;
      }
      const schema = validatePayload(op.entityKind, op.entityId, op.payloadVersion, op.payload, op.kind === 'delete');
      if (schema) {
        results.push({ opId: op.opId, outcome: 'rejected', code: schema });
        continue;
      }
      const receipt = space.receipts.get(op.opId);
      results.push(receipt ? this.replay(space, op, receipt, await remoteOpFingerprint(op)) : null);
    }
    return { results };
  }

  private async push(user: string, q: PushRequest): Promise<PushResponse> {
    const { space, install } = this.session(user, q);
    if (install.state !== 'ready') throw new SyncTransportError('reconcile_required');
    this.checkBatch(q.ops);
    if (!isCounter(q.settledSeq)) throw new SyncTransportError('invalid_request');
    install.settledSeq = Math.max(install.settledSeq, q.settledSeq);
    if (this.now - install.deleteWindow > DAY_MS) {
      install.deleteWindow = this.now;
      install.deletes = 0;
    }
    const deletes = q.ops.filter((op) => op?.kind === 'delete' && !space.receipts.has(op.opId)).length;
    if (deletes && !q.confirmMassDelete && isMassDelete(install.deletes + deletes, space.live + install.deletes)) {
      throw new SyncTransportError('mass_delete_refused');
    }
    const results: OpResult[] = [];
    for (const op of q.ops) results.push(await this.apply(space, install, q.installId, op));
    return { head: await this.issue(space, space.head, install), stateHash: formatStateHash(space.stateHash), results };
  }

  private async apply(space: Space, install: Installation, installId: string, op: RemoteOp): Promise<OpResult> {
    const invalid = validateRemoteOp(op, this.kinds);
    if (invalid) return { opId: op.opId, outcome: 'rejected', code: invalid };
    if ((await syncPayloadDigest(op.payload)) !== op.digest) return { opId: op.opId, outcome: 'rejected', code: 'digest_mismatch' };
    const schema = validatePayload(op.entityKind, op.entityId, op.payloadVersion, op.payload, op.kind === 'delete');
    if (schema) return { opId: op.opId, outcome: 'rejected', code: schema };
    const fingerprint = await remoteOpFingerprint(op);
    const known = space.receipts.get(op.opId);
    if (known) return this.replay(space, op, known, fingerprint);

    const k = key(op.entityKind, op.entityId);
    const current = space.entities.get(k);
    const spec = entityKindSpec(op.entityKind, this.kinds)!;
    const deleting = op.kind === 'delete';
    const remember = (outcome: Receipt['outcome'], reason: ConflictReason | null, revision: number, changeSeq: number) =>
      space.receipts.set(op.opId, { fingerprint, outcome, reason, revision, changeSeq, installId, seq: op.seq, createdAt: this.now });
    const conflict = (reason: ConflictReason): OpResult => {
      remember('conflict', reason, current?.revision ?? 0, current?.changeSeq ?? 0);
      if (current) space.versions.set(versionKey(current.entityKind, current.entityId, current.revision), current);
      return { opId: op.opId, outcome: 'conflict', reason, remote: current ? versionRef(publicEntity(current)) : null, replayed: false };
    };
    const converged = (): OpResult => {
      const revision = current?.revision ?? 0;
      const changeSeq = current?.changeSeq ?? 0;
      remember('converged', null, revision, changeSeq);
      return { opId: op.opId, outcome: 'converged', revision, changeSeq, proof: remoteAckProof(op.opId, op.digest), replayed: false };
    };

    if (op.seq <= install.receiptFloor) return conflict('stale_operation');
    if (!current) {
      if (deleting) return converged();
      if (op.baseRevision > 0) return conflict('entity_missing');
    } else {
      if (current.deleted && deleting) return converged();
      if (!current.deleted && !deleting && current.digest === op.digest && current.payloadVersion === op.payloadVersion) return converged();
      if (current.deleted && (!spec.recreatable || op.baseRevision !== current.revision)) return conflict('tombstoned');
      if (op.baseRevision !== current.revision) return conflict('revision_mismatch');
      if (!deleting && op.payloadVersion < current.payloadVersion) return conflict('payload_downgrade');
    }

    const reference = await this.referenceConflict(space, op);
    if (reference) return conflict(reference);

    const payload = deleting ? '' : op.payload;
    const delta = utf8Length(payload) - (current ? utf8Length(current.payload) : 0);
    if (delta > 0 && space.bytes + delta > this.quotaBytes) return { opId: op.opId, outcome: 'deferred', code: 'quota_exceeded' };
    if (current && !current.deleted) space.stateHash = addStateTerm(space.stateHash, -entityStateTerm(current.entityKind, current.entityId, current.revision, current.digest));
    space.bytes += delta;
    if (!current) space.live += 1;
    else if (current.deleted && !deleting) space.live += 1;
    else if (!current.deleted && deleting) {
      space.live -= 1;
      install.deletes += 1;
    }
    space.head += 1;
    const revision = (current?.revision ?? 0) + 1;
    if (!deleting) space.stateHash = addStateTerm(space.stateHash, entityStateTerm(op.entityKind, op.entityId, revision, op.digest));
    space.chain = await nextAnchor(space.chain, { changeSeq: space.head, entityKind: op.entityKind, entityId: op.entityId, revision, digest: op.digest });
    space.entities.set(k, {
      entityKind: op.entityKind, entityId: op.entityId, revision, changeSeq: space.head, deleted: deleting,
      payloadVersion: op.payloadVersion, payload, digest: op.digest, originInstallId: installId, anchor: space.chain, updatedAt: this.now,
    });
    remember('applied', null, revision, space.head);
    return { opId: op.opId, outcome: 'applied', revision, changeSeq: space.head, proof: remoteAckProof(op.opId, op.digest), replayed: false };
  }

  private async referenceConflict(space: Space, op: RemoteOp): Promise<ConflictReason | null> {
    const live = (kind: string, id: string) => space.entities.get(key(kind, id));
    if (op.kind === 'delete') {
      for (const e of space.entities.values()) {
        if (e.deleted) continue;
        const parent = entityParent(e.entityKind, e.entityId, e.payload, e.payloadVersion);
        if (parent && parent.kind === op.entityKind && parent.id === op.entityId) return 'has_children';
      }
      return null;
    }
    const parent = entityParent(op.entityKind, op.entityId, op.payload, op.payloadVersion);
    if (!parent) return null;
    if (op.entityKind === 'folder' && parent.id === op.entityId) return 'reference_cycle';
    const target = live(parent.kind, parent.id);
    if (!target) return 'parent_missing';
    if (target.deleted) return 'parent_deleted';
    if (op.entityKind === 'annotation' && op.payloadVersion === LIBRARY_PAYLOAD_VERSION) {
      if (target.payloadVersion !== LIBRARY_PAYLOAD_VERSION) return 'target_mismatch';
      const a = JSON.parse(op.payload) as AnnotationPayload;
      if ((await payloadTarget(JSON.parse(target.payload) as GamePayload, a.ply)) !== a.target) return 'target_mismatch';
    }
    if (op.entityKind === 'folder') {
      let at: StoredEntity | undefined = target;
      for (let depth = 0; at && depth < SYNC_LIMITS.folderDepth; depth++) {
        const up = entityParent('folder', at.entityId, at.payload, at.payloadVersion);
        if (!up) return null;
        if (up.id === op.entityId) return 'reference_cycle';
        at = live('folder', up.id);
      }
      if (at) return 'reference_cycle';
    }
    return null;
  }

  private page(rows: StoredEntity[], q: PageBudget & { limit: number }) {
    const limit = q.limit;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > SYNC_LIMITS.pullRows) throw new SyncTransportError('invalid_request');
    const budget = responseBudget(q.maxBytes);
    const known = q.known ?? [];
    if (budget === null || !Array.isArray(known) || known.length > SYNC_LIMITS.knownDigests || known.some((d) => typeof d !== 'string' || !/^[0-9a-f]{64}$/.test(d))) {
      throw new SyncTransportError('invalid_request');
    }
    const held = new Set(known);
    const out: StoredEntity[] = [];
    const wire: WireEntity[] = [];
    let bytes: number = SYNC_LIMITS.envelopeBytes;
    for (const row of rows) {
      if (out.length >= limit) return { out, wire, more: true };
      const e = publicEntity(row);
      const bare = { ...e, payload: '' };
      let item: WireEntity = e;
      if (!e.deleted && held.has(e.digest)) item = { ...bare, content: 'held', bytes: utf8Length(e.payload) };
      let size = entityWireBytes(item);
      if (bytes + size > budget) {
        if (out.length) return { out, wire, more: true };
        if (item.content || e.deleted) throw new SyncTransportError('response_too_large');
        item = { ...bare, content: 'deferred', bytes: utf8Length(e.payload) };
        size = entityWireBytes(item);
        if (bytes + size > budget) throw new SyncTransportError('response_too_large');
      }
      out.push(row);
      wire.push(item);
      bytes += size;
    }
    return { out, wire, more: false };
  }

  private content(user: string, q: ContentRequest): ContentResponse {
    const { space } = this.session(user, q);
    const budget = responseBudget(q.maxBytes);
    const fragment = q.fragmentBytes ?? SYNC_LIMITS.payloadBytes;
    if (!isCounter(fragment) || fragment < SYNC_LIMITS.minFragmentBytes || fragment > SYNC_LIMITS.payloadBytes) throw new SyncTransportError('invalid_request');
    if (budget === null || !Array.isArray(q.items) || q.items.length === 0) throw new SyncTransportError('invalid_request');
    if (q.items.length > SYNC_LIMITS.contentItems) throw new SyncTransportError('batch_too_large');
    for (const it of q.items) {
      if (!it || typeof it.entityKind !== 'string' || !validRemoteId(it.entityId) || !isCounter(it.revision) || it.revision < 1 ||
          typeof it.digest !== 'string' || !/^[0-9a-f]{64}$/.test(it.digest) || !isCounter(it.offset)) throw new SyncTransportError('invalid_request');
    }
    const chunks: ContentChunk[] = [];
    let free = budget - SYNC_LIMITS.envelopeBytes;
    for (const raw of q.items) {
      const it = { entityKind: raw.entityKind, entityId: raw.entityId, revision: raw.revision, digest: raw.digest, offset: raw.offset };
      free -= chunkWireBytes(it);
      const room = Math.min(fragment, contentCapacity(free));
      if (room === 0 && chunks.length) break;
      const current = space.entities.get(key(it.entityKind, it.entityId));
      const v = current && current.revision === it.revision && current.digest === it.digest ? current : space.versions.get(versionKey(it.entityKind, it.entityId, it.revision));
      if (!v || v.digest !== it.digest) { chunks.push({ ...it, missing: true }); continue; }
      const all = new TextEncoder().encode(v.payload);
      if (it.offset > all.length) throw new SyncTransportError('invalid_request');
      const part = all.subarray(it.offset, it.offset + Math.max(room, 3));
      chunks.push({ ...it, data: encodeBase64(part), total: all.length });
      free -= base64Length(part.length);
      if (it.offset + part.length < all.length) break;
    }
    return { chunks };
  }

  private async pull(user: string, q: PullRequest): Promise<PullResponse> {
    const { space, install } = this.session(user, q);
    const from = await this.cursorOf(space, q.cursor);
    if (install.state === 'reconciling' && (!install.snapshotDone || from < install.snapshotCursor!)) {
      throw new SyncTransportError('reconcile_required');
    }
    install.cursor = Math.max(install.cursor, from);
    const rows = [...space.entities.values()].filter((e) => e.changeSeq > from).sort((a, b) => a.changeSeq - b.changeSeq);
    const { out, wire, more } = this.page(rows, q);
    const next = out.length ? out[out.length - 1].changeSeq : from;
    return withinBudget(q, {
      entities: wire, cursor: await this.issue(space, next, install), floor: await this.floorCursor(space),
      hasMore: more, stateHash: formatStateHash(space.stateHash),
      rangeCount: [...space.entities.values()].filter((e) => e.changeSeq > from && e.changeSeq <= next).length,
      pageHash: pageHash(out),
    });
  }

  private async snapshot(user: string, q: SnapshotRequest): Promise<SnapshotResponse> {
    const { space, install } = this.session(user, q);
    if (install.state !== 'reconciling') throw new SyncTransportError('invalid_request');
    let after: [number, string] | null = null;
    if (q.page === null) {
      install.snapshotCursor = space.head;
      install.snapshotDone = false;
      install.cursor = space.head;
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(q.page);
      } catch {
        throw new SyncTransportError('invalid_cursor');
      }
      const [generation, rank, id] = Array.isArray(parsed) ? parsed : [];
      if (generation !== install.generation || install.snapshotCursor === null || typeof rank !== 'number' || typeof id !== 'string') {
        throw new SyncTransportError('invalid_cursor');
      }
      if (install.snapshotCursor < space.floor) throw new SyncTransportError('cursor_expired');
      after = [rank, id];
    }
    const order = (e: StoredEntity): [number, string] => [entityKindSpec(e.entityKind)!.rank, e.entityId];
    const cmp = (a: [number, string], b: [number, string]) => a[0] - b[0] || compareIds(a[1], b[1]);
    const rows = [...space.entities.values()].filter((e) => !after || cmp(order(e), after) > 0).sort((a, b) => cmp(order(a), order(b)));
    const { out, wire, more } = this.page(rows, q);
    if (!more) install.snapshotDone = true;
    return withinBudget(q, {
      entities: wire,
      nextPage: more ? JSON.stringify([install.generation, ...order(out[out.length - 1])]) : null,
      resumeCursor: await this.issue(space, install.snapshotCursor!, install),
      total: after ? null : space.entities.size,
      rangeCount: more ? rows.filter((e) => cmp(order(e), order(out[out.length - 1])) <= 0).length : rows.length,
      pageHash: pageHash(out),
    });
  }

  private async complete(user: string, q: CompleteReconcileRequest): Promise<CompleteReconcileResponse> {
    const { space, install } = this.session(user, q);
    if (!isCounter(q.settledSeq)) throw new SyncTransportError('invalid_request');
    if (install.state === 'ready') return { state: 'ready', generation: install.generation };
    const cursor = await this.cursorOf(space, q.cursor);
    if (!install.snapshotDone || cursor < install.snapshotCursor!) throw new SyncTransportError('reconcile_required');
    install.state = 'ready';
    install.mode = null;
    install.cursor = cursor;
    install.settledSeq = Math.max(install.settledSeq, q.settledSeq);
    return { state: 'ready', generation: install.generation };
  }
}

function withinBudget<T>(q: PageBudget, page: T): T {
  if (utf8Length(JSON.stringify(page)) > responseBudget(q.maxBytes)!) throw new SyncTransportError('response_too_large');
  return page;
}
