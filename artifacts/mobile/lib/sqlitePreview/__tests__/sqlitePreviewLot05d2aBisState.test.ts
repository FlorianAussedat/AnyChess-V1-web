/** 05D.2A bis: maintenance (A06), business state (A08), memory (A09) and versions (A10). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { runSyncMaintenance, syncMaintenanceDue } from '../sync/maintenance.ts';
import { readSyncMeta } from '../sync/migrate.ts';
import { armLocalSyncFoundation, markSyncOpInFlight, markSyncOpRetry, syncPayloadDigest } from '../sync/outbox.ts';
import { canonicalJson, LIBRARY_PAYLOAD_VERSION } from '../sync/payload.ts';
import { remoteOpFromOutbox } from '../sync/remote/adapter.ts';
import { DAY_MS, LEGACY_05C_ENTITY_KINDS, REMOTE_ENTITY_KINDS, SYNC_LIMITS, SYNC_PROTOCOL_VERSION, SyncTransportError, validateRemoteOp } from '../sync/remote/contract.ts';
import { dependencyCount } from '../sync/remote/dependencies.ts';
import type { SyncMeasure } from '../sync/remote/metrics.ts';
import { ARCHIVED_PAYLOAD, META } from '../sync/technical.ts';
import { PLAIN_PGN, replaceLine, RICH_PGN, USER_A, world, type Device } from './lot05d1Fixture.ts';
import { backupOf, code, converged, pair, raw, restoreInto, spy } from './lot05d2aBisFixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { game } from './syncVolumeGames.ts';

const count = async (d: Device, where = '1') => Number((await d.db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_outbox WHERE ${where}`))!.n);

describe('A06 maintenance', () => {
  it('archives acknowledged payloads and keeps their proof for 180 days', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.store.createFolder('x');
    const [op] = await a.pending();
    await a.sync({});
    const [acked] = await a.ops();
    assert.equal(acked!.payload, ARCHIVED_PAYLOAD);
    assert.equal(acked!.ack_proof, `ack:${op!.op_id}:${op!.digest}`);
    const at = Number(acked!.updated_at);
    assert.equal((await runSyncMaintenance(a.db, a.owner, { now: at + 180 * DAY_MS })).expired, 0);
    assert.equal((await runSyncMaintenance(a.db, a.owner, { now: at + 180 * DAY_MS + 1 })).expired, 1);
    await a.store.createFolder('y');
    assert.ok(Number((await a.pending())[0]!.seq) > Number(op!.seq));
  }));

  it('expires only old rows and never unresolved work', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const g = await a.import(PLAIN_PGN);
    const h = await a.import(RICH_PGN);
    await a.sync({});
    await b.sync({});
    await b.store.renameGame(g.id, 'B');
    await a.store.renameGame(g.id, 'A');
    await a.sync({});
    await b.sync({});
    await b.store.renameGame(h.id, 'pending');
    const conflicts = await b.conflicts();
    const open = await b.pending();
    await runSyncMaintenance(b.db, b.owner, { now: Date.now() + 1000 * DAY_MS });
    assert.deepEqual(await b.conflicts(), conflicts);
    assert.deepEqual(await b.pending(), open);
    await a.store.createFolder('new');
    await a.sync({});
    const before = await count(a);
    await a.db.run("UPDATE sync_outbox SET updated_at = 0 WHERE entity_kind = 'game'");
    const r = await runSyncMaintenance(a.db, a.owner);
    assert.ok(r.expired > 0 && r.expired < before);
    assert.equal(await count(a), before - r.expired);
  }));

  it('resumes an interrupted maintenance after restart and tolerates concurrent edits', async () => world(async (w) => {
    const { a, b } = await pair(w);
    for (let i = 0; i < 30; i++) await a.store.createFolder(`f${i}`);
    await a.sync({ maintenance: false });
    assert.equal(await count(a, `payload = '${ARCHIVED_PAYLOAD}'`), 0);
    let n = 0;
    await assert.rejects(runSyncMaintenance(a.db, a.owner, { slice: 5, between: async () => {
      await a.store.createFolder(`c${n}`);
      if (++n === 2) throw new Error('stop');
    } }), /stop/);
    await a.restart();
    assert.equal(await count(a, `payload = '${ARCHIVED_PAYLOAD}'`), 10);
    assert.ok(await readSyncMeta(a.db, `${META.maintenance}_seq`));
    const r = await runSyncMaintenance(a.db, a.owner, { slice: 5 });
    assert.equal(r.archived, 20);
    assert.ok(r.done);
    assert.equal(await syncMaintenanceDue(a.db), false);
    await converged(a, b);
  }));

  it('restores an old backup whose acknowledgements expired locally', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const g = await a.import(RICH_PGN);
    await a.sync({ maintenance: false });
    await b.sync({});
    const backup = await backupOf(a, w.dir);
    await a.store.renameGame(g.id, 'Later');
    await converged(a, b);
    await runSyncMaintenance(a.db, a.owner, { now: Date.now() + 200 * DAY_MS });
    assert.equal(await count(a), 0);
    await restoreInto(a, backup);
    const head = w.server.space(USER_A, 'preview')!.head;
    const r = await a.sync({});
    assert.equal(r.mode, 'restore');
    assert.equal(r.pushed, 0);
    assert.equal(w.server.space(USER_A, 'preview')!.head, head);
    await converged(a, b);
  }));

  it('refuses a late replay of an expired operation', async () => world(async (w) => {
    const { a } = await pair(w);
    const f = await a.store.createFolder('one');
    const [op] = await a.pending();
    await a.sync({});
    await a.store.renameFolder(f.id, 'two');
    await a.sync({});
    await a.sync({});
    w.server.advanceDays(200);
    w.server.compact();
    await runSyncMaintenance(a.db, a.owner, { now: Date.now() + 200 * DAY_MS });
    await a.sync({});
    const install = w.server.space(USER_A, 'preview')!.installations.get(op!.origin_install_id)!;
    const at = { protocol: SYNC_PROTOCOL_VERSION, expectedUserId: USER_A, appId: 'preview' as const, installId: op!.origin_install_id, generation: install.generation };
    const [res] = (await a.transport.push({ ...at, settledSeq: 0, ops: [remoteOpFromOutbox(op!, 2)] })).results;
    assert.equal(res!.outcome === 'conflict' && res.reason, 'stale_operation');
    assert.equal(w.server.entity(USER_A, 'preview', 'folder', f.id)!.revision, 2);
  }));

  it('bounds acknowledgements over 24 simulated months', async () => world(async (w) => {
    const { a } = await pair(w);
    const f = await a.store.createFolder('F');
    await a.store.addGames(Array.from({ length: 10 }, (_, i) => game(i, f.id)));
    await a.sync({});
    let peak = 0;
    for (let month = 0; month < 24; month++) {
      for (let i = 0; i < 5; i++) await a.store.renameGame(`game_bench_${i}`, `M${month}-${i}`);
      await a.sync({ maintenance: false });
      await a.db.run('UPDATE sync_outbox SET updated_at = updated_at - ?', [30 * DAY_MS]);
      await runSyncMaintenance(a.db, a.owner);
      peak = Math.max(peak, await count(a));
      if (month > 7) assert.ok((await count(a)) <= 35);
    }
    assert.ok(peak <= 50, String(peak));
    assert.equal(await count(a, `payload != '${ARCHIVED_PAYLOAD}'`), 0);
  }));
});

describe('A08 business state', () => {
  it('reports each state from durable data', async () => world(async (w) => {
    const a = await w.device(USER_A, false);
    await a.import(PLAIN_PGN);
    await armLocalSyncFoundation(a.db);
    assert.equal((await a.client.status()).state, 'incomplete');
    assert.equal((await a.sync({})).status!.state, 'consent_pending');
    assert.equal((await a.sync({ initialPublication: 'defer' })).status!.state, 'consent_deferred');
    const base = a.transport;
    let during = '';
    a.use(spy(base, async (m) => { if (m === 'open') during = (await a.client.status()).state; }).transport);
    const done = await a.sync({ initialPublication: 'grant' });
    assert.equal(during, 'syncing');
    assert.equal(done.status!.state, 'synced');
    assert.ok(done.status!.lastSyncedAt);
    a.use(base);
    await a.store.createFolder('x');
    assert.equal((await a.client.status()).state, 'incomplete');
    w.server.fault({ method: 'open', when: 'before' });
    await assert.rejects(a.sync({}));
    await a.restart();
    assert.equal((await a.client.status()).state, 'temporary_error');
    w.server.quotaBytes = 0;
    assert.equal((await a.sync({})).status!.state, 'quota');
    w.server.quotaBytes = SYNC_LIMITS.spaceBytes;
    assert.equal((await a.sync({})).status!.state, 'synced');
    w.server.fault({ method: 'open', when: 'before', error: new SyncTransportError('forbidden') });
    await assert.rejects(a.sync({}));
    assert.equal((await a.client.status()).state, 'intervention');
    await a.sync({});
    const b = await w.device();
    await b.sync();
    const [g] = await a.store.listGames();
    await a.store.renameGame(g!.id, 'A');
    await b.store.renameGame(g!.id, 'B');
    await a.sync({});
    assert.equal((await b.sync({})).status!.state, 'conflicts');
    await b.restart();
    assert.equal((await b.client.status()).conflicts, 1);
  }));

  it('never reports synced while a dependency waits, however long', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const { id } = await a.import('1. d4 d5 2. c4 {old} *');
    await converged(a, b);
    await replaceLine(a, id, '1. d4 Nf6 2. Nc3 {new} *');
    const base = a.transport;
    let pushes = 0;
    a.use(spy(base, (m) => { if (m === 'push' && ++pushes === 2) throw new SyncTransportError('unavailable'); }).transport);
    await assert.rejects(a.sync({}));
    const backup = await backupOf(b, w.dir);
    let now = Date.now();
    const r = await b.sync({ now: () => now });
    assert.equal(r.verification, 'complete');
    assert.equal(r.status!.state, 'dependencies');
    for (let i = 0; i < 3; i++) {
      now += 90 * DAY_MS;
      await b.restart();
      const again = await b.sync({ now: () => now });
      assert.equal(again.conflicts, 0);
      assert.equal(again.status!.state, 'dependencies');
    }
    const [dep] = await b.client.dependencies();
    assert.equal(dep!.entityId, id);
    await assert.rejects(b.client.abandonDependency('game', id, dep!.revision + 1), /dependency_changed/);
    await b.client.abandonDependency('game', id, dep!.revision);
    await b.restart();
    const s = (await b.sync({})).status!;
    assert.equal(s.state, 'intervention');
    assert.equal(s.abandoned, 1);
    assert.equal((await b.store.getGame(id))!.moves[2]!.comment, 'old');
    assert.deepEqual(await b.conflicts(), []);
    await restoreInto(b, backup);
    assert.equal((await b.sync({})).status!.state, 'dependencies');
    const [again] = await b.client.dependencies();
    await b.client.abandonDependency('game', id, again!.revision);
    a.use(base);
    await converged(a, b);
    assert.equal((await b.client.status()).state, 'synced');
    assert.equal((await b.client.status()).abandoned, 0);
  }));
});

describe('A09 memory and rescans', () => {
  it('settles many attempted operations in bounded lookups', async () => world(async (w) => {
    const { a } = await pair(w);
    const f = await a.store.createFolder('F');
    await a.sync({});
    await a.store.addGames(Array.from({ length: 600 }, (_, i) => game(i, f.id)));
    await a.db.withTransaction(async (tx) => {
      for (const o of await a.pending()) { await markSyncOpInFlight(tx, o.op_id); await markSyncOpRetry(tx, o.op_id, 'unavailable'); }
    });
    const base = a.transport;
    w.server.quotaBytes = 0;
    const s = spy(base);
    a.use(s.transport);
    const blocked = await a.sync({});
    assert.ok(blocked.deferred >= 600);
    assert.ok(s.of('lookup').every((e) => e.request.ops.length <= SYNC_LIMITS.pushOps && e.request.ops.every((o: any) => !('payload' in o))));
    w.server.quotaBytes = SYNC_LIMITS.spaceBytes;
    a.use(base);
    const freed = await a.sync({});
    assert.ok(freed.pushed >= blocked.deferred);
    assert.equal(freed.status!.state, 'synced');
  }));

  it('keeps many dependencies out of idle cycles', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const f = await a.store.createFolder('F');
    const n = 200;
    await a.store.addGames(Array.from({ length: n }, (_, i) => ({ ...game(0, f.id), id: `g${i}`, fingerprint: `fp${i}` })));
    await converged(a, b);
    const r = await raw(w.server.transport(USER_A));
    const ops = [];
    for (let i = 0; i < n; i++) {
      const e = w.server.entity(USER_A, 'preview', 'game', `g${i}`)!;
      const p = JSON.parse(e.payload);
      const payload = canonicalJson({ ...p, moves: [] });
      ops.push({ opId: `x${i}`, seq: i + 1, entityKind: 'game', entityId: e.entityId, kind: 'upsert' as const, baseRevision: e.revision, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) });
    }
    for (let i = 0; i < n; i += 50) for (const res of await r.push(...ops.slice(i, i + 50))) assert.equal(res.outcome, 'applied');
    assert.equal((await b.sync({})).dependencies, n);
    assert.equal(await dependencyCount(b.db), n);
    let reads = 0;
    const getFirst = b.db.getFirst.bind(b.db);
    b.db.getFirst = (async (q: string, p?: any) => { if (p?.[0]?.startsWith?.(META.dependency)) reads++; return getFirst(q, p); }) as typeof b.db.getFirst;
    const idle = await b.sync({});
    assert.equal(idle.dependencies, n);
    assert.equal(idle.status!.state, 'dependencies');
    assert.ok(reads < 10, String(reads));
  }));

  it('does not rescan the library on idle cycles', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.import(RICH_PGN);
    await a.sync({});
    await a.sync({});
    let scans = 0;
    const s = spy(a.transport);
    a.use(s.transport);
    const scan = a.client.adapter.scan.bind(a.client.adapter);
    a.client.adapter.scan = (...args) => { scans++; return scan(...args); };
    const r = await a.sync({});
    assert.equal(r.verification, 'complete');
    assert.equal(scans, 0);
    assert.deepEqual(s.log.map((e) => e.method), ['open']);
  }));

  it('ignores a failing measurement collector', async () => world(async (w) => {
    const { a, b } = await pair(w);
    await a.import(RICH_PGN);
    const r = await a.sync({ measure: () => { throw new Error('collector'); } });
    assert.ok(r.pushed > 0);
    const s = await b.sync({ measure: (async () => { throw new Error('async'); }) as never });
    assert.equal(s.status!.state, 'synced');
  }));
});

describe('A10 versions', () => {
  it('uses the final contract by default and keeps the 05C profile explicit', async () => {
    assert.equal(SYNC_PROTOCOL_VERSION, 2);
    const payload = '{"id":"g"}';
    const op = { opId: 'o', seq: 1, entityKind: 'game', entityId: 'g', kind: 'upsert' as const, baseRevision: 0, payloadVersion: 1, payload, digest: await syncPayloadDigest(payload) };
    assert.equal(validateRemoteOp(op), 'unsupported_payload');
    assert.equal(validateRemoteOp(op, LEGACY_05C_ENTITY_KINDS), null);
    for (const k of Object.values(REMOTE_ENTITY_KINDS)) assert.deepEqual([k.minPayload, k.maxPayload], [LIBRARY_PAYLOAD_VERSION, LIBRARY_PAYLOAD_VERSION]);
    const server = new MemorySyncServer();
    const r = await raw(server.transport(USER_A));
    assert.deepEqual((await r.push(op))[0], { opId: 'o', outcome: 'rejected', code: 'unsupported_payload' });
    const doc = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../../docs/0.1.0/${p}`, import.meta.url)), 'utf8');
    const sql = doc('lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql');
    assert.match(sql, new RegExp(`protocol'\\) is distinct from ${SYNC_PROTOCOL_VERSION}`));
    assert.match(sql, new RegExp(`return ${SYNC_LIMITS.responseBytes};`));
    assert.match(sql, new RegExp(`v < ${SYNC_LIMITS.minResponseBytes}`));
    assert.match(doc('lot05d2a-supabase/anychess_sync_hardening.sql'), /min_payload = 2/);
  });

  it('refuses a server speaking another protocol', async () => world(async (w) => {
    const a = await w.device();
    const base = a.transport;
    a.use({ ...base, open: async (q) => ({ ...(await base.open(q)), protocol: 1 }) });
    await assert.rejects(a.sync({}), code('unsupported_protocol'));
  }));
});


describe('A11 local Supabase launcher', () => {
  it('pins images, checks prerequisites and cleans only its own resources', () => {
    const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../../scripts/lot05d2a/${p}`, import.meta.url)), 'utf8');
    const images = read('images.lock').split('\n').filter((l) => l && !l.startsWith('#'));
    assert.deepEqual(images.map((l) => l.split(' ')[0]), ['postgres', 'gotrue', 'postgrest', 'kong']);
    for (const l of images) assert.match(l, /^\w+ \S+ sha256:[0-9a-f]{64}$/);
    const runner = read('local-supabase.sh');
    for (const s of ['doctor()', 'check_digest', 'probe_network', 'flock -n 9', 'anychess.stack=$project', 'anychess_sync_protocol_v2.sql']) assert.ok(runner.includes(s), s);
    assert.doesNotMatch(runner, /iptables|system prune|volume prune|network prune|image prune|rm -f \$\(docker ps -aq/);
  });
});
