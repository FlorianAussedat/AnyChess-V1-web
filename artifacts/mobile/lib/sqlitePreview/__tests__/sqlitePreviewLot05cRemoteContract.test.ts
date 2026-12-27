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
  type RemoteAppId,
  type RemoteOp,
  type SyncRequestScope,
  type SyncTransport,
} from '../sync/remote/contract.ts';
import { createRpcSyncTransport, syncErrorFromRpc } from '../sync/remote/rpcTransport.ts';
import { remoteOpFromOutbox, runSyncCycle, type LocalEntity, type SyncLocalAdapter } from '../sync/remote/session.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const A = '01234567-89ab-4def-8123-456789abcdef';
const B = 'fedcba98-7654-4321-8fed-cba987654321';

const adapter: SyncLocalAdapter = {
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
  sync(extra: { pageSize?: number; confirmMassDelete?: boolean } = {}) {
    return runSyncCycle({ db: this.db, ownerId: this.owner, transport: this.transport, adapter, harness: true, ...extra });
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
  const scope: SyncRequestScope = { protocol: 1, expectedUserId: user, appId, installId };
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
    await assert.rejects(a.t.open({ ...a.scope, protocol: 2, restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unsupported_protocol'));
  });

  it('refuses pushes before reconciliation and rolls back a failed batch', async () => {
    const server = new MemorySyncServer();
    const t = server.transport(A);
    const scope: SyncRequestScope = { protocol: 1, expectedUserId: A, appId: 'preview', installId: 'i' };
    const opened = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
    const r = await raw(server);
    const op = await r.op('op-1', 'g1', 'x');
    await assert.rejects(t.push({ ...scope, generation: opened.generation, settledSeq: 0, ops: [op] }), code('reconcile_required'));
    await assert.rejects(t.completeReconcile({ ...scope, generation: opened.generation, cursor: opened.head, settledSeq: 0 }), code('reconcile_required'));
    server.quotaBytes = op.payload.length + 5;
    await assert.rejects(r.push(op, await r.op('op-2', 'g2', 'yyyyyyyy')), code('quota_exceeded'));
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
    const results = await r.push({ ...op, entityKind: 'puzzle' }, { ...op, payloadVersion: 2 });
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
      await d.sync();
      const after = (await d.ops())[0];
      assert.deepEqual(remoteOpFromOutbox(after), remoteOpFromOutbox(before));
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
      assert.match((await two.cursor())!, /\.10$/);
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
      server.space(A, 'preview')!.floor = server.space(A, 'preview')!.head;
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
    assert.equal(syncRetryDelayMs(1, syncErrorFromRpc({ status: 429, retryAfterSeconds: 300 })), 60_000);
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
    for (const name of Object.values(SYNC_RPC)) assert.ok(sql.includes(`function public.${name}(`), name);
    assert.ok(!/user_documents|library_sync_events/.test(sql));
  });
});
