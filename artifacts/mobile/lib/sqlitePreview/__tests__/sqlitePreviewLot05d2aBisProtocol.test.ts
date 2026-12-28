/** 05D.2A bis: bounded responses (A01), resumption after 413 (A02) and original conflict versions (A03). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runSyncMaintenance } from '../sync/maintenance.ts';
import { readSyncMeta } from '../sync/migrate.ts';
import { syncPayloadDigest } from '../sync/outbox.ts';
import { DAY_MS, entityWireBytes, jsonStringBytes, SYNC_LIMITS, SyncTransportError, utf8Length } from '../sync/remote/contract.ts';
import { MAX_READ_ATTEMPTS } from '../sync/remote/limits.ts';
import { listIsolatedSyncOps, recoverIsolatedSyncEntity } from '../sync/remote/session.ts';
import { META, metaCount } from '../sync/technical.ts';
import { PLAIN_PGN, USER_A, world } from './lot05d1Fixture.ts';
import { backupOf, blind, code, converged, largeRivals, pair, raw, restoreInto, spy } from './lot05d2aBisFixture.ts';

const tooLarge = () => new SyncTransportError('batch_too_large');

describe('A01 bounded responses', () => {
  it('counts UTF-8 and JSON escaping exactly', () => {
    for (const s of ['', 'abc', 'é♞😀', '"\\\n\t\u0001', '\u2028', JSON.stringify({ a: '"x"\\' })]) {
      assert.equal(utf8Length(s), Buffer.byteLength(s));
      assert.equal(jsonStringBytes(s), Buffer.byteLength(JSON.stringify(s)) - 2, s);
    }
    const e = { entityKind: 'folder', entityId: 'f', revision: 1, changeSeq: 1, deleted: false, payloadVersion: 2, payload: '"\\'.repeat(1000), digest: 'a'.repeat(64), originInstallId: 'i', anchor: 'b'.repeat(16) };
    assert.ok(entityWireBytes(e) >= Buffer.byteLength(JSON.stringify(e)));
  });

  it('recovers large conflicts within the response budget and transfers each version once', async () => world(async (w) => {
    const b = await w.device();
    await b.sync();
    const r = await raw(w.server.transport(USER_A));
    for (let i = 0; i < 6; i++) await b.store.createFolder(`f${i}`);
    const rivals = await largeRivals(b, '\\'.repeat(200_000));
    for (const op of rivals) assert.equal((await r.push(op))[0]!.outcome, 'applied');
    const base = b.transport;
    const first = spy(base);
    b.use(blind(first.transport));
    w.server.fault({ method: 'push', when: 'after' });
    await assert.rejects(b.sync({}), code('unavailable'));
    await b.restart();
    const s = spy(base);
    b.use(s.transport);
    const report = await b.sync({});
    assert.equal(report.conflicts, 6);
    for (const e of s.log) {
      const limit = e.method === 'push' || e.method === 'lookup' ? SYNC_LIMITS.resultBytes : SYNC_LIMITS.responseBytes;
      assert.ok(e.down <= limit, `${e.method} ${e.down}`);
    }
    const total = rivals.reduce((n, o) => n + utf8Length(o.payload), 0);
    const down = s.log.reduce((n, e) => n + e.down, 0);
    assert.ok(down < total * 1.4, `${down} for ${total}`);
    assert.ok(s.of('pull').every((e) => e.response.entities.every((x: any) => x.content === 'held')));
    const records = await b.client.conflicts();
    assert.equal(records.length, 6);
    for (const op of rivals) {
      const c = records.find((x) => x.entityId === op.entityId)!;
      assert.equal(c.remote!.payload, op.payload);
      assert.equal(c.remote!.revision, 1);
    }
    assert.equal(await metaCount(b.db, META.chunk), 0);
    assert.equal(await metaCount(b.db, META.pendingConflict), 0);
  }));

  it('resumes an interrupted content transfer at the next byte', async () => world(async (w) => {
    const b = await w.device();
    await b.sync();
    const r = await raw(w.server.transport(USER_A));
    const op = await r.folder('big', '"'.repeat(400_000));
    await r.push(op);
    const base = b.transport;
    let n = 0;
    const cut = spy(base, (m) => { if (m === 'content' && ++n === 3) throw new SyncTransportError('unavailable'); });
    b.use(cut.transport);
    await assert.rejects(b.sync({ limits: { content: 128 * 1024 } }), code('unavailable'));
    assert.ok((await metaCount(b.db, META.chunk)) > 0);
    assert.equal(await b.store.getFolder('big'), null);
    await b.restart();
    const s = spy(base);
    b.use(s.transport);
    await b.sync({ limits: { content: 128 * 1024 } });
    assert.ok(s.of('content')[0]!.request.items[0].offset > 0);
    assert.equal((await b.store.getFolder('big'))!.name, '"'.repeat(400_000));
    assert.equal(await metaCount(b.db, META.chunk), 0);
  }));

  it('refuses altered content', async () => world(async (w) => {
    const b = await w.device();
    await b.sync();
    const r = await raw(w.server.transport(USER_A));
    await r.push(await r.folder('big', '"'.repeat(400_000)));
    const base = b.transport;
    b.use({ ...base, content: async (q) => {
      const res = await base.content(q);
      const c = res.chunks[0] as { data: string };
      c.data = (c.data[0] === 'A' ? 'B' : 'A') + c.data.slice(1);
      return res;
    } });
    await assert.rejects(b.sync({}), code('invalid_response'));
    assert.equal(await b.store.getFolder('big'), null);
    b.use(base);
    await b.sync({});
    assert.ok(await b.store.getFolder('big'));
  }));

  it('bounds snapshot pages and incompressible content', async () => world(async (w) => {
    const t = w.server.transport(USER_A);
    const r = await raw(t);
    let seed = 1;
    const noise = (n: number) => Array.from({ length: n }, () => String.fromCharCode(33 + ((seed = (seed * 48271) % 2147483647) % 90))).join('');
    for (let i = 0; i < 4; i++) await r.push(await r.folder(`n${i}`, noise(300_000)));
    const b = await w.device();
    const s = spy(b.transport);
    b.use(s.transport);
    await b.sync({ limits: { page: 512 * 1024 } });
    for (const e of s.of('snapshot')) assert.ok(e.down <= 512 * 1024);
    assert.ok(s.of('snapshot').length >= 4);
    assert.equal((await b.store.listFolders()).filter((f) => f.id.startsWith('n')).length, 4);
  }));
});

describe('A02 resumption after HTTP 413', () => {
  it('subdivides a refused lookup and settles each operation once', async () => world(async (w) => {
    const { a, b } = await pair(w);
    for (let i = 0; i < 20; i++) await a.store.createFolder(`f${i}`);
    w.server.fault({ method: 'push', when: 'after' });
    await assert.rejects(a.sync({}), code('unavailable'));
    const ids = (await a.pending()).map((o) => o.op_id);
    const head = w.server.space(USER_A, 'preview')!.head;
    const base = a.transport;
    const sizes: number[] = [];
    const s = spy(base, (m, q) => {
      if (m !== 'lookup') return;
      sizes.push(q.ops.length);
      if (q.ops.length > 3) throw tooLarge();
    });
    a.use(s.transport);
    const report = await a.sync({});
    assert.equal(report.pushed, 20);
    assert.deepEqual(sizes.slice(0, 4), [20, 10, 5, 2]);
    assert.equal(s.of('push').length, 0);
    assert.equal(w.server.space(USER_A, 'preview')!.head, head);
    assert.deepEqual((await a.ops()).map((o) => o.op_id), ids);
    a.use(base);
    await converged(a, b);
  }));

  it('keeps the learned size across an interruption and a restart', async () => world(async (w) => {
    const { a, b } = await pair(w);
    for (let i = 0; i < 16; i++) await a.store.createFolder(`f${i}`);
    w.server.fault({ method: 'push', when: 'after' });
    await assert.rejects(a.sync({}));
    const base = a.transport;
    let accepted = 0;
    a.use(spy(base, (m, q) => {
      if (m !== 'lookup') return;
      if (q.ops.length > 4) throw tooLarge();
      if (++accepted === 2) throw new SyncTransportError('unavailable');
    }).transport);
    await assert.rejects(a.sync({}), code('unavailable'));
    assert.equal((await a.pending()).length, 12);
    await a.restart();
    const s = spy(base);
    a.use(s.transport);
    await a.sync({});
    assert.equal(s.of('lookup')[0]!.request.ops.length, 4);
    assert.equal(s.of('push').length, 0);
    a.use(base);
    await converged(a, b);
  }));

  it('subdivides push, pull, snapshot and content refusals', async () => world(async (w) => {
    const a = await w.device();
    await a.sync();
    for (let i = 0; i < 12; i++) await a.store.createFolder(`f${i}`);
    const base = a.transport;
    a.use(spy(base, (m, q) => { if (m === 'push' && q.ops.length > 3) throw tooLarge(); }).transport);
    assert.equal((await a.sync({})).pushed, 12);
    a.use(base);
    const r = await raw(w.server.transport(USER_A));
    await r.push(await r.folder('big', '"'.repeat(400_000)));
    const b = await w.device();
    const seen: string[] = [];
    const limit = spy(b.transport, (m, q) => {
      if ((m === 'pull' || m === 'snapshot' || m === 'content') && (q.maxBytes ?? SYNC_LIMITS.responseBytes) > 256 * 1024) { seen.push(m); throw tooLarge(); }
    });
    b.use(limit.transport);
    await b.sync();
    await r.push(await r.folder('big2', '"'.repeat(400_000)));
    await b.db.run('DELETE FROM sync_meta WHERE key = ?', [META.limits]);
    await b.sync({});
    assert.deepEqual([...new Set(seen)].sort(), ['content', 'pull', 'snapshot']);
    assert.ok(await b.store.getFolder('big2'));
  }));

  it('isolates a single oversized operation and keeps the following ones', async () => world(async (w) => {
    const { a } = await pair(w);
    const big = await a.store.createFolder('big');
    const ok = await a.store.createFolder('ok');
    const base = a.transport;
    a.use(spy(base, (m, q) => { if (m === 'push' && q.ops.some((o: any) => o.entityId === big.id)) throw tooLarge(); }).transport);
    const report = await a.sync({});
    assert.equal(report.pushed, 1);
    assert.equal(report.rejected, 1);
    const [iso] = await listIsolatedSyncOps(a.db, a.owner);
    assert.deepEqual([iso!.entityId, iso!.code], [big.id, 'payload_too_large']);
    assert.ok(w.server.entity(USER_A, 'preview', 'folder', ok.id));
    assert.equal(report.status!.state, 'intervention');
    a.use(base);
    const payload = (await a.pending())[0]!.payload;
    await recoverIsolatedSyncEntity(a.db, a.owner, 'folder', big.id, payload);
    assert.equal((await a.sync({})).pushed, 1);
  }));

  it('uses the receipt of an oversized operation that the server already applied', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.store.createFolder('x');
    const base = a.transport;
    a.use({ ...base, push: async (q) => { await base.push(q); throw tooLarge(); } });
    const report = await a.sync({});
    assert.equal(report.pushed, 1);
    assert.deepEqual(await a.pending(), []);
  }));

  it('stops with the operation intact when a single lookup is refused', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.store.createFolder('x');
    await a.store.createFolder('y');
    w.server.fault({ method: 'push', when: 'after' });
    await assert.rejects(a.sync({}));
    const before = await a.pending();
    const base = a.transport;
    let tries = 0;
    a.use(spy(base, (m) => { if (m === 'lookup') { tries++; throw tooLarge(); } }).transport);
    await assert.rejects(a.sync({}), code('batch_too_large'));
    assert.equal(tries, 2);
    assert.deepEqual((await a.pending()).map((o) => [o.op_id, o.payload, o.status]), before.map((o) => [o.op_id, o.payload, 'retry']));
    a.use(base);
    assert.equal((await a.sync({})).pushed, 2);
  }));

  it('stops when the smallest page is refused', async () => world(async (w) => {
    const { a, b } = await pair(w);
    await a.store.createFolder('x');
    await a.sync({});
    let tries = 0;
    b.use(spy(b.transport, (m) => { if (m === 'pull') { tries++; throw tooLarge(); } }).transport);
    await assert.rejects(b.sync({}), code('response_too_large'));
    // After the 64 KiB page floor, a persistent refusal still reduces rows.
    assert.ok(tries > 6 && tries <= MAX_READ_ATTEMPTS);
  }));

  it('probes a larger size after the server limit changes', async () => world(async (w) => {
    const { a } = await pair(w);
    for (let i = 0; i < 8; i++) await a.store.createFolder(`f${i}`);
    const base = a.transport;
    let now = Date.now();
    a.use(spy(base, (m, q) => { if (m === 'push' && q.ops.length > 2) throw tooLarge(); }).transport);
    await a.sync({ now: () => now });
    for (let i = 0; i < 8; i++) await a.store.createFolder(`g${i}`);
    now += 2 * DAY_MS;
    const s = spy(base);
    a.use(s.transport);
    await a.sync({ now: () => now });
    assert.equal(s.of('push')[0]!.request.ops.length, 4);
    assert.ok(await readSyncMeta(a.db, META.limits));
  }));
});

describe('A03 original conflict versions', () => {
  async function conflicted(w: Parameters<typeof pair>[0], lost = false) {
    const { a, b } = await pair(w);
    const game = await a.import(PLAIN_PGN);
    await converged(a, b);
    await a.store.renameGame(game.id, 'A2');
    await a.sync({});
    const original = w.server.entity(USER_A, 'preview', 'game', game.id)!;
    await b.store.renameGame(game.id, 'B2');
    const local = (await b.pending())[0]!;
    const base = b.transport;
    b.use(blind(base));
    if (lost) {
      w.server.fault({ method: 'push', when: 'after' });
      await assert.rejects(b.sync({}));
    } else await b.sync({});
    b.use(base);
    return { a, b, id: game.id, original, local };
  }

  const check = async (b: Awaited<ReturnType<typeof pair>>['a'], original: { payload: string; digest: string; revision: number }, local: { payload: string; digest: string }) => {
    const records = await b.client.conflicts();
    const c = records.find((r) => r.opId)!;
    assert.equal(c.remote!.payload, original.payload);
    assert.equal(c.remote!.revision, original.revision);
    assert.equal(await syncPayloadDigest(c.remote!.payload), original.digest);
    assert.equal(c.local!.payload, local.payload);
    assert.equal(await syncPayloadDigest(c.local!.payload), local.digest);
    return c;
  };

  it('keeps both original versions and follows the current remote state separately', async () => world(async (w) => {
    const { a, b, id, original, local } = await conflicted(w);
    for (const name of ['A3', 'A4']) { await a.store.renameGame(id, name); await a.sync({}); await b.sync({}); }
    await a.restart();
    await b.restart();
    const c = await check(b, original, local);
    const now = w.server.entity(USER_A, 'preview', 'game', id)!;
    assert.equal(c.current!.revision, now.revision);
    assert.equal(c.current!.payload, now.payload);
    await a.store.deleteGame(id);
    await a.sync({});
    await b.sync({});
    const d = await check(b, original, local);
    assert.equal(d.current!.deleted, true);
    assert.equal((await b.store.getGame(id))!.displayName, 'B2');
  }));

  it('recovers the original remote version late after a lost response', async () => world(async (w) => {
    const { a, b, id, original, local } = await conflicted(w, true);
    await a.store.renameGame(id, 'A3');
    await a.sync({});
    await a.store.deleteGame(id);
    await a.sync({});
    await a.sync({});
    w.server.advanceDays(400);
    w.server.compact();
    await b.restart();
    await b.sync({});
    const c = await check(b, original, local);
    assert.equal(c.current!.absent, true);
  }));

  it('keeps the descriptor when content cannot be fetched yet', async () => world(async (w) => {
    const { a, b, id, original, local } = await conflicted(w, true);
    w.server.fault({ method: 'content', when: 'before' });
    await assert.rejects(b.sync({}), code('unavailable'));
    assert.equal(await metaCount(b.db, META.pendingConflict), 1);
    assert.equal((await b.pending())[0]!.op_id, local.op_id);
    assert.ok((await b.client.status()).conditions.includes('conflicts'));
    await a.store.renameGame(id, 'A3');
    await a.sync({});
    await b.restart();
    await b.sync({});
    const c = await check(b, original, local);
    assert.equal(c.current!.revision, 3);
  }));

  it('survives expiry of ordinary acknowledgements and a restore', async () => world(async (w) => {
    const { a, b } = await pair(w);
    const game = await a.import(PLAIN_PGN);
    await b.store.createFolder('mine');
    await converged(a, b);
    const backup = await backupOf(b, w.dir);
    await a.store.renameGame(game.id, 'A2');
    await a.sync({});
    const original = w.server.entity(USER_A, 'preview', 'game', game.id)!;
    await b.store.renameGame(game.id, 'B2');
    const local = (await b.pending())[0]!;
    const base = b.transport;
    b.use(blind(base));
    await b.sync({});
    b.use(base);
    const m = await runSyncMaintenance(b.db, b.owner, { now: Date.now() + 400 * DAY_MS });
    assert.ok(m.expired > 0);
    await check(b, original, local);
    await restoreInto(b, backup);
    await check(b, original, local);
    await b.sync({});
    await check(b, original, local);
  }));

  it('records successive conflicts on the same entity separately', async () => world(async (w) => {
    const { a, b, id, original, local } = await conflicted(w);
    await a.store.renameGame(id, 'A3');
    await a.sync({});
    await b.sync({});
    await b.store.renameGame(id, 'B3');
    await b.sync({});
    await check(b, original, local);
    const versions = await b.conflicts();
    assert.ok(versions.some((v) => v.payload.includes('"B3"')));
    assert.equal(new Set(versions.map((v) => v.version_id)).size, versions.length);
  }));

  it('detects a tampered stored version', async () => world(async (w) => {
    const { b } = await conflicted(w);
    await b.db.run("UPDATE sync_conflicts SET payload = payload || ' ' WHERE origin = 'remote'");
    await assert.rejects(b.client.conflicts(), code('invalid_response'));
  }));
});
