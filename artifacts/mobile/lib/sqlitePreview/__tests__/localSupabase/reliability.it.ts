/** 05D.2A bis checks that need the real stack. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { syncPayloadDigest } from '../../sync/outbox.ts';
import { canonicalJson } from '../../sync/payload.ts';
import { jsonStringBytes, SYNC_LIMITS, SyncTransportError, type RemoteOp } from '../../sync/remote/contract.ts';
import { readRetryDeadline } from '../../sync/remote/limits.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { blind } from '../lot05d2aBisFixture.ts';
import { code, localWorld, rawInstall } from './fixture.ts';
import { entity, lit, localToken, rows, signIn, space, sql } from './stack.ts';

async function folder(opId: string, seq: number, id: string, name: string, baseRevision = 0): Promise<RemoteOp> {
  const payload = canonicalJson({ v: 2, id, name, parentId: null, systemKey: null, sortIndex: null, createdAt: 1, updatedAt: 1 });
  return { opId, seq, entityKind: 'folder', entityId: id, kind: 'upsert', baseRevision, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) };
}

describe('05D.2A bis reliability on local Supabase', () => {
  it('measures serialized sizes like the client', () => {
    for (const s of ['', 'abc', 'é♞😀', '"\\\n\t\u0001\u001f', '\u2028/', JSON.stringify({ a: '"\\' })]) {
      assert.equal(Number(sql(`select anychess_sync.json_bytes(${lit(s)});`)), jsonStringBytes(s), JSON.stringify(s));
    }
  });

  it('keeps pages, snapshots and content within the requested budget', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const r = await rawInstall(s.transport(), account.id);
      for (let i = 0; i < 6; i++) await r.t.push({ ...r.at, settledSeq: 0, ops: [await folder(`o${i}`, i + 1, `f${i}`, '"\\é'.repeat(20_000))] });
      for (const maxBytes of [SYNC_LIMITS.minResponseBytes, 200_000, SYNC_LIMITS.responseBytes]) {
        let cursor = r.cursor;
        let seen = 0;
        for (;;) {
          const page = await r.t.pull({ ...r.at, cursor, limit: 200, maxBytes });
          assert.ok(Buffer.byteLength(JSON.stringify(page)) <= maxBytes);
          seen += page.entities.length;
          for (const e of page.entities.filter((x) => x.content === 'deferred')) {
            const c = await r.t.content({ ...r.at, maxBytes, items: [{ entityKind: e.entityKind, entityId: e.entityId, revision: e.revision, digest: e.digest, offset: 0 }] });
            assert.ok(Buffer.byteLength(JSON.stringify(c)) <= maxBytes);
          }
          cursor = page.cursor;
          if (!page.hasMore) break;
        }
        assert.equal(seen, 6);
      }
      await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1, maxBytes: 1000 }), code('invalid_request'));
      await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1, maxBytes: SYNC_LIMITS.responseBytes + 1 }), code('invalid_request'));
    });
  });

  it('stores one copy of a pinned version and releases it once settled', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      const b = await w.install(account);
      const g = await a.import(PLAIN_PGN);
      await a.sync();
      await b.sync();
      await a.store.renameGame(g.id, 'A');
      await a.sync({});
      const original = entity(account.id, 'game', g.id)!;
      await b.store.renameGame(g.id, 'B');
      const base = b.transport;
      b.use(blind(base));
      b.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(b.sync({}), code('unavailable'));
      b.use(base);
      const n = (t: string) => Number(sql(`select count(*) from anychess_sync.${t} where user_id = '${account.id}';`));
      assert.deepEqual([n('versions'), n('blobs')], [1, 0]);
      await a.store.renameGame(g.id, 'A2');
      await a.sync({});
      assert.deepEqual([n('versions'), n('blobs')], [1, 1]);
      sql(`update anychess_sync.receipts set created_at = now() - interval '400 days' where user_id = '${account.id}';
           update anychess_sync.installations set last_seen_at = now() - interval '400 days' where user_id = '${account.id}';
           select anychess_sync.compact();`);
      assert.equal(n('versions'), 1);
      await b.sync({});
      const [c] = await b.client.conflicts();
      assert.equal(c!.remote!.payload, original.payload);
      assert.equal(c!.current!.revision, 3);
      await b.sync({});
      sql('select anychess_sync.compact();');
      assert.deepEqual([n('versions'), n('blobs')], [0, 0]);
    });
  });

  it('compacts in bounded slices', async () => {
    await localWorld(async (w) => {
      sql('delete from anychess_sync.spaces;');
      for (let i = 0; i < 3; i++) {
        const account = await w.account();
        await rawInstall((await signIn(account)).transport(), account.id);
      }
      let r = JSON.parse(sql('select anychess_sync.compact_slice(null, \'\', 2);'));
      assert.equal(r.spaces, 2);
      r = JSON.parse(sql(`select anychess_sync.compact_slice('${r.nextUser}', '${r.nextApp}', 2);`));
      assert.deepEqual([r.spaces, r.nextUser], [1, null]);
      assert.throws(() => sql("select anychess_sync.compact_slice(null, '', 2, interval '1 day');"), /retention_too_short/);
    });
  });

  it('subdivides a lookup refused with HTTP 413', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      await a.sync();
      for (let i = 0; i < 10; i++) await a.store.createFolder(`F${i}`);
      a.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(a.sync({}), code('unavailable'));
      for (let i = 0; i < 3; i++) a.proxy.fault('lookup', { kind: 'status', status: 413, body: '<html/>' });
      a.meter.reset();
      const r = await a.sync({});
      assert.equal(r.pushed, 10);
      assert.equal(a.meter.calls.filter((c) => c.rpc.endsWith('_push')).length, 0);
      assert.equal(space(account.id)!.head, 10);
    });
  });

  it('classifies a renewal outage and a rate limit from the real auth client', async (t) => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      await d.sync();
      await d.import(RICH_PGN);
      const real = globalThis.fetch;
      let clock = Date.now();
      t.mock.method(Date, 'now', () => clock);
      const now = () => clock;
      for (const [status, expected, reason] of [[503, 'unavailable', 'refresh_unavailable'], [429, 'rate_limited', 'refresh_unavailable']] as const) {
        await d.session.hydrate({ ...d.session.saved!, accessToken: `${localToken(account.id, 3600)}x` });
        d.connect({ now });
        globalThis.fetch = (async (input: any, init?: any) => String(input).includes('grant_type=refresh_token')
          ? new Response('{}', { status, headers: { 'retry-after': '180' } }) : real(input, init)) as typeof fetch;
        try {
          await assert.rejects(d.sync({ now, random: () => 0 }), (e: SyncTransportError) => e.code === expected && e.reason === reason && e.retryAfterMs === 180_000);
        } finally {
          globalThis.fetch = real;
        }
        assert.equal((await readRetryDeadline(d.db))!.at, clock + 180_000);
        assert.ok((await d.pending()).every((o) => o.status === 'pending'));
        await d.restart();
        d.meter.reset();
        clock += 179_999;
        await assert.rejects(d.sync({ now }), (e: SyncTransportError) => e.code === expected && e.retryAfterMs === 1);
        assert.equal(d.meter.requests, 0);
        clock += 1;
        await d.session.hydrate(d.session.saved!);
        d.connect({ now });
        await d.sync({ now });
        assert.deepEqual(await d.pending(), []);
        assert.equal(await readRetryDeadline(d.db), null);
        await d.import(PLAIN_PGN.replace('Rapide', `R${status}`));
      }
    });
  });

  it('keeps the final payload contract in the database', () => {
    const kinds = rows<{ entity_kind: string; min_payload: number; max_payload: number }>('select entity_kind, min_payload, max_payload from anychess_sync.entity_kinds order by rank');
    assert.deepEqual(kinds.map((k) => [k.entity_kind, k.min_payload, k.max_payload]), [['folder', 2, 2], ['game', 2, 2], ['annotation', 2, 2]]);
  });
});
