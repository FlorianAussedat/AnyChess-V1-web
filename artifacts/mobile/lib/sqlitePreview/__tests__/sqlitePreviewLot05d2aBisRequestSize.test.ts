/** 05D.2A bis correction B02: refused requests are rebuilt smaller. */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { readSyncMeta, writeSyncMeta } from '../sync/migrate.ts';
import { DAY_MS, SYNC_LIMITS, SyncTransportError, type SyncTransport } from '../sync/remote/contract.ts';
import { MAX_READ_ATTEMPTS } from '../sync/remote/limits.ts';
import { SYNC_META_REPAIR } from '../sync/remote/store.ts';
import { InvalidSyncResponse } from '../sync/remote/validate.ts';
import { META, metaCount } from '../sync/technical.ts';
import { Device, USER_A, USER_B, world, type World } from './lot05d1Fixture.ts';
import { blind, code, largeRivals, raw, spy } from './lot05d2aBisFixture.ts';
import { httpSync } from './lot05d2aBisHttpFixture.ts';

async function rivals(w: World, n: number, fill = 'rival', user = USER_A) {
  const d = await w.device(user);
  await d.sync();
  const r = await raw(w.server.transport(user), 'rival', user);
  for (let i = 0; i < n; i++) await d.store.createFolder(`c${i}`);
  const ops = await largeRivals(d, fill);
  for (let i = 0; i < ops.length; i += 50) {
    const batch = ops.slice(i, i + 50);
    if (fill.length > 10_000) for (const o of batch) await r.push(o);
    else await r.push(...batch);
  }
  return { d, r, ops, base: d.transport };
}

async function overHttp(w: World, run: (h: Awaited<ReturnType<typeof httpSync>>) => Promise<void>, user = USER_A) {
  const h = await httpSync(w.server.transport(user), user);
  try { await run(h); } finally { await h.close(); }
}

describe('B02 request size adaptation', () => {
  it('recovers 48 versions when content requests above 2100 bytes are refused', async () => world(async (w) => overHttp(w, async (h) => {
    const { d, ops } = await rivals(w, 24);
    h.limits.content = { request: 2100 };
    d.use(blind(h.transport));
    const report = await d.sync({});
    assert.equal(report.conflicts, 24);
    const calls = h.of('content');
    assert.equal(calls[0]!.status, 413);
    assert.equal(calls[0]!.request.items.length, 24);
    assert.ok(calls[1]!.bytes < calls[0]!.bytes && calls[1]!.request.items.length < 24);
    assert.ok(calls.filter((c) => c.status === 200).every((c) => c.bytes <= 2100));
    const versions = await d.conflicts();
    assert.equal(versions.length, 48);
    for (const o of ops) assert.ok(versions.some((v) => v.payload === o.payload));
    assert.equal(h.of('push').length, 1);
    d.use(h.transport);
    for (let i = 0; i < 2; i++) { await d.restart(); await d.sync({}); }
    assert.equal(h.of('push').length, 1);
    assert.equal((await d.conflicts()).length, 48);
  })));

  it('absorbs several successive refusals and keeps the learned size after a restart', async () => world(async (w) => overHttp(w, async (h) => {
    const { d } = await rivals(w, 40);
    h.limits.content = { request: 700 };
    let accepted = 0;
    h.state.drop = (c) => c.method === 'content' && ++accepted === 3;
    d.use(blind(h.transport));
    await assert.rejects(d.sync({}), code('unavailable'));
    const refused = h.of('content').filter((c) => c.status === 413);
    assert.ok(refused.length >= 3);
    for (let i = 1; i < refused.length; i++) assert.ok(refused[i]!.bytes < refused[i - 1]!.bytes);
    const kept = (await d.conflicts()).length;
    assert.ok(kept > 0 && kept < 80);
    h.state.drop = null;
    h.calls.length = 0;
    await d.restart();
    d.use(h.transport);
    await d.sync({});
    assert.ok(h.of('content')[0]!.bytes <= 700);
    assert.equal(h.of('push').length, 0);
    assert.equal((await d.conflicts()).length, 80);
    assert.equal(await metaCount(d.db, META.pendingConflict), 0);
  })));

  it('keeps fetched fragments when a later subdivision is lost', async () => world(async (w) => overHttp(w, async (h) => {
    const { d, ops } = await rivals(w, 3, '\\'.repeat(120_000));
    h.limits.content = { request: 500 };
    let n = 0;
    h.state.drop = (c) => c.method === 'content' && ++n === 4;
    d.use(blind(h.transport));
    await assert.rejects(d.sync({ limits: { content: 65536 } }), code('unavailable'));
    assert.ok((await metaCount(d.db, META.chunk)) > 0);
    h.state.drop = null;
    h.calls.length = 0;
    await d.restart();
    d.use(h.transport);
    await d.sync({ limits: { content: 65536 } });
    assert.ok(h.of('content')[0]!.request.items[0].offset > 0);
    const versions = await d.conflicts();
    for (const o of ops) assert.ok(versions.some((v) => v.payload === o.payload));
    assert.equal(h.of('push').length, 0);
  })));

  it('shrinks responses and fragments that exceed what the path accepts', async () => world(async (w) => overHttp(w, async (h) => {
    const d = await w.device();
    await d.sync();
    const r = await raw(w.server.transport(USER_A));
    const op = await r.folder('big', '"'.repeat(300_000));
    await r.push(op);
    h.limits.content = { response: 20_000 };
    d.use(h.transport);
    await d.sync({});
    assert.ok(h.of('content').some((c) => c.request.fragmentBytes !== undefined && c.status === 200));
    assert.equal((await d.store.getFolder('big'))!.name, '"'.repeat(300_000));
    await assert.rejects(h.transport.content({ ...r.at, items: [{ entityKind: 'folder', entityId: 'big', revision: 1, digest: op.digest, offset: 0 }], fragmentBytes: 10 }), code('invalid_request'));
  })));

  it('reduces page rows when the smallest response budget is still too large', async () => world(async (w) => {
    const d = await w.device();
    await d.sync();
    const r = await raw(w.server.transport(USER_A));
    await r.push(...(await Promise.all(Array.from({ length: 40 }, (_, i) => r.folder(`f${i}`, `F${i}`)))));
    const base = d.transport;
    const rows: number[] = [];
    d.use({ ...base, pull: async (q) => {
      const page = await base.pull(q);
      rows.push(q.limit);
      if (page.entities.length > 10) throw new InvalidSyncResponse('response_too_large');
      return page;
    } });
    assert.equal((await d.sync({})).pulled, 40);
    assert.ok(rows[rows.length - 1]! <= 10);
  }));

  it('recovers from a page that exceeds the contract without accepting it', async () => world(async (w) => {
    const d = await w.device();
    await d.sync();
    const r = await raw(w.server.transport(USER_A));
    await r.push(...(await Promise.all(Array.from({ length: 20 }, (_, i) => r.folder(`f${i}`, 'x'.repeat(5000))))));
    const base = d.transport;
    d.use({ ...base, pull: (q) => base.pull({ ...q, maxBytes: SYNC_LIMITS.responseBytes }) });
    assert.equal((await d.sync({ limits: { page: 65536 } })).pulled, 20);
    assert.ok(JSON.parse((await readSyncMeta(d.db, META.limits))!).pageRows.value < 20);
  }));

  for (const method of ['pull', 'snapshot'] as const) {
    it(`trims optional known digests from an oversized ${method} request`, async () => world(async (w) => overHttp(w, async (h) => {
      const { d, base } = await rivals(w, 120);
      d.use(blind(base));
      assert.equal((await d.sync({})).conflicts, 120);
      const before = await d.conflicts();
      if (method === 'snapshot') await writeSyncMeta(d.db, SYNC_META_REPAIR, '1');
      h.limits[method] = { request: 1500 };
      d.use(h.transport);
      await d.sync({});
      const calls = h.of(method);
      assert.equal(calls[0]!.request.known.length, 120);
      assert.equal(calls[0]!.status, 413);
      assert.ok(calls[1]!.bytes < calls[0]!.bytes);
      assert.ok(calls.some((c) => c.status === 200 && c.bytes <= 1500));
      assert.equal(h.of('push').length, 0);
      assert.deepEqual(await d.conflicts(), before);
      h.calls.length = 0;
      await d.restart();
      await writeSyncMeta(d.db, SYNC_META_REPAIR, '1');
      await d.sync({});
      assert.ok(h.of('snapshot')[0]!.bytes <= 1500);
    })));
  }

  it('reports a single unsendable reference and still serves the others', async () => world(async (w) => {
    const { d, ops, base } = await rivals(w, 4);
    const stuck = ops[1]!;
    let tries = 0;
    const s = spy(base, (m, q) => {
      if (m === 'content' && q.items.some((i: any) => i.entityId === stuck.entityId)) { tries++; throw new SyncTransportError('batch_too_large'); }
    });
    d.use(blind(s.transport));
    await assert.rejects(d.sync({}), code('response_too_large'));
    assert.ok(tries <= MAX_READ_ATTEMPTS * 2, String(tries));
    assert.equal((await d.conflicts()).length, 6);
    assert.equal(await metaCount(d.db, META.pendingConflict), 1);
    assert.equal((await d.client.status()).state, 'intervention');
    const free = await d.store.createFolder('independent');
    tries = 0;
    await d.restart();
    d.use(s.transport);
    await assert.rejects(d.sync({}), code('response_too_large'));
    assert.ok(tries <= 2, String(tries));
    assert.ok(w.server.entity(USER_A, 'preview', 'folder', free.id));
    assert.ok(s.of('push').slice(1).every((e) => e.request.ops.every((o: any) => o.entityId !== stuck.entityId)));
    d.use(base);
    await d.sync({});
    assert.equal((await d.conflicts()).length, 8);
    assert.equal(await metaCount(d.db, META.pendingConflict), 0);
  }));

  it('follows a limit that changes between sessions', async () => world(async (w) => overHttp(w, async (h) => {
    const { d } = await rivals(w, 20);
    let now = Date.now();
    h.limits.content = { request: 600 };
    d.use(blind(h.transport));
    await d.sync({ now: () => now });
    const learned = JSON.parse((await readSyncMeta(d.db, META.limits))!).contentItems.value;
    const r = await raw(w.server.transport(USER_A), 'second');
    for (let i = 0; i < 20; i++) await d.store.createFolder(`d${i}`);
    await r.push(...(await largeRivals(d, 'again')).slice(-20).map((o, i) => ({ ...o, opId: `s${i}`, seq: i + 1 })));
    h.limits.content = { request: 100_000 };
    now += 2 * DAY_MS;
    h.calls.length = 0;
    await d.restart();
    assert.equal((await d.sync({ now: () => now })).conflicts, 20);
    assert.ok(h.of('content')[0]!.request.items.length > learned);
  })));

  it('adapts independently for several accounts and the Dev variant', async () => world(async (w) => {
    const a = await rivals(w, 12);
    const b = await rivals(w, 12, 'other', USER_B);
    for (const [x, user, limit] of [[a, USER_A, 800], [b, USER_B, 1200]] as const) {
      await overHttp(w, async (h) => {
        h.limits.content = { request: limit };
        x.d.use(blind(h.transport));
        assert.equal((await x.d.sync({})).conflicts, 12);
        assert.equal((await x.d.conflicts()).length, 24);
      }, user);
    }
    const previous = process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
    process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'dev';
    const dev = await new Device(join(w.dir, 'dev.db'), USER_A, 'dev-space', w.server.transport(USER_A)).open();
    const h = await httpSync(w.server.transport(USER_A), USER_A, 'dev');
    try {
      dev.use(h.transport);
      await dev.sync();
      for (let i = 0; i < 12; i++) await dev.store.createFolder(`v${i}`);
      const t: SyncTransport = w.server.transport(USER_A);
      const scope = { protocol: 2, expectedUserId: USER_A, appId: 'dev' as const, installId: 'rival-dev' };
      const o = await t.open({ ...scope, restoreEpoch: 0, cursor: null, settledSeq: 0 });
      const at = { ...scope, generation: o.generation };
      const snap = await t.snapshot({ ...at, page: null, limit: 200 });
      await t.completeReconcile({ ...at, cursor: snap.resumeCursor, settledSeq: 0 });
      await t.push({ ...at, settledSeq: 0, ops: await largeRivals(dev, 'dev') });
      h.limits.content = { request: 700 };
      dev.use(blind(h.transport));
      assert.equal((await dev.sync({})).conflicts, 12);
      assert.ok(h.of('content').every((c) => c.request.appId === 'dev'));
      assert.equal((await dev.conflicts()).length, 24);
    } finally {
      await h.close();
      await dev.db.close();
      if (previous === undefined) delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT; else process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = previous;
    }
  }));
});
