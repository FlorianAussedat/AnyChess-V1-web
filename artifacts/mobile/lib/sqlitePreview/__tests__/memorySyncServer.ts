/**
 * In-memory reference server for the 05C protocol. Test-only.
 * It mirrors docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql.
 */
import { syncPayloadDigest } from '../sync/outbox.ts';
import {
  DAY_MS,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SyncTransportError,
  decodeCursor,
  encodeCursor,
  entityKindSpec,
  isMassDelete,
  remoteAckProof,
  remoteOpBytes,
  remoteOpFingerprint,
  utf8Length,
  validRemoteId,
  validateRemoteOp,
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
};
type Space = {
  epoch: string;
  head: number;
  floor: number;
  live: number;
  bytes: number;
  entities: Map<string, StoredEntity>;
  receipts: Map<string, Receipt>;
  installations: Map<string, Installation>;
};

export type Fault = { method: keyof SyncTransport; when: 'before' | 'after'; error?: SyncTransportError };

const key = (kind: string, id: string) => `${kind}\n${id}`;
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
  private lock: Promise<unknown> = Promise.resolve();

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
          if (!userId) throw new SyncTransportError('unauthenticated');
          const copy = structuredClone(request);
          if (copy.protocol !== SYNC_PROTOCOL_VERSION) throw new SyncTransportError('unsupported_protocol');
          if (copy.expectedUserId !== userId) throw new SyncTransportError('owner_mismatch');
          if (copy.appId !== 'preview' && copy.appId !== 'dev') throw new SyncTransportError('unsupported_app');
          if (!validRemoteId(copy.installId)) throw new SyncTransportError('invalid_request');
          const id = `${userId}/${copy.appId}`;
          const before = this.spaces.get(id);
          const backup = before ? structuredClone(before) : undefined;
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
    };
  }

  /** Same rules as anychess_sync.compact(). */
  compact() {
    const cutoff = this.now - RETENTION;
    for (const space of this.spaces.values()) {
      const active = [...space.installations.values()].filter((i) => i.lastSeen >= cutoff);
      const lowest = Math.min(space.head, ...active.map((i) => i.cursor));
      for (const [k, entity] of space.entities) {
        if (entity.deleted && entity.updatedAt < cutoff && entity.changeSeq <= lowest) {
          space.floor = Math.max(space.floor, entity.changeSeq);
          space.entities.delete(k);
        }
      }
      for (const [opId, receipt] of space.receipts) {
        if (receipt.createdAt >= cutoff) continue;
        const install = space.installations.get(receipt.installId);
        if (install && install.lastSeen >= cutoff && receipt.seq > install.settledSeq) continue;
        if (install) install.receiptFloor = Math.max(install.receiptFloor, receipt.seq);
        space.receipts.delete(opId);
      }
    }
  }

  private ensureSpace(user: string, appId: RemoteAppId): Space {
    const id = `${user}/${appId}`;
    let space = this.spaces.get(id);
    if (!space) {
      this.epochs += 1;
      space = {
        epoch: `00000000-0000-4000-8000-${String(this.epochs).padStart(12, '0')}`,
        head: 0, floor: 0, live: 0, bytes: 0,
        entities: new Map(), receipts: new Map(), installations: new Map(),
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

  private open(user: string, q: OpenRequest): OpenResponse {
    if (!Number.isSafeInteger(q.restoreEpoch) || q.restoreEpoch < 0 || !Number.isSafeInteger(q.settledSeq) || q.settledSeq < 0) {
      throw new SyncTransportError('invalid_request');
    }
    const space = this.ensureSpace(user, q.appId);
    let install = space.installations.get(q.installId);
    if (!install) {
      if (space.installations.size >= SYNC_LIMITS.installations) {
        const oldest = [...space.installations.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen)[0];
        if (this.now - oldest[1].lastSeen <= RETENTION) throw new SyncTransportError('quota_exceeded');
        space.installations.delete(oldest[0]);
      }
      install = {
        generation: 1, state: 'reconciling', mode: q.restoreEpoch > 0 ? 'restore' : 'initial',
        restoreEpoch: q.restoreEpoch, lastSeen: this.now, cursor: 0, settledSeq: q.settledSeq,
        receiptFloor: 0, snapshotCursor: null, snapshotDone: false, deleteWindow: this.now, deletes: 0,
      };
      space.installations.set(q.installId, install);
    } else {
      const cursor = q.cursor ? decodeCursor(q.cursor) : null;
      const valid = cursor && cursor.spaceEpoch === space.epoch && cursor.seq >= space.floor && cursor.seq <= space.head;
      if (q.restoreEpoch !== install.restoreEpoch) {
        install.restoreEpoch = q.restoreEpoch;
        this.reconcile(install, 'restore');
      } else if (this.now - install.lastSeen > RETENTION && install.mode !== 'expired' && install.mode !== 'restore') {
        this.reconcile(install, 'expired');
      } else if (install.state === 'ready' && !valid) {
        this.reconcile(install, 'expired');
      }
      if (install.state === 'ready' && cursor) install.cursor = Math.max(install.cursor, cursor.seq);
      install.settledSeq = Math.max(install.settledSeq, q.settledSeq);
      install.lastSeen = this.now;
    }
    return {
      protocol: SYNC_PROTOCOL_VERSION,
      spaceEpoch: space.epoch,
      head: encodeCursor(space.epoch, space.head),
      floor: encodeCursor(space.epoch, space.floor),
      liveCount: space.live,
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

  private cursorOf(space: Space, raw: string): number {
    const cursor = decodeCursor(raw);
    if (!cursor) throw new SyncTransportError('invalid_cursor');
    if (cursor.spaceEpoch !== space.epoch || cursor.seq < space.floor) throw new SyncTransportError('cursor_expired');
    if (cursor.seq > space.head) throw new SyncTransportError('invalid_cursor');
    return cursor.seq;
  }

  private checkBatch(ops: RemoteOp[]) {
    if (!Array.isArray(ops) || ops.length === 0) throw new SyncTransportError('invalid_request');
    if (ops.length > SYNC_LIMITS.pushOps) throw new SyncTransportError('batch_too_large');
    const bytes = ops.reduce((sum, op) => sum + (typeof op?.payload === 'string' ? remoteOpBytes(op) : 512), 0);
    if (bytes > SYNC_LIMITS.pushBytes) throw new SyncTransportError('batch_too_large');
  }

  private replay(space: Space, op: RemoteOp, receipt: Receipt, fingerprint: string): OpResult {
    if (receipt.fingerprint !== fingerprint) return { opId: op.opId, outcome: 'rejected', code: 'op_id_reused' };
    if (receipt.outcome === 'conflict') {
      const current = space.entities.get(key(op.entityKind, op.entityId));
      return { opId: op.opId, outcome: 'conflict', reason: receipt.reason!, remote: current ? publicEntity(current) : null, replayed: true };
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
    for (const op of q.ops) {
      const invalid = validateRemoteOp(op);
      if (invalid) {
        results.push({ opId: op.opId, outcome: 'rejected', code: invalid });
        continue;
      }
      if ((await syncPayloadDigest(op.payload)) !== op.digest) {
        results.push({ opId: op.opId, outcome: 'rejected', code: 'digest_mismatch' });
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
    if (!Number.isSafeInteger(q.settledSeq) || q.settledSeq < 0) throw new SyncTransportError('invalid_request');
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
    return { head: encodeCursor(space.epoch, space.head), results };
  }

  private async apply(space: Space, install: Installation, installId: string, op: RemoteOp): Promise<OpResult> {
    const invalid = validateRemoteOp(op);
    if (invalid) return { opId: op.opId, outcome: 'rejected', code: invalid };
    if ((await syncPayloadDigest(op.payload)) !== op.digest) return { opId: op.opId, outcome: 'rejected', code: 'digest_mismatch' };
    const fingerprint = await remoteOpFingerprint(op);
    const known = space.receipts.get(op.opId);
    if (known) return this.replay(space, op, known, fingerprint);

    const k = key(op.entityKind, op.entityId);
    const current = space.entities.get(k);
    const spec = entityKindSpec(op.entityKind)!;
    const deleting = op.kind === 'delete';
    const remember = (outcome: Receipt['outcome'], reason: ConflictReason | null, revision: number, changeSeq: number) =>
      space.receipts.set(op.opId, { fingerprint, outcome, reason, revision, changeSeq, installId, seq: op.seq, createdAt: this.now });
    const conflict = (reason: ConflictReason): OpResult => {
      remember('conflict', reason, current?.revision ?? 0, current?.changeSeq ?? 0);
      return { opId: op.opId, outcome: 'conflict', reason, remote: current ? publicEntity(current) : null, replayed: false };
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

    const payload = deleting ? '' : op.payload;
    const delta = utf8Length(payload) - (current ? utf8Length(current.payload) : 0);
    if (delta > 0 && space.bytes + delta > this.quotaBytes) throw new SyncTransportError('quota_exceeded');
    space.bytes += delta;
    if (!current) space.live += 1;
    else if (current.deleted && !deleting) space.live += 1;
    else if (!current.deleted && deleting) {
      space.live -= 1;
      install.deletes += 1;
    }
    space.head += 1;
    const revision = (current?.revision ?? 0) + 1;
    space.entities.set(k, {
      entityKind: op.entityKind, entityId: op.entityId, revision, changeSeq: space.head, deleted: deleting,
      payloadVersion: op.payloadVersion, payload, digest: op.digest, originInstallId: installId, updatedAt: this.now,
    });
    remember('applied', null, revision, space.head);
    return { opId: op.opId, outcome: 'applied', revision, changeSeq: space.head, proof: remoteAckProof(op.opId, op.digest), replayed: false };
  }

  private page(rows: StoredEntity[], limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > SYNC_LIMITS.pullRows) throw new SyncTransportError('invalid_request');
    const out: StoredEntity[] = [];
    let bytes = 0;
    for (const row of rows) {
      const size = utf8Length(row.payload) + 256;
      if (out.length >= limit || (out.length && bytes + size > SYNC_LIMITS.pullBytes)) return { out, more: true };
      out.push(row);
      bytes += size;
    }
    return { out, more: false };
  }

  private pull(user: string, q: PullRequest): PullResponse {
    const { space, install } = this.session(user, q);
    const from = this.cursorOf(space, q.cursor);
    if (install.state === 'reconciling' && (!install.snapshotDone || from < install.snapshotCursor!)) {
      throw new SyncTransportError('reconcile_required');
    }
    install.cursor = Math.max(install.cursor, from);
    const rows = [...space.entities.values()].filter((e) => e.changeSeq > from).sort((a, b) => a.changeSeq - b.changeSeq);
    const { out, more } = this.page(rows, q.limit);
    const next = more ? out[out.length - 1].changeSeq : space.head;
    return { entities: out.map(publicEntity), cursor: encodeCursor(space.epoch, next), hasMore: more };
  }

  private snapshot(user: string, q: SnapshotRequest): SnapshotResponse {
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
    const cmp = (a: [number, string], b: [number, string]) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);
    const rows = [...space.entities.values()].filter((e) => !after || cmp(order(e), after) > 0).sort((a, b) => cmp(order(a), order(b)));
    const { out, more } = this.page(rows, q.limit);
    if (!more) install.snapshotDone = true;
    return {
      entities: out.map(publicEntity),
      nextPage: more ? JSON.stringify([install.generation, ...order(out[out.length - 1])]) : null,
      resumeCursor: encodeCursor(space.epoch, install.snapshotCursor!),
    };
  }

  private complete(user: string, q: CompleteReconcileRequest): CompleteReconcileResponse {
    const { space, install } = this.session(user, q);
    if (install.state === 'ready') return { state: 'ready', generation: install.generation };
    const cursor = this.cursorOf(space, q.cursor);
    if (!install.snapshotDone || cursor < install.snapshotCursor!) throw new SyncTransportError('reconcile_required');
    install.state = 'ready';
    install.mode = null;
    install.cursor = cursor;
    install.settledSeq = Math.max(install.settledSeq, q.settledSeq);
    return { state: 'ready', generation: install.generation };
  }
}
