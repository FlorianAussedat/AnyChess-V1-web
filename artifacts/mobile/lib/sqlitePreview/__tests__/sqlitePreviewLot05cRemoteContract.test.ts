import assert from 'node:assert/strict';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import { assertSyncFoundationScope, readSyncMeta } from '../sync/migrate.ts';
import {
  armLocalSyncFoundation,
  listPendingSyncOps,
  listSyncConflictVersions,
  recordSyncMutation,
  syncAckProof,
  syncPayloadDigest,
  type SyncOutboxRow,
} from '../sync/outbox.ts';
import { captureSyncStateBeforeRestore, reconcileSyncStateAfterRestore } from '../sync/restore.ts';
import type { SyncEntityKind } from '../sync/schema.ts';
import {
  REMOTE_SYNC_ENABLED,
  SYNC_LIMITS,
  SYNC_RPC,
  SyncTransportError,
  batchRemoteOps,
  syncErrorDisposition,
  syncRetryDelayMs,
  LEGACY_05C_ENTITY_KINDS,
  opRef,
  utf8Length,
  validateRemoteOp,
  type RemoteAppId,
  type RemoteOp,
  type SyncRequestScope,
  type SyncTransport,
} from '../sync/remote/contract.ts';
import { createRpcSyncTransport, syncErrorFromRpc } from '../sync/remote/rpcTransport.ts';
import { listIsolatedSyncOps, recoverIsolatedSyncEntity, remoteOpFromOutbox, runSyncCycle, type LocalEntity, type SyncLocalAdapter } from '../sync/remote/session.ts';
import { InvalidSyncResponse } from '../sync/remote/validate.ts';
import { decidePublicationConsent, readPublicationConsent } from '../sync/remote/consent.ts';
import { MemorySyncServer as FinalSyncServer } from './memorySyncServer.ts';

/** The 05C scenarios keep the historical profile that admits opaque version 1 payloads. */
class MemorySyncServer extends FinalSyncServer {
  constructor() { super(LEGACY_05C_ENTITY_KINDS); }
}
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const A = '01234567-89ab-4def-8123-456789abcdef';
const B = 'fedcba98-7654-4321-8fed-cba987654321';

const adapter: SyncLocalAdapter = {
  kinds: LEGACY_05C_ENTITY_KINDS,
  async list(db) {
    const rows = await db.getAll<{ kind: string; id: string; payload: string }>('SELECT kind, id, payload FROM harness_entities');
    return rows.map((r) => ({ entityKind: r.kind as SyncEntityKind, entityId: r.id, payload: r.payload }));
  },
  async read(db, entityKind, entityId) {
    const row = await db.getFirst<{ payload: string }>('SELECT payload FROM harness_entities WHERE kind = ? AND id = ?', [entityKind, entityId]);
    return row ? ({ entityKind, entityId, payload: row.payload } satisfies LocalEntity) : null;
  },
  async apply(db, e) {
    if (e.deleted) await db.run('DELETE FROM harness_entities WHERE kind = ? AND id = ?', [e.entityKind, e.entityId]);
    else await db.run('INSERT OR REPLACE INTO harness_entities VALUES (?, ?, ?)', [e.entityKind, e.entityId, e.payload]);
  },
};

class Device {
  db!: NodeOpeningsSqlDatabase;
  readonly path: string;
  readonly user: string;
  readonly owner: string;
  transport: SyncTransport;
  constructor(path: string, user: string, transport: SyncTransport) {
    this.path = path;
    this.user = user;
    this.owner = ownerIdFromSupabaseUser(user);
    this.transport = transport;
  }
  async open() {
    this.db = NodeOpeningsSqlDatabase.open(this.path);
    await createAccountSpace(this.db, this.owner, 'space');
    await this.db.exec('CREATE TABLE harness_entities (kind TEXT, id TEXT, payload TEXT, PRIMARY KEY (kind, id))');
    await armLocalSyncFoundation(this.db);
    return this;
  }
  async reopen() {
    await this.db.close();
    this.db = NodeOpeningsSqlDatabase.open(this.path);
  }
  sync(extra: { pageSize?: number; confirmMassDelete?: boolean; initialPublication?: 'grant' | 'defer' | undefined } = {}) {
    return runSyncCycle({ db: this.db, ownerId: this.owner, transport: this.transport, adapter, harness: true, initialPublication: 'grant', ...extra });
  }
  async put(id: string, value: string, kind: SyncEntityKind = 'game') {
    const payload = JSON.stringify({ id, value });
    await this.db.withTransaction(async (tx) => {
      const exists = await adapter.read(tx, kind, id);
      await tx.run('INSERT OR REPLACE INTO harness_entities VALUES (?, ?, ?)', [kind, id, payload]);
      await recordSyncMutation(tx, { ownerId: this.owner, entityKind: kind, entityId: id, opKind: exists ? 'update' : 'create', localRevision: 1, payload });
    });
  }
  async legacy(id: string, value: string, kind: SyncEntityKind = 'game') {
    await this.db.run('INSERT OR REPLACE INTO harness_entities VALUES (?, ?, ?)', [kind, id, JSON.stringify({ id, value })]);
  }
  async remove(id: string, kind: SyncEntityKind = 'game') {
    await this.db.withTransaction(async (tx) => {
      await tx.run('DELETE FROM harness_entities WHERE kind = ? AND id = ?', [kind, id]);
      await recordSyncMutation(tx, { ownerId: this.owner, entityKind: kind, entityId: id, opKind: 'delete', localRevision: 1, payload: JSON.stringify({ id, deleted: true }) });
    });
  }
  async get(id: string, kind: SyncEntityKind = 'game') {
    const row = await adapter.read(this.db, kind, id);
    return row ? (JSON.parse(row.payload).value as string) : null;
  }
  async all() {
    return Object.fromEntries((await adapter.list(this.db)).map((e) => [e.entityId, JSON.parse(e.payload).value]));
  }
  ops() {
    return this.db.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq');
  }
  conflicts(id: string, kind: SyncEntityKind = 'game') {
    return listSyncConflictVersions(this.db, this.owner, kind, id);
  }
  async cursor() {
    return (await this.db.getFirst<{ pull_cursor: string }>('SELECT pull_cursor FROM sync_checkpoint'))?.pull_cursor;
  }
}

type World = { server: MemorySyncServer; dir: string; device: (user?: string) => Promise<Device> };

async function world(run: (w: World) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'lot05c-'));
  const server = new MemorySyncServer();
  const devices: Device[] = [];
  try {
    await run({
      server,
      dir,
      device: async (user = A) => {
        const d = await new Device(join(dir, `d${devices.length}.db`), user, server.transport(user)).open();
        devices.push(d);
        return d;
      },
    });
    for (const d of devices) await assertSyncFoundationScope(d.db, d.owner);
  } finally {
    for (const d of devices) await d.db.close().catch(() => undefined);
    await removeSqlitePreviewTempRoot(dir);
  }
}

const code = (expected: string) => (error: unknown) => error instanceof SyncTransportError && error.code === expected;

async function raw(server: MemorySyncServer, user = A, appId: RemoteAppId = 'preview', installId = 'install-raw') {
  const t = server.transport(user);
  const scope: SyncRequestScope = { protocol: 2, expectedUserId: user, appId, installId };
  const opened = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
  const generation = opened.generation;
  const snap = await t.snapshot({ ...scope, generation, page: null, limit: 200 });
  await t.completeReconcile({ ...scope, generation, cursor: snap.resumeCursor, settledSeq: 0 });
  let seq = 0;
  const op = async (opId: string, id: string, value: string, baseRevision = 0, kind: RemoteOp['kind'] = 'upsert'): Promise<RemoteOp> => {
    const payload = JSON.stringify({ id, value });
    return { opId, seq: ++seq, entityKind: 'game', entityId: id, kind, baseRevision, payloadVersion: 1, payload, digest: await syncPayloadDigest(payload) };
  };
  const push = async (...ops: RemoteOp[]) => (await t.push({ ...scope, generation, settledSeq: 0, ops })).results;
  return { t, scope, generation, op, push, cursor: snap.resumeCursor };
}

describe('Lot 05C server contract', () => {
  it('replays an identical operation without applying it twice', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    const [first] = await r.push(op);
    const [again] = await r.push(op);
    assert.equal(first.outcome, 'applied');
    assert.deepEqual(again, { ...first, replayed: true });
    assert.equal(server.entity(A, 'preview', 'game', 'g1')!.revision, 1);
    assert.equal(server.space(A, 'preview')!.head, 1);
  });

  it('rejects the same op id with different content', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    await r.push(op);
    const other = await r.op('op-1', 'g1', 'y');
    assert.deepEqual((await r.push(other))[0], { opId: 'op-1', outcome: 'rejected', code: 'op_id_reused' });
    assert.deepEqual((await r.push({ ...op, baseRevision: 1 }))[0], { opId: 'op-1', outcome: 'rejected', code: 'op_id_reused' });
    assert.deepEqual((await r.push({ ...op, payload: '{}' }))[0], { opId: 'op-1', outcome: 'rejected', code: 'digest_mismatch' });
    assert.equal(server.entity(A, 'preview', 'game', 'g1')!.digest, op.digest);
  });

  it('converges identical content and refuses divergent revisions', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    await r.push(await r.op('op-1', 'g1', 'x'));
    assert.equal((await r.push(await r.op('op-2', 'g1', 'x')))[0].outcome, 'converged');
    const [conflict] = await r.push(await r.op('op-3', 'g1', 'y'));
    assert.equal(conflict.outcome, 'conflict');
    assert.equal(conflict.outcome === 'conflict' && conflict.reason, 'revision_mismatch');
    assert.equal(server.entity(A, 'preview', 'game', 'g1')!.revision, 1);
  });

  it('never revives a deleted game', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    await r.push(await r.op('op-1', 'g1', 'x'));
    await r.push(await r.op('op-2', 'g1', '', 1, 'delete'));
    for (const base of [0, 1, 2]) {
      const [res] = await r.push(await r.op(`op-r${base}`, 'g1', 'x', base));
      assert.equal(res.outcome === 'conflict' && res.reason, 'tombstoned');
    }
    assert.equal(server.entity(A, 'preview', 'game', 'g1')!.payload, '');
  });

  it('isolates accounts and application spaces', async () => {
    const server = new MemorySyncServer();
    const a = await raw(server, A, 'preview');
    const dev = await raw(server, A, 'dev');
    const b = await raw(server, B, 'preview');
    await a.push(await a.op('op-1', 'g1', 'a'));
    assert.equal((await dev.push(await dev.op('op-1', 'g1', 'dev')))[0].outcome, 'applied');
    assert.equal(server.entities(B, 'preview').length, 0);
    assert.notEqual(server.entity(A, 'preview', 'game', 'g1')!.digest, server.entity(A, 'dev', 'game', 'g1')!.digest);
    await assert.rejects(b.t.pull({ ...b.scope, expectedUserId: A, generation: b.generation, cursor: b.cursor, limit: 10 }), code('owner_mismatch'));
    await assert.rejects(b.t.pull({ ...b.scope, generation: b.generation, cursor: a.cursor, limit: 10 }), code('cursor_expired'));
    await assert.rejects(dev.t.pull({ ...dev.scope, generation: dev.generation, cursor: a.cursor, limit: 10 }), code('cursor_expired'));
    await assert.rejects(server.transport(null).open({ ...a.scope, restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unauthenticated'));
    await assert.rejects(a.t.open({ ...a.scope, appId: 'production' as RemoteAppId, restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unsupported_app'));
    await assert.rejects(a.t.open({ ...a.scope, protocol: 1, restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unsupported_protocol'));
  });

  it('refuses pushes before reconciliation and rolls back a failed batch', async () => {
    const server = new MemorySyncServer();
    const t = server.transport(A);
    const scope: SyncRequestScope = { protocol: 2, expectedUserId: A, appId: 'preview', installId: 'i' };
    const opened = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    await assert.rejects(t.push({ ...scope, generation: opened.generation, settledSeq: 0, ops: [op] }), code('reconcile_required'));
    await assert.rejects(t.completeReconcile({ ...scope, generation: opened.generation, cursor: opened.head, settledSeq: 0 }), code('reconcile_required'));
    const many = await Promise.all(Array.from({ length: 51 }, (_, i) => r.op(`x${i}`, `x${i}`, 'x')));
    await assert.rejects(r.push(...many), code('batch_too_large'));
    assert.equal(server.entities(A, 'preview').length, 0);
    assert.equal(server.space(A, 'preview')!.receipts.size, 0);
  });

  it('refuses a mass deletion unless confirmed', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    const creates = await Promise.all(Array.from({ length: 30 }, (_, i) => r.op(`c${i}`, `g${i}`, 'x')));
    await r.push(...creates);
    const deletes = await Promise.all(Array.from({ length: 30 }, (_, i) => r.op(`d${i}`, `g${i}`, '', 1, 'delete')));
    await assert.rejects(r.push(...deletes), code('mass_delete_refused'));
    assert.equal(server.space(A, 'preview')!.live, 30);
    await r.t.push({ ...r.scope, generation: r.generation, settledSeq: 0, ops: deletes, confirmMassDelete: true });
    assert.equal(server.space(A, 'preview')!.live, 0);
  });

  it('keeps receipts an active installation still needs and refuses stale replays', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    await r.push(op);
    for (let i = 0; i < 3; i++) {
      server.advanceDays(100);
      await r.t.open({ ...r.scope, restoreEpoch: 0, cursor: r.cursor, settledSeq: 0 });
      server.compact();
    }
    assert.equal((await r.push(op))[0].outcome, 'applied');
    await r.t.open({ ...r.scope, restoreEpoch: 0, cursor: r.cursor, settledSeq: op.seq });
    server.compact();
    assert.equal(server.space(A, 'preview')!.receipts.size, 0);
    const [stale] = await r.push(op);
    assert.equal(stale.outcome === 'conflict' && stale.reason, 'stale_operation');
  });

  it('rejects unknown kinds and payload versions', async () => {
    const server = new MemorySyncServer();
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    const results = await r.push({ ...op, entityKind: 'puzzle' }, { ...op, payloadVersion: 3 });
    assert.deepEqual(results.map((x) => x.outcome === 'rejected' && x.code), ['unsupported_kind', 'unsupported_payload']);
  });
});

describe('Lot 05C protocol over the 05B outbox', () => {
  it('stays disabled without the explicit harness switch', async () => {
    assert.equal(REMOTE_SYNC_ENABLED, false);
    await world(async ({ device, server }) => {
      const d = await device();
      await assert.rejects(runSyncCycle({ db: d.db, ownerId: d.owner, transport: d.transport, adapter }), /remote_sync_disabled/);
      await assert.rejects(runSyncCycle({ db: d.db, ownerId: 'guest', transport: d.transport, adapter, harness: true }), /owner_mismatch/);
      await assert.rejects(runSyncCycle({ db: d.db, ownerId: ownerIdFromSupabaseUser(B), transport: d.transport, adapter, harness: true }), /owner_mismatch/);
      assert.equal(server.calls.length, 0);
    });
  });

  it('is not wired into any product module', () => {
    const root = join(fileURLToPath(import.meta.url), '..', '../../../');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!['node_modules', '__tests__', 'remote', 'android', 'dist'].includes(entry.name)) walk(path);
        } else if (/\.tsx?$/.test(entry.name) && /sync\/remote\//.test(readFileSync(path, 'utf8'))) offenders.push(path);
      }
    };
    for (const dir of ['app', 'components', 'lib', 'hooks', 'contexts', 'services', 'sqlitePreview']) {
      try {
        walk(join(root, dir));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    assert.deepEqual(offenders, []);
  });

  it('converges two installations of the same account incrementally', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await two.sync();
      for (let i = 0; i < 120; i++) await one.put(`g${i}`, 'v1');
      assert.equal((await one.sync()).pushed, 120);
      assert.equal((await two.sync()).pulled, 120);
      assert.deepEqual(await two.all(), await one.all());
      await one.sync();
      await two.put('g7', 'v2');
      await two.sync();
      server.calls.length = 0;
      const report = await one.sync();
      assert.equal(report.pulled, 1);
      assert.equal(await one.get('g7'), 'v2');
      assert.deepEqual(server.calls, ['open', 'pull']);
      server.calls.length = 0;
      assert.equal((await one.sync()).pulled, 0);
      assert.deepEqual(server.calls, ['open']);
    });
  });

  it('syncs a delta of 20 changes in fewer than five requests', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      for (let i = 0; i < 100; i++) await one.legacy(`g${i}`, 'x');
      await one.sync();
      await two.sync();
      for (let i = 0; i < 20; i++) await one.put(`g${i}`, 'y');
      server.calls.length = 0;
      await one.sync();
      assert.deepEqual(server.calls, ['open', 'push']);
      server.calls.length = 0;
      assert.equal((await two.sync()).pulled, 20);
      assert.deepEqual(server.calls, ['open', 'pull']);
    });
  });

  it('recovers a lost acknowledgement without a second application', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'x');
      server.fault({ method: 'push', when: 'after' });
      await assert.rejects(d.sync(), code('unavailable'));
      const [op] = await d.ops();
      assert.equal(op.status, 'retry');
      assert.equal(server.entity(A, 'preview', 'game', 'g1')!.revision, 1);
      await d.reopen();
      await d.sync();
      const [acked] = await d.ops();
      assert.equal(acked.status, 'acked');
      assert.equal(acked.ack_proof, syncAckProof(acked));
      assert.equal(server.space(A, 'preview')!.head, 1);
    });
  });

  it('resends an operation interrupted before the server commit', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'x');
      server.fault({ method: 'push', when: 'before' });
      await assert.rejects(d.sync(), code('unavailable'));
      assert.equal(server.entities(A, 'preview').length, 0);
      const before = (await d.ops())[0];
      const base = d.transport;
      const sent: RemoteOp[] = [];
      d.transport = { ...base, push: (r) => (sent.push(...r.ops), base.push(r)) };
      await d.sync();
      const after = (await d.ops())[0];
      assert.deepEqual(sent, [remoteOpFromOutbox(before, 1)]);
      assert.deepEqual(opRef(remoteOpFromOutbox(after, 1)), opRef(remoteOpFromOutbox(before, 1)));
      assert.equal(after.status, 'acked');
    });
  });

  it('keeps and rebases an edit made while the previous one is in flight', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'a');
      const base = d.transport;
      let once = true;
      d.transport = {
        ...base,
        push: async (request) => {
          if (once) {
            once = false;
            await d.put('g1', 'b');
          }
          return base.push(request);
        },
      };
      const report = await d.sync();
      assert.equal(report.pushed, 2);
      assert.equal(report.conflicts, 0);
      assert.equal(JSON.parse(server.entity(A, 'preview', 'game', 'g1')!.payload).value, 'b');
      assert.equal(await d.get('g1'), 'b');
    });
  });

  it('keeps both versions on a revision conflict', async () => {
    await world(async ({ device }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('g1', 'base');
      await one.sync();
      await two.sync();
      await one.put('g1', 'one');
      await two.put('g1', 'two');
      await one.sync();
      const report = await two.sync();
      assert.equal(report.conflicts, 1);
      assert.equal(await two.get('g1'), 'two');
      const versions = await two.conflicts('g1');
      assert.deepEqual(versions.map((v) => JSON.parse(v.payload).value).sort(), ['one', 'two']);
      assert.equal((await listPendingSyncOps(two.db, two.owner)).length, 0);
    });
  });

  it('records a conflict detected by the server during push', async () => {
    await world(async ({ device }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('g1', 'base');
      await one.sync();
      await two.sync();
      await one.put('g1', 'one');
      await two.put('g1', 'two');
      const base = two.transport;
      two.transport = { ...base, push: async (r) => { await one.sync(); return base.push(r); } };
      assert.equal((await two.sync()).conflicts, 1);
      assert.equal((await two.ops())[0].last_error, 'revision_mismatch');
      assert.equal((await two.conflicts('g1')).length, 2);
    });
  });

  it('preserves an edit that races with a deletion', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('g1', 'base');
      await one.sync();
      await two.sync();
      await one.remove('g1');
      await two.put('g1', 'edited');
      await one.sync();
      await two.sync();
      assert.equal(server.entity(A, 'preview', 'game', 'g1')!.deleted, true);
      assert.equal(await two.get('g1'), 'edited');
      const versions = await two.conflicts('g1');
      assert.ok(versions.some((v) => v.origin === 'remote' && v.op_kind === 'delete'));
      assert.ok(versions.some((v) => v.origin === 'local' && v.payload.includes('edited')));
    });
  });

  it('does not delete a game edited elsewhere', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('g1', 'base');
      await one.sync();
      await two.sync();
      await one.put('g1', 'edited');
      await two.remove('g1');
      await one.sync();
      await two.sync();
      assert.equal(server.entity(A, 'preview', 'game', 'g1')!.deleted, false);
      assert.ok((await two.conflicts('g1')).some((v) => v.origin === 'remote' && v.payload.includes('edited')));
    });
  });

  it('resumes interrupted pagination from the durable cursor', async () => {
    await world(async ({ device }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await two.sync();
      for (let i = 0; i < 25; i++) await one.put(`g${i}`, 'x');
      await one.sync();
      const base = two.transport;
      let pages = 0;
      two.transport = {
        ...base,
        pull: (r) => {
          if (++pages === 2) throw new SyncTransportError('unavailable');
          return base.pull(r);
        },
      };
      await assert.rejects(two.sync({ pageSize: 10 }), code('unavailable'));
      assert.equal(Object.keys(await two.all()).length, 10);
      assert.match((await two.cursor())!, /\.10\.[0-9a-f]{16}$/);
      await two.reopen();
      two.transport = base;
      assert.equal((await two.sync({ pageSize: 10 })).pulled, 15);
      assert.equal(Object.keys(await two.all()).length, 25);
    });
  });

  it('does not advance the cursor when applying a page fails', async () => {
    await world(async ({ device }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await two.sync();
      await one.put('g1', 'x');
      await one.sync();
      const before = await two.cursor();
      const failing: SyncLocalAdapter = { ...adapter, apply: async () => { throw new Error('disk'); } };
      await assert.rejects(runSyncCycle({ db: two.db, ownerId: two.owner, transport: two.transport, adapter: failing, harness: true }), /disk/);
      assert.equal(await two.cursor(), before);
      assert.equal((await two.sync()).pulled, 1);
    });
  });

  it('reconciles an expired cursor', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('g1', 'x');
      await one.put('g2', 'y');
      await one.sync();
      await two.sync();
      await one.remove('g1');
      await one.sync();
      await one.sync();
      const space = server.space(A, 'preview')!;
      space.floor = space.head;
      space.floorAnchor = space.chain;
      const report = await two.sync();
      assert.equal(report.mode, 'expired');
      assert.deepEqual(await two.all(), { g2: 'y' });
      assert.equal(report.pushed, 0);
    });
  });

  it('reconciles a device absent for more than 180 days without reviving deletions', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      await one.sync();
      await one.put('gone', 'x');
      await one.put('edited', 'x');
      await one.put('kept', 'x');
      await one.sync();
      await two.sync();
      await two.put('edited', 'offline');
      await two.put('new', 'offline');
      await one.remove('gone');
      await one.remove('edited');
      await one.put('kept', 'later');
      await one.sync();
      await one.sync();
      for (let i = 0; i < 3; i++) {
        server.advanceDays(70);
        await one.sync();
      }
      server.compact();
      assert.equal(server.entity(A, 'preview', 'game', 'gone'), null);
      const report = await two.sync();
      assert.equal(report.mode, 'expired');
      assert.equal(report.pushed, 0);
      assert.equal(await two.get('gone'), null);
      assert.equal(await two.get('kept'), 'later');
      assert.equal(await two.get('edited'), 'offline');
      assert.equal(await two.get('new'), 'offline');
      assert.ok((await two.conflicts('edited')).length > 0);
      assert.ok((await two.conflicts('new')).length > 0);
      assert.deepEqual(server.entities(A, 'preview').map((e) => e.entityId), ['kept']);
    });
  });

  it('publishes existing local data on first connection', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.legacy('f1', 'folder', 'folder');
      await d.legacy('g1', 'x');
      const report = await d.sync();
      assert.equal(report.mode, 'initial');
      assert.equal(report.seeded, 2);
      assert.equal(report.pushed, 2);
      assert.deepEqual((await d.ops()).map((o) => o.entity_kind), ['folder', 'game']);
      assert.equal(server.entities(A, 'preview').length, 2);
    });
  });

  it('merges existing local data with a filled account entity by entity', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      await one.sync();
      await one.put('same', 'x');
      await one.put('diff', 'remote');
      await one.put('remote', 'r');
      await one.sync();
      const two = await device();
      await two.legacy('same', 'x');
      await two.legacy('diff', 'local');
      await two.legacy('local', 'l');
      const report = await two.sync();
      assert.equal(report.seeded, 1);
      assert.equal(report.conflicts, 1);
      assert.deepEqual(await two.all(), { same: 'x', diff: 'local', remote: 'r', local: 'l' });
      assert.equal(JSON.parse(server.entity(A, 'preview', 'game', 'diff')!.payload).value, 'remote');
    });
  });

  it('fills an empty local database without publishing anything', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      await one.sync();
      for (let i = 0; i < 15; i++) await one.put(`g${i}`, 'x');
      await one.sync();
      const two = await device();
      server.calls.length = 0;
      const report = await two.sync({ pageSize: 4 });
      assert.equal(report.pulled, 15);
      assert.equal(report.pushed, 0);
      assert.ok(!server.calls.includes('push'));
      assert.equal(server.space(A, 'preview')!.live, 15);
      assert.deepEqual(await two.all(), await one.all());
    });
  });

  it('restarts an interrupted first recovery', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      await one.sync();
      for (let i = 0; i < 6; i++) await one.put(`g${i}`, 'x');
      await one.sync();
      const two = await device();
      await two.legacy('mine', 'm');
      server.fault({ method: 'pull', when: 'before' });
      await assert.rejects(two.sync({ pageSize: 3 }), code('unavailable'));
      await two.reopen();
      const report = await two.sync({ pageSize: 3 });
      assert.equal(report.mode, 'initial');
      assert.equal(report.seeded, 1);
      assert.equal(Object.keys(await two.all()).length, 7);
    });
  });

  it('never infers deletions from missing local rows', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'x');
      await d.sync();
      await d.db.run('DELETE FROM harness_entities');
      assert.equal((await d.sync()).pushed, 0);
      assert.equal(server.entity(A, 'preview', 'game', 'g1')!.deleted, false);
    });
  });

  it('reconciles a restored backup toward the current account state', async () => {
    await world(async ({ device, server, dir }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'old');
      await d.put('g2', 'old');
      await d.sync();
      await d.sync();
      await d.put('g3', 'backup-only');
      await d.db.close();
      const backup = join(dir, 'backup.db');
      await copyFile(d.path, backup);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      await d.put('g1', 'new');
      await d.remove('g2');
      await d.sync();
      await d.sync();
      const head = server.space(A, 'preview')!.head;

      const preserved = await captureSyncStateBeforeRestore(d.db);
      await d.db.close();
      await copyFile(backup, d.path);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      await reconcileSyncStateAfterRestore(d.db, preserved);
      assert.equal(await readSyncMeta(d.db, 'restore_epoch'), '1');

      const report = await d.sync();
      assert.equal(report.mode, 'restore');
      assert.equal(report.pushed, 0);
      assert.equal(server.space(A, 'preview')!.head, head);
      assert.equal(await d.get('g1'), 'new');
      assert.equal(await d.get('g2'), null);
      assert.equal(await d.get('g3'), 'backup-only');
    });
  });

  it('holds an unconfirmed sent operation after a restore', async () => {
    await world(async ({ device, server, dir }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'x');
      server.fault({ method: 'push', when: 'before' });
      await assert.rejects(d.sync(), code('unavailable'));
      await d.db.close();
      const backup = join(dir, 'backup.db');
      await copyFile(d.path, backup);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      const preserved = await captureSyncStateBeforeRestore(d.db);
      await d.db.close();
      await copyFile(backup, d.path);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      await reconcileSyncStateAfterRestore(d.db, preserved);
      const report = await d.sync();
      assert.equal(report.pushed, 0);
      assert.equal((await d.ops())[0].status, 'conflict');
      assert.equal(server.entities(A, 'preview').length, 0);
    });
  });

  it('isolates two accounts through the protocol', async () => {
    await world(async ({ device, server }) => {
      const a = await device(A);
      const b = await device(B);
      await a.sync();
      await a.put('g1', 'secret');
      await a.sync();
      await b.sync();
      assert.deepEqual(await b.all(), {});
      b.transport = server.transport(A);
      await assert.rejects(b.sync(), code('owner_mismatch'));
      assert.deepEqual(await b.all(), {});
    });
  });

  it('isolates Preview and Dev through the protocol', async () => {
    const previous = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
    try {
      await world(async ({ device, server }) => {
        const preview = await device();
        await preview.sync();
        await preview.put('g1', 'preview');
        await preview.sync();
        process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'dev';
        await assert.rejects(preview.sync(), /app_mismatch/);
        const dev = await device();
        await dev.sync();
        assert.deepEqual(await dev.all(), {});
        await dev.put('g1', 'dev');
        await dev.sync();
        assert.equal(JSON.parse(server.entity(A, 'preview', 'game', 'g1')!.payload).value, 'preview');
        assert.equal(JSON.parse(server.entity(A, 'dev', 'game', 'g1')!.payload).value, 'dev');
        await assertSyncFoundationScope(dev.db, dev.owner);
        await dev.db.close();
        dev.db = NodeOpeningsSqlDatabase.open(preview.path);
        if (previous === undefined) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
        else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previous;
      });
    } finally {
      if (previous === undefined) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
      else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previous;
    }
  });

  it('serializes concurrent cycles of one database', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await d.put('g1', 'x');
      const reports = await Promise.all([d.sync(), d.sync()]);
      assert.equal(reports[0].pushed + reports[1].pushed, 1);
      assert.equal(server.space(A, 'preview')!.head, 1);
    });
  });
});

describe('Lot 05C transport', () => {
  it('maps RPC calls and errors', async () => {
    const names: string[] = [];
    const t = createRpcSyncTransport(async (name) => {
      names.push(name);
      return { data: {}, error: null };
    });
    for (const method of Object.keys(SYNC_RPC) as Array<keyof SyncTransport>) await t[method]({} as never);
    assert.deepEqual(names, Object.values(SYNC_RPC));
    assert.equal(syncErrorFromRpc({ message: 'anychess_sync:cursor_expired' }).code, 'cursor_expired');
    assert.equal(syncErrorDisposition(syncErrorFromRpc({ status: 401 }).code), 'refresh_session');
    assert.equal(syncRetryDelayMs(1, syncErrorFromRpc({ status: 429, retryAfterSeconds: 300 })), 300_000);
    assert.equal(syncRetryDelayMs(1, syncErrorFromRpc({ status: 429 })), 5_000);
    assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => syncRetryDelayMs(n)), [2000, 8000, 30000, 120000, 900000, 900000]);
    const down = createRpcSyncTransport(async () => { throw new TypeError('fetch failed'); });
    await assert.rejects(down.open({} as never), code('unavailable'));
  });

  it('bounds batches by count and bytes', () => {
    const op = (i: number, size: number): RemoteOp => ({
      opId: `o${i}`, seq: i + 1, entityKind: 'game', entityId: `g${i}`, kind: 'upsert', baseRevision: 0,
      payloadVersion: 1, payload: 'x'.repeat(size), digest: '0'.repeat(64),
    });
    assert.deepEqual(batchRemoteOps(Array.from({ length: 120 }, (_, i) => op(i, 10))).map((b) => b.length), [50, 50, 20]);
    assert.equal(batchRemoteOps(Array.from({ length: 5 }, (_, i) => op(i, SYNC_LIMITS.payloadBytes))).length, 5);
  });

  it('declares every RPC in the unapplied SQL proposal', () => {
    const sql = readFileSync(join(fileURLToPath(import.meta.url), '..', '../../../../../docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql'), 'utf8');
    const v2 = readFileSync(join(fileURLToPath(import.meta.url), '..', '../../../../../docs/0.1.0/lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql'), 'utf8');
    for (const name of Object.values(SYNC_RPC)) assert.ok((sql + v2).includes(`function public.${name}(`), name);
    assert.ok(!/user_documents|library_sync_events/.test(sql));
  });
});

async function rawPut(d: Device, kind: SyncEntityKind, id: string, payload: string, opKind: 'create' | 'update' | 'delete' = 'create', parentId?: string) {
  await d.db.withTransaction(async (tx) => {
    if (opKind === 'delete') await tx.run('DELETE FROM harness_entities WHERE kind = ? AND id = ?', [kind, id]);
    else await tx.run('INSERT OR REPLACE INTO harness_entities VALUES (?, ?, ?)', [kind, id, payload]);
    await recordSyncMutation(tx, { ownerId: d.owner, entityKind: kind, entityId: id, opKind, localRevision: 1, payload, parentId });
  });
}

const invalid = (detail?: string) => (error: unknown) =>
  error instanceof InvalidSyncResponse && (detail === undefined || error.detail === detail);

describe('Lot 05C hardening: remote continuity', () => {
  it('keeps local data when the remote space is reset', async () => {
    await world(async ({ device }) => {
      const d = await device();
      await d.put('g1', 'x');
      await d.sync();
      const fresh = new MemorySyncServer();
      d.transport = fresh.transport(A);
      const report = await d.sync();
      assert.equal(report.mode, 'discontinuity');
      assert.equal(report.conflicts, 1);
      assert.equal(report.pushed, 0);
      assert.equal(await d.get('g1'), 'x');
      assert.equal(fresh.entities(A, 'preview').length, 0);
      assert.equal((await d.conflicts('g1'))[0].reason, 'remote_discontinuity');
      await d.sync();
      assert.equal(await d.get('g1'), 'x');
    });
  });

  it('keeps local data when the server is restored to an earlier state', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.put('g1', 'one');
      await d.sync();
      const copy = server.backup();
      await d.put('g1', 'two');
      await d.put('g2', 'new');
      await d.sync();
      server.restore(copy);
      const report = await d.sync();
      assert.equal(report.mode, 'discontinuity');
      assert.equal(report.pushed, 0);
      assert.deepEqual(await d.all(), { g1: 'two', g2: 'new' });
      assert.equal((await d.conflicts('g1')).length, 2);
      assert.equal((await d.conflicts('g2')).length, 1);
    });
  });

  it('detects a restored server that has already moved past the local cursor', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      const other = await device();
      await d.put('g1', 'one');
      await d.sync();
      await other.sync();
      const copy = server.backup();
      await d.put('g2', 'mine');
      await d.sync();
      server.restore(copy);
      for (let i = 0; i < 3; i++) await other.put(`o${i}`, 'theirs');
      await other.sync();
      assert.ok(server.space(A, 'preview')!.head > 2);
      const report = await d.sync();
      assert.equal(report.mode, 'discontinuity');
      assert.equal(await d.get('g2'), 'mine');
      assert.equal(await d.get('o0'), 'theirs');
    });
  });

  it('holds pending operations across a discontinuity', async () => {
    await world(async ({ device }) => {
      const d = await device();
      await d.put('g1', 'x');
      await d.sync();
      await d.put('g2', 'pending');
      const fresh = new MemorySyncServer();
      d.transport = fresh.transport(A);
      await d.sync();
      assert.equal(fresh.entities(A, 'preview').length, 0);
      assert.equal((await d.ops()).at(-1)!.status, 'conflict');
      assert.equal(await d.get('g2'), 'pending');
    });
  });

  it('stays conservative when a discontinuity reconciliation is interrupted', async () => {
    await world(async ({ device }) => {
      const d = await device();
      await d.put('g1', 'x');
      await d.sync();
      const fresh = new MemorySyncServer();
      d.transport = fresh.transport(A);
      fresh.fault({ method: 'snapshot', when: 'before' });
      await assert.rejects(d.sync(), code('unavailable'));
      await d.reopen();
      assert.equal((await d.sync()).mode, 'discontinuity');
      assert.equal(await d.get('g1'), 'x');
    });
  });

  it('does not delete absent entities when no tombstone was compacted', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.put('g1', 'x');
      await d.put('g2', 'y');
      await d.sync();
      server.space(A, 'preview')!.entities.delete('game\ng1');
      server.advanceDays(181);
      const report = await d.sync();
      assert.equal(report.mode, 'expired');
      assert.equal(await d.get('g1'), 'x');
      assert.equal((await d.conflicts('g1'))[0].reason, 'absent_remotely');
    });
  });

  it('refuses a mass disappearance even after compaction', async () => {
    await world(async ({ device, server }) => {
      const one = await device();
      const two = await device();
      for (let i = 0; i < 25; i++) await one.put(`g${i}`, 'x');
      await one.sync();
      await two.sync();
      for (let i = 0; i < 25; i++) await one.remove(`g${i}`);
      await one.sync({ confirmMassDelete: true });
      for (let i = 0; i < 3; i++) {
        server.advanceDays(70);
        await one.sync();
      }
      server.compact();
      await two.sync();
      assert.equal(Object.keys((await two.all())).length, 25);
      assert.equal((await two.conflicts('g0'))[0].reason, 'mass_absence');
    });
  });

  it('waits for explicit consent before the first publication', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.legacy('g1', 'x');
      const report = await d.sync({ initialPublication: undefined });
      assert.equal(report.awaitingConfirmation, 1);
      assert.equal(server.entities(A, 'preview').length, 0);
      assert.equal((await d.sync({ initialPublication: undefined })).awaitingConfirmation, 1);
      assert.equal((await d.sync()).seeded, 1);
      assert.equal(server.entities(A, 'preview').length, 1);
    });
  });
});

describe('Lot 05C hardening: unpublishable operations', () => {
  it('isolates an oversized operation and publishes the others', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await rawPut(d, 'game', 'big', 'a'.repeat(2_200_000));
      await d.put('ok', 'fine');
      const report = await d.sync();
      assert.equal(report.rejected, 1);
      assert.equal(report.pushed, 1);
      await d.sync();
      await d.sync();
      assert.ok(server.entity(A, 'preview', 'game', 'ok'));
      assert.equal((await adapter.read(d.db, 'game', 'big'))!.payload.length, 2_200_000);
      const [iso] = await listIsolatedSyncOps(d.db, d.owner);
      assert.deepEqual([iso.entityId, iso.code, iso.bytes], ['big', 'payload_too_large', 2_200_000]);

      await assert.rejects(recoverIsolatedSyncEntity(d.db, d.owner, 'game', 'big', 'a'.repeat(2_000_000), 1, LEGACY_05C_ENTITY_KINDS), /payload_too_large/);
      const fixed = JSON.stringify({ id: 'big', value: 'fixed' });
      await d.db.run("UPDATE harness_entities SET payload = ? WHERE id = 'big'", [fixed]);
      await recoverIsolatedSyncEntity(d.db, d.owner, 'game', 'big', fixed, 1, LEGACY_05C_ENTITY_KINDS);
      assert.equal((await d.sync()).pushed, 1);
      assert.equal(server.entity(A, 'preview', 'game', 'big')!.payload, fixed);
    });
  });

  it('measures limits in UTF-8 bytes', async () => {
    const max = SYNC_LIMITS.payloadBytes;
    const make = async (payload: string): Promise<RemoteOp> => ({
      opId: 'o', seq: 1, entityKind: 'game', entityId: 'g', kind: 'upsert', baseRevision: 0, payloadVersion: 1,
      payload, digest: await syncPayloadDigest(payload),
    });
    assert.equal(validateRemoteOp(await make('a'.repeat(max)), LEGACY_05C_ENTITY_KINDS), null);
    assert.equal(validateRemoteOp(await make('a'.repeat(max + 1)), LEGACY_05C_ENTITY_KINDS), 'payload_too_large');
    assert.equal(validateRemoteOp(await make('é'.repeat(max / 2)), LEGACY_05C_ENTITY_KINDS), null);
    assert.equal(validateRemoteOp(await make('é'.repeat(max / 2) + 'a')), 'payload_too_large');
    assert.equal(validateRemoteOp(await make('♔'.repeat(Math.floor(max / 3))), LEGACY_05C_ENTITY_KINDS), null);
    assert.equal(validateRemoteOp(await make('♔'.repeat(Math.floor(max / 3) + 1)), LEGACY_05C_ENTITY_KINDS), 'payload_too_large');
    assert.equal(validateRemoteOp(await make('😀'.repeat(max / 4)), LEGACY_05C_ENTITY_KINDS), null);
    assert.equal(validateRemoteOp(await make('\ud800')), 'invalid_op');
    assert.equal(validateRemoteOp(await make('a\u0000b')), 'invalid_op');

    const half = SYNC_LIMITS.pushBytes / 2 - SYNC_LIMITS.opOverheadBytes;
    const a = await make('a'.repeat(half));
    assert.equal(batchRemoteOps([a, { ...a, opId: 'p' }]).length, 1);
    assert.equal(batchRemoteOps([a, await make('a'.repeat(half + 1))]).length, 2);

    const server = new MemorySyncServer();
    const r = await raw(server);
    const json = JSON.stringify({ id: 'g', comment: 'Échec « mat » ♚ 😀\n"quoted" \\ ' });
    assert.ok(utf8Length(json) > json.length);
    const op = { ...(await make(json)), opId: 'json' };
    assert.equal((await r.push(op))[0].outcome, 'applied');
    assert.equal(server.entity(A, 'preview', 'game', 'g')!.payload, json);
    const edge = { ...(await make('é'.repeat(max / 2))), opId: 'edge', entityId: 'edge' };
    assert.equal((await r.push(edge))[0].outcome, 'applied');
  });

  it('splits a batch the server finds too large', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      for (let i = 0; i < 4; i++) await d.put(`g${i}`, 'x');
      const base = d.transport;
      d.transport = {
        ...base,
        push: (r) => {
          if (r.ops.length > 1 || r.ops[0].entityId === 'g2') throw new SyncTransportError('batch_too_large');
          return base.push(r);
        },
      };
      const report = await d.sync();
      assert.equal(report.pushed, 3);
      assert.equal(report.rejected, 1);
      assert.equal(server.entities(A, 'preview').length, 3);
    });
  });

  it('isolates a corrupted outbox row', async () => {
    await world(async ({ device }) => {
      const d = await device();
      await d.sync();
      await d.put('bad', 'x');
      await d.put('good', 'y');
      await d.db.run("UPDATE sync_outbox SET payload = '{}' WHERE entity_id = 'bad'");
      const report = await d.sync();
      assert.equal(report.pushed, 1);
      assert.equal((await listIsolatedSyncOps(d.db, d.owner))[0].code, 'digest_mismatch');
    });
  });
});

describe('Lot 05C hardening: remote quota', () => {
  it('lets a deletion free space for a deferred creation', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.put('old', 'x'.repeat(100));
      await d.sync();
      server.quotaBytes = server.space(A, 'preview')!.bytes + 10;
      await d.put('new', 'y'.repeat(80));
      await d.remove('old');
      const report = await d.sync();
      assert.equal(report.pushed, 2);
      assert.equal(report.deferred, 0);
      assert.ok(server.entity(A, 'preview', 'game', 'new'));
      assert.equal(server.entity(A, 'preview', 'game', 'old')!.deleted, true);
    });
  });

  it('defers only what does not fit and resumes later', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.put('a', 'x'.repeat(100));
      await d.put('b', 'x');
      await d.sync();
      server.quotaBytes = server.space(A, 'preview')!.bytes + 20;
      await d.put('big', 'y'.repeat(500));
      await d.put('b', 'z');
      await d.put('a', 'x');
      const report = await d.sync();
      assert.equal(report.pushed, 2);
      assert.equal(report.deferred, 1);
      const big = (await d.ops()).find((o) => o.entity_id === 'big')!;
      assert.equal(big.status, 'retry');
      assert.equal(big.last_error, 'quota_exceeded');
      assert.equal((await d.sync()).deferred, 1);
      server.quotaBytes = SYNC_LIMITS.spaceBytes;
      assert.equal((await d.sync()).pushed, 1);
      assert.equal((await d.ops()).find((o) => o.entity_id === 'big')!.op_id, big.op_id);
    });
  });

  it('uses space freed by a smaller payload', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.put('a', 'x'.repeat(300));
      await d.sync();
      server.quotaBytes = server.space(A, 'preview')!.bytes;
      await d.put('b', 'y'.repeat(100));
      await d.put('a', 'x');
      assert.equal((await d.sync()).pushed, 2);
    });
  });

  it('keeps children behind a deferred parent', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      server.quotaBytes = 200;
      await rawPut(d, 'folder', 'f1', JSON.stringify({ id: 'f1', name: 'n'.repeat(300), parentId: null }));
      await rawPut(d, 'game', 'g1', JSON.stringify({ id: 'g1', folderId: 'f1' }));
      await rawPut(d, 'annotation', 'g1:1', JSON.stringify({ gameId: 'g1', ply: 1, comment: 'c' }));
      await d.put('free', 'x');
      const report = await d.sync();
      assert.equal(report.pushed, 1);
      assert.equal(report.deferred, 1);
      assert.equal(report.waiting, 2);
      assert.deepEqual(server.entities(A, 'preview').map((e) => e.entityId), ['free']);
      server.quotaBytes = SYNC_LIMITS.spaceBytes;
      assert.equal((await d.sync()).pushed, 3);
      const seq = (k: string, id: string) => server.entity(A, 'preview', k, id)!.changeSeq;
      assert.ok(seq('folder', 'f1') < seq('game', 'g1') && seq('game', 'g1') < seq('annotation', 'g1:1'));
    });
  });

  it('publishes a parent before a child recorded earlier', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.sync();
      await rawPut(d, 'game', 'g1', JSON.stringify({ id: 'g1', folderId: 'f1' }));
      await rawPut(d, 'folder', 'f1', JSON.stringify({ id: 'f1', name: 'f', parentId: null }));
      assert.equal((await d.sync()).pushed, 2);
      assert.ok(server.entity(A, 'preview', 'folder', 'f1')!.changeSeq < server.entity(A, 'preview', 'game', 'g1')!.changeSeq);
    });
  });

  it('deletes children before their parent', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await rawPut(d, 'folder', 'f1', JSON.stringify({ id: 'f1', name: 'f', parentId: null }));
      await rawPut(d, 'game', 'g1', JSON.stringify({ id: 'g1', folderId: 'f1' }));
      await d.sync();
      await rawPut(d, 'folder', 'f1', JSON.stringify({ id: 'f1', deleted: true }), 'delete');
      await rawPut(d, 'game', 'g1', JSON.stringify({ id: 'g1', deleted: true }), 'delete', 'f1');
      assert.equal((await d.sync()).pushed, 2);
      assert.ok(server.entity(A, 'preview', 'game', 'g1')!.changeSeq < server.entity(A, 'preview', 'folder', 'f1')!.changeSeq);
    });
  });
});

describe('Lot 05C hardening: response validation', () => {
  async function pair(w: World) {
    const a = await w.device();
    const b = await w.device();
    await a.put('g1', 'old');
    await a.put('g2', 'old');
    await a.sync();
    await b.sync();
    await b.put('g1', 'new');
    await b.put('g2', 'new');
    await b.sync();
    return a;
  }

  it('rejects an empty pull page with an advanced cursor', async () => {
    await world(async (w) => {
      const a = await pair(w);
      const base = a.transport;
      const before = await a.cursor();
      a.transport = { ...base, pull: async (r) => ({ ...(await base.pull(r)), entities: [] }) };
      await assert.rejects(a.sync(), invalid('page_count'));
      assert.equal(await a.cursor(), before);
      a.transport = base;
      await a.sync();
      assert.equal(await a.get('g1'), 'new');
    });
  });

  it('detects and repairs an entity omitted inside a page', async () => {
    await world(async (w) => {
      const a = await pair(w);
      const base = a.transport;
      a.transport = { ...base, pull: async (r) => { const p = await base.pull(r); return { ...p, entities: p.entities.slice(1) }; } };
      await assert.rejects(a.sync(), invalid('page_count'));
      a.transport = base;
      await a.sync();
      assert.deepEqual(await a.all(), { g1: 'new', g2: 'new' });
    });
  });

  it('rejects malformed responses of every call', async () => {
    await world(async (w) => {
      const a = await pair(w);
      const base = a.transport;
      const cases: Array<Partial<SyncTransport>> = [
        { open: async (r) => ({ ...(await base.open(r)), state: 'ready', mode: 'initial' }) },
        { open: async (r) => ({ ...(await base.open(r)), head: 'nope' }) },
        { pull: async (r) => { const p = await base.pull(r); return { ...p, entities: [...p.entities].reverse() }; } },
        { pull: async (r) => { const p = await base.pull(r); return { ...p, entities: [p.entities[0], p.entities[0]] }; } },
        { pull: async (r) => { const p = await base.pull(r); return { ...p, entities: p.entities.map((e) => ({ ...e, payload: '{}' })) }; } },
        { pull: async (r) => ({ ...(await base.pull(r)), entities: [], hasMore: true, cursor: r.cursor }) },
      ];
      for (const c of cases) {
        a.transport = { ...base, ...c };
        await assert.rejects(a.sync(), invalid());
      }
      a.transport = base;
      await a.sync();
      await a.put('g3', 'x');
      a.transport = { ...base, push: async (r) => { const p = await base.push(r); return { ...p, results: p.results.map((x) => ({ ...x, revision: 9 })) }; } };
      await assert.rejects(a.sync(), invalid('result_revision'));
      a.transport = { ...base, lookup: async () => ({ results: [] }) };
      await assert.rejects(a.sync(), invalid('lookup'));
      a.transport = base;
      assert.equal((await a.sync()).pushed, 1);

      const c = await w.device();
      const cb = c.transport;
      c.transport = { ...cb, snapshot: async (r) => ({ ...(await cb.snapshot(r)), entities: [], nextPage: null }) };
      await assert.rejects(c.sync(), invalid('page_count'));
      c.transport = { ...cb, completeReconcile: async (r) => ({ ...(await cb.completeReconcile(r)), generation: r.generation + 1 }) };
      await assert.rejects(c.sync(), invalid('complete'));
      c.transport = cb;
      await c.sync();
      assert.deepEqual(await c.all(), await a.all());
    });
  });

  it('keeps the cursor when local storage is full', async () => {
    await world(async (w) => {
      const a = await pair(w);
      const before = await a.cursor();
      const full: SyncLocalAdapter = { ...adapter, apply: async () => { throw new Error('database or disk is full'); } };
      await assert.rejects(runSyncCycle({ db: a.db, ownerId: a.owner, transport: a.transport, adapter: full, harness: true }), /storage_full/);
      assert.equal(await a.cursor(), before);
      await a.sync();
      assert.equal(await a.get('g2'), 'new');
    });
  });

  it('converges under concurrent installations', async () => {
    await world(async ({ device }) => {
      const devices = [await device(), await device(), await device()];
      await Promise.all(devices.map((d) => d.sync()));
      for (const [n, d] of devices.entries()) for (let i = 0; i < 10; i++) await d.put(`d${n}-${i}`, 'x');
      await Promise.all(devices.map((d) => d.sync()));
      await Promise.all(devices.map((d) => d.sync()));
      const first = await devices[0].all();
      assert.equal(Object.keys(first).length, 30);
      for (const d of devices) assert.deepEqual(await d.all(), first);
    });
  });
});

const folder = (id: string, parentId: string | null = null) => JSON.stringify({ id, name: id, parentId });
const game = (id: string, folderId: string | null) => JSON.stringify({ id, folderId });
const note = (gameId: string, ply = 1) => JSON.stringify({ gameId, ply, comment: 'c' });
const gone = (id: string) => JSON.stringify({ id, deleted: true });
const ask = { initialPublication: undefined };

describe('Lot 05C second pass: publication consent', () => {
  it('does not treat an edit or a restart as consent', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.legacy('g', 'existing');
      assert.equal(await readPublicationConsent(d.db, d.owner), 'not_requested');
      const first = await d.sync(ask);
      assert.equal(first.awaitingConfirmation, 1);
      assert.equal(first.consent, 'pending');
      await d.put('g', 'edited');
      const second = await d.sync(ask);
      assert.equal(second.pushed, 0);
      assert.equal(second.awaitingConfirmation, 1);
      await d.reopen();
      const third = await runSyncCycle({ db: d.db, ownerId: d.owner, transport: d.transport, adapter, harness: true });
      assert.equal(third.pushed, 0);
      assert.equal(third.consent, 'pending');
      assert.equal(server.entities(A, 'preview').length, 0);
    });
  });

  it('keeps consent pending through creations, deletions and network loss', async () => {
    await world(async ({ device, server }) => {
      const other = await device();
      await other.put('remote', 'r');
      await other.sync();
      const d = await device();
      await d.legacy('a', 'x');
      await d.legacy('b', 'y');
      await d.sync(ask);
      await d.put('c', 'z');
      await d.remove('a');
      await d.remove('b');
      await d.remove('c');
      server.fault({ method: 'open', when: 'before' });
      await assert.rejects(d.sync(ask), code('unavailable'));
      const report = await d.sync(ask);
      assert.equal(report.consent, 'pending');
      assert.equal(report.pushed, 0);
      assert.deepEqual(server.entities(A, 'preview').map((e) => e.entityId), ['remote']);
    });
  });

  it('remembers a deferral and resumes an interrupted granted publication', async () => {
    await world(async ({ device, server }) => {
      const d = await device();
      await d.legacy('a', 'x');
      await d.sync(ask);
      assert.equal((await d.sync({ initialPublication: 'defer' })).consent, 'deferred');
      await d.reopen();
      assert.equal((await d.sync(ask)).consent, 'deferred');
      await decidePublicationConsent(d.db, d.owner, 'grant');
      server.fault({ method: 'push', when: 'before' });
      await assert.rejects(d.sync(ask), code('unavailable'));
      assert.equal(await readPublicationConsent(d.db, d.owner), 'granted');
      await d.reopen();
      const report = await d.sync(ask);
      assert.equal(report.pushed, 1);
      assert.equal(report.consent, 'completed');
    });
  });

  it('scopes consent to one account and invalidates it after a restore', async () => {
    await world(async ({ device, server }) => {
      const a = await device(A);
      const b = await device(B);
      await a.legacy('x', '1');
      await b.legacy('y', '2');
      await a.sync();
      assert.equal((await b.sync(ask)).consent, 'pending');
      assert.equal(server.entities(B, 'preview').length, 0);
      const copied = await readSyncMeta(a.db, 'remote_consent');
      await b.db.run("UPDATE sync_meta SET value = ? WHERE key = 'remote_consent'", [copied]);
      assert.equal(await readPublicationConsent(b.db, b.owner), 'not_requested');
      await a.db.run("INSERT OR REPLACE INTO sync_meta VALUES ('restore_epoch', '1')");
      assert.equal(await readPublicationConsent(a.db, a.owner), 'not_requested');
    });
  });

  it('needs no consent for an empty library', async () => {
    await world(async ({ device }) => {
      const d = await device();
      assert.equal((await d.sync(ask)).consent, 'completed');
      await d.put('g', 'x');
      assert.equal((await d.sync(ask)).pushed, 1);
    });
  });
});

describe('Lot 05C second pass: references between devices', () => {
  async function shared(w: World) {
    const a = await w.device();
    const b = await w.device();
    await rawPut(a, 'folder', 'f', folder('f'));
    await rawPut(a, 'folder', 'h', folder('h'));
    await rawPut(a, 'game', 'm', game('m', 'h'));
    await a.sync();
    await b.sync();
    return { a, b };
  }
  const lastError = async (d: Device, id: string) => (await d.ops()).filter((o) => o.entity_id === id).at(-1)!.last_error;

  it('refuses a new game in a folder deleted elsewhere', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', gone('f'), 'delete');
      await rawPut(b, 'game', 'g', game('g', 'f'));
      await a.sync();
      assert.equal((await b.sync()).conflicts, 1);
      assert.equal(await lastError(b, 'g'), 'parent_deleted');
      assert.ok(await adapter.read(b.db, 'game', 'g'));
      assert.equal(w.server.entity(A, 'preview', 'game', 'g'), null);
    });
  });

  it('refuses to delete a folder that received a game elsewhere', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', gone('f'), 'delete');
      await rawPut(b, 'game', 'g', game('g', 'f'));
      await b.sync();
      assert.equal((await a.sync()).conflicts, 1);
      assert.equal(await lastError(a, 'f'), 'has_children');
      assert.equal(w.server.entity(A, 'preview', 'folder', 'f')!.deleted, false);
    });
  });

  it('covers moves, subfolders, annotations and missing parents', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', gone('f'), 'delete');
      await rawPut(a, 'game', 'm', gone('m'), 'delete', 'h');
      await rawPut(b, 'folder', 'sub', folder('sub', 'f'));
      await rawPut(b, 'annotation', 'm:1', note('m'));
      await rawPut(b, 'game', 'lost', game('lost', 'nowhere'));
      await a.sync();
      await b.sync();
      assert.equal(await lastError(b, 'sub'), 'parent_deleted');
      assert.equal(await lastError(b, 'm:1'), 'parent_deleted');
      assert.equal(await lastError(b, 'lost'), 'parent_missing');
      assert.ok(await adapter.read(b.db, 'annotation', 'm:1'));
    });
  });

  it('refuses moving a game into a deleted folder', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', gone('f'), 'delete');
      await rawPut(b, 'game', 'm', game('m', 'f'), 'update');
      await a.sync();
      await b.sync();
      assert.equal(await lastError(b, 'm'), 'parent_deleted');
      assert.equal(JSON.parse(w.server.entity(A, 'preview', 'game', 'm')!.payload).folderId, 'h');
    });
  });

  it('refuses folder cycles', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', folder('f', 'h'), 'update');
      await rawPut(b, 'folder', 'h', folder('h', 'f'), 'update');
      await a.sync();
      await b.sync();
      assert.equal(await lastError(b, 'h'), 'reference_cycle');
      await rawPut(a, 'folder', 'self', folder('self', 'self'));
      await a.sync();
      assert.equal(await lastError(a, 'self'), 'reference_cycle');
    });
  });

  it('accepts concurrent deletions of the same folder', async () => {
    await world(async (w) => {
      const { a, b } = await shared(w);
      await rawPut(a, 'folder', 'f', gone('f'), 'delete');
      await rawPut(b, 'folder', 'f', gone('f'), 'delete');
      await a.sync();
      assert.equal((await b.sync()).conflicts, 0);
    });
  });

  it('holds children of a conflicted parent', async () => {
    await world(async (w) => {
      const { b } = await shared(w);
      await rawPut(b, 'folder', 'bad', folder('bad', 'nowhere'));
      await rawPut(b, 'game', 'child', game('child', 'bad'));
      const report = await b.sync();
      assert.equal(report.conflicts, 1);
      assert.equal(report.waiting, 1);
      assert.equal(w.server.entity(A, 'preview', 'game', 'child'), null);
    });
  });

  it('restores an old hierarchy toward the current one', async () => {
    await world(async (w) => {
      const { a } = await shared(w);
      await a.db.close();
      const backup = join(w.dir, 'old.db');
      await copyFile(a.path, backup);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await rawPut(a, 'game', 'm', gone('m'), 'delete', 'h');
      await rawPut(a, 'folder', 'h', gone('h'), 'delete');
      await a.sync();
      const preserved = await captureSyncStateBeforeRestore(a.db);
      await a.db.close();
      await copyFile(backup, a.path);
      a.db = NodeOpeningsSqlDatabase.open(a.path);
      await reconcileSyncStateAfterRestore(a.db, preserved);
      const report = await a.sync(ask);
      assert.equal(report.mode, 'restore');
      assert.equal(report.pushed, 0);
      assert.equal(await adapter.read(a.db, 'game', 'm'), null);
      assert.equal(await adapter.read(a.db, 'folder', 'h'), null);
    });
  });
});

describe('Lot 05C second pass: verification with conflicts', () => {
  it('detects an omitted entity while another entity is in conflict', async () => {
    await world(async ({ device }) => {
      const a = await device();
      const b = await device();
      for (const id of ['a', 'b', 'c']) await a.put(id, 'v1');
      await a.sync();
      await b.sync();
      await a.put('c', 'mine');
      for (const id of ['a', 'b', 'c']) await b.put(id, 'v2');
      await b.sync();
      const base = a.transport;
      a.transport = { ...base, pull: async (r) => { const p = await base.pull(r); return { ...p, entities: p.entities.slice(1) }; } };
      await assert.rejects(a.sync(), invalid('page_count'));
      a.transport = base;
      await a.reopen();
      for (let i = 0; i < 3; i++) assert.equal((await a.sync()).verification, 'pages');
      assert.equal(await a.get('a'), 'v2');
      assert.equal(await a.get('b'), 'v2');
      assert.equal((await a.conflicts('c')).length, 2);
    });
  });

  it('rejects a substituted entity and reports a complete verification', async () => {
    await world(async ({ device }) => {
      const a = await device();
      const b = await device();
      await a.put('a', 'v1');
      await a.sync();
      assert.equal((await b.sync()).verification, 'complete');
      await a.put('a', 'v2');
      await a.sync();
      const base = b.transport;
      b.transport = { ...base, pull: async (r) => { const p = await base.pull(r); return { ...p, entities: p.entities.map((e) => ({ ...e, revision: e.revision + 1 })) }; } };
      await assert.rejects(b.sync(), invalid('page_hash'));
      b.transport = { ...base, pull: async (r) => ({ ...(await base.pull(r)), stateHash: '000000000000' }) };
      await assert.rejects(b.sync(), invalid('state_hash'));
      b.transport = base;
      assert.equal((await b.sync()).mode, 'expired');
    });
  });

  it('combines quota, dependencies and several accounts', async () => {
    await world(async ({ device, server }) => {
      const one = await device(A);
      const two = await device(A);
      const other = await device(B);
      await one.sync();
      await two.sync();
      await other.sync();
      server.quotaBytes = 150;
      await rawPut(one, 'folder', 'f', JSON.stringify({ id: 'f', name: 'x'.repeat(200), parentId: null }));
      await rawPut(one, 'game', 'g', game('g', 'f'));
      await rawPut(other, 'folder', 'f', folder('f'));
      const [r1, r2] = await Promise.all([one.sync(), other.sync()]);
      assert.equal(r1.deferred, 1);
      assert.equal(r1.waiting, 1);
      assert.equal(r2.pushed, 1);
      server.quotaBytes = SYNC_LIMITS.spaceBytes;
      await one.sync();
      await two.sync();
      assert.ok(await adapter.read(two.db, 'game', 'g'));
      assert.equal(await adapter.read(other.db, 'game', 'g'), null);
    });
  });

  it('stays conservative when a local restore meets a reset server', async () => {
    await world(async ({ device, dir }) => {
      const d = await device();
      await d.put('g', 'x');
      await d.sync();
      await d.db.close();
      const backup = join(dir, 'b.db');
      await copyFile(d.path, backup);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      const preserved = await captureSyncStateBeforeRestore(d.db);
      await d.db.close();
      await copyFile(backup, d.path);
      d.db = NodeOpeningsSqlDatabase.open(d.path);
      await reconcileSyncStateAfterRestore(d.db, preserved);
      d.transport = new MemorySyncServer().transport(A);
      assert.equal((await d.sync(ask)).mode, 'discontinuity');
      assert.equal(await d.get('g'), 'x');
    });
  });
});

describe('Lot 05C final pass: consent changes during a cycle', () => {
  async function library(w: World, count = 51) {
    const d = await w.device();
    for (let i = 0; i < count; i++) await d.legacy(`g${String(i).padStart(3, '0')}`, 'x');
    return d;
  }

  it('stops after the batch in flight when publication is deferred', async () => {
    await world(async (w) => {
      const d = await library(w);
      const base = d.transport;
      const sizes: number[] = [];
      d.transport = {
        ...base,
        push: async (r) => {
          sizes.push(r.ops.length);
          const response = await base.push(r);
          assert.equal(await decidePublicationConsent(d.db, d.owner, 'defer'), 'deferred');
          return response;
        },
      };
      const report = await d.sync();
      assert.deepEqual(sizes, [50]);
      assert.equal(report.pushed, 50);
      assert.equal(report.consent, 'deferred');
      assert.equal(report.awaitingConfirmation, 1);
      assert.equal(await readPublicationConsent(d.db, d.owner), 'deferred');
      const acked = (await d.ops()).filter((o) => o.status === 'acked');
      assert.equal(acked.length, 50);

      d.transport = base;
      await d.reopen();
      const held = await d.sync(ask);
      assert.equal(held.pushed, 0);
      assert.equal(held.consent, 'deferred');
      assert.equal(w.server.entities(A, 'preview').length, 50);

      await decidePublicationConsent(d.db, d.owner, 'grant');
      const resumed = await d.sync(ask);
      assert.equal(resumed.pushed, 1);
      assert.equal(resumed.consent, 'completed');
      const after = new Map((await d.ops()).map((o) => [o.op_id, o.ack_proof]));
      for (const op of acked) assert.equal(after.get(op.op_id), op.ack_proof);
      assert.equal(w.server.entities(A, 'preview').length, 51);
    });
  });

  it('honours a deferral recorded during open', async () => {
    await world(async (w) => {
      const d = await library(w, 3);
      const base = d.transport;
      d.transport = {
        ...base,
        open: async (r) => {
          const response = await base.open(r);
          await decidePublicationConsent(d.db, d.owner, 'defer');
          return response;
        },
      };
      const report = await d.sync();
      assert.equal(report.pushed, 0);
      assert.equal(report.consent, 'deferred');
      assert.equal(report.awaitingConfirmation, 3);
      assert.equal(w.server.entities(A, 'preview').length, 0);
    });
  });

  it('honours a deferral recorded just before the first push', async () => {
    await world(async (w) => {
      const d = await library(w, 2);
      const base = d.transport;
      d.transport = {
        ...base,
        completeReconcile: async (r) => {
          const response = await base.completeReconcile(r);
          await decidePublicationConsent(d.db, d.owner, 'defer');
          return response;
        },
      };
      const report = await d.sync();
      assert.equal(report.pushed, 0);
      assert.equal(report.consent, 'deferred');
      assert.equal((await listPendingSyncOps(d.db, d.owner)).length, 2);
      d.transport = base;
      assert.equal((await d.sync({ initialPublication: 'grant' })).pushed, 2);
    });
  });

  it('keeps a deferral recorded during the last batch', async () => {
    await world(async (w) => {
      const d = await library(w, 2);
      const base = d.transport;
      d.transport = {
        ...base,
        push: async (r) => {
          const response = await base.push(r);
          await decidePublicationConsent(d.db, d.owner, 'defer');
          return response;
        },
      };
      const report = await d.sync();
      assert.equal(report.pushed, 2);
      assert.equal(report.consent, 'deferred');
      assert.equal(await readPublicationConsent(d.db, d.owner), 'deferred');
    });
  });

  it('serializes concurrent decisions and refuses a deferral after completion', async () => {
    await world(async (w) => {
      const d = await library(w, 1);
      const results = await Promise.all([
        decidePublicationConsent(d.db, d.owner, 'grant'),
        decidePublicationConsent(d.db, d.owner, 'defer'),
      ]);
      assert.deepEqual(results, ['granted', 'deferred']);
      assert.equal(await readPublicationConsent(d.db, d.owner), 'deferred');
      assert.equal((await d.sync(ask)).pushed, 0);
      assert.equal((await d.sync()).consent, 'completed');
      assert.equal(await decidePublicationConsent(d.db, d.owner, 'defer'), 'completed');
      assert.equal(await readPublicationConsent(d.db, d.owner), 'completed');
      await assert.rejects(decidePublicationConsent(d.db, ownerIdFromSupabaseUser(B), 'grant'), /owner_mismatch/);
    });
  });

  it('does not publish when a restore happens during a cycle', async () => {
    await world(async (w) => {
      const d = await library(w, 2);
      const base = d.transport;
      d.transport = {
        ...base,
        open: async (r) => {
          const response = await base.open(r);
          await d.db.run("INSERT OR REPLACE INTO sync_meta VALUES ('restore_epoch', '1')");
          return response;
        },
      };
      await assert.rejects(d.sync(), /remote_sync_stale/);
      assert.equal(w.server.entities(A, 'preview').length, 0);
      assert.equal(await readPublicationConsent(d.db, d.owner), 'not_requested');
    });
  });
});
