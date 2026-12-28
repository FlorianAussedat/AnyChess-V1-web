import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SupabaseCloudAuth } from '../../../cloud/SupabaseCloud.ts';
import { pruneAckedSyncOps, syncPayloadDigest } from '../../sync/outbox.ts';
import { canonicalJson } from '../../sync/payload.ts';
import { SYNC_LIMITS, SYNC_RPC, syncErrorDisposition, SyncTransportError, type RemoteOp } from '../../sync/remote/contract.ts';
import { remoteOpFromOutbox } from '../../sync/remote/session.ts';
import { ARCHIVED_PAYLOAD } from '../../sync/technical.ts';
import { checkContent } from '../../sync/remote/validate.ts';
import { createSupabaseSyncTransport, SUPABASE_SYNC_LIMITS } from '../../sync/remote/supabaseTransport.ts';
import { PLAIN_PGN, RICH_PGN } from '../lot05d1Fixture.ts';
import { code, converged, localWorld, pgn, rawInstall, settle, trio } from './fixture.ts';
import { entity, localToken, PgConnection, until, rawHttp, rawRpc, signIn, space, sql, stack } from './stack.ts';

async function folderOp(opId: string, seq: number, id: string, name = 'Dossier', baseRevision = 0): Promise<RemoteOp> {
  const payload = canonicalJson({ v: 2, id, name, parentId: null, systemKey: null, sortIndex: null, createdAt: 1, updatedAt: 1 });
  return { opId, seq, entityKind: 'folder', entityId: id, kind: 'upsert', baseRevision, payloadVersion: 2, payload, digest: await syncPayloadDigest(payload) };
}

/** A valid v2 folder whose payload is exactly `bytes` long. */
async function sized(opId: string, seq: number, id: string, bytes: number, fill = 'x'): Promise<RemoteOp> {
  const empty = (await folderOp(opId, seq, id, '')).payload.length;
  const unit = JSON.stringify(fill).length - 2;
  const count = Math.floor((bytes - empty) / unit);
  const op = await folderOp(opId, seq, id, fill.repeat(count) + 'x'.repeat(bytes - empty - count * unit));
  assert.equal(op.payload.length, bytes);
  return op;
}

describe('05D.2A Supabase transport', () => {
  it('refuses to start outside the harness, off loopback or with a privileged key', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const base = { url: stack.apiUrl, apiKey: stack.anonKey, auth: s.auth, userId: account.id, appId: 'preview' as const, harness: true };
      assert.throws(() => createSupabaseSyncTransport({ ...base, harness: false }), /remote_sync_disabled/);
      for (const url of ['https://example.supabase.co', 'http://localhost:56521', 'http://10.0.0.1', 'http://127.0.0.1.example.com',
        'http://user@127.0.0.1:1', 'http://127.0.0.1:1/x', 'file:///tmp/x', 'nope']) {
        assert.throws(() => createSupabaseSyncTransport({ ...base, url }), /remote_sync_endpoint/, url);
      }
      assert.throws(() => createSupabaseSyncTransport({ ...base, apiKey: stack.serviceKey }), /remote_sync_key/);
      assert.throws(() => createSupabaseSyncTransport({ ...base, apiKey: 'sb_secret_x' }), /remote_sync_key/);
      assert.throws(() => createSupabaseSyncTransport({ ...base, apiKey: s.auth.token()! }), /remote_sync_key/);
    });
  });

  it('calls the seven RPCs through PostgREST and round-trips Unicode payloads', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      const b = await w.install(account);
      const text = 'Échecs ♞ 😀 "guillemets" \\ barre\ttab   fin';
      const folder = await a.store.createFolder(text);
      const game = await a.import(RICH_PGN, folder.id);
      await a.store.updateGameMoveComment(game.id, 2, 'Commentaire « spécial » 😀 \\ "x"');
      await a.sync();
      await b.sync();
      assert.equal((await b.store.getFolder(folder.id))!.name, text.trim());
      await a.store.renameGame(game.id, 'Renommée');
      a.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(a.sync({}), code('unavailable'));
      await settle([a, b]);
      await converged([a, b]);
      await a.store.renameGame(game.id, 'Version A');
      await b.store.renameGame(game.id, 'Version B');
      await a.sync({});
      // B discovers the conflict on push, so it reads the remote version through content.
      const base = b.transport;
      const held = { ...base, pull: async (q: Parameters<typeof base.pull>[0]) => {
        const page = await base.pull({ ...q, limit: 1 });
        return { ...page, entities: [], cursor: q.cursor, hasMore: false, rangeCount: 0, pageHash: '000000000000' };
      } };
      b.use(held);
      await b.sync({});
      b.use(base);
      assert.equal((await b.client.conflicts()).length, 1);
      const used = new Set([...a.meter.calls, ...b.meter.calls].map((c) => c.rpc));
      assert.deepEqual([...used].sort(), Object.values(SYNC_RPC).sort());
    });
  });

  it('maps PostgreSQL and HTTP errors', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      const r = await rawInstall(d.transport, account.id);
      await assert.rejects(r.t.open({ ...r.scope, protocol: 1, restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('unsupported_protocol'));
      await assert.rejects(r.t.pull({ ...r.at, generation: r.generation + 1, cursor: r.cursor, limit: 1 }), code('stale_generation'));
      await assert.rejects(r.t.pull({ ...r.at, cursor: 'garbage', limit: 1 }), code('invalid_cursor'));
      await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 201 }), code('invalid_request'));
      await assert.rejects(r.t.push({ ...r.at, settledSeq: 0, ops: [] }), code('invalid_request'));
      await assert.rejects(r.t.open({ ...r.scope, installId: 'a\u0000b', restoreEpoch: 0, cursor: null, settledSeq: 0 }), code('invalid_request'));

      const cases: Array<[number, string, string]> = [
        [500, '{"code":"57014","message":"canceling statement due to statement timeout"}', 'unavailable'],
        [500, '{"code":"40P01","message":"deadlock detected"}', 'unavailable'],
        [409, '{"code":"40001","message":"could not serialize access"}', 'unavailable'],
        [502, '<html>bad gateway</html>', 'unavailable'],
        [503, '{"code":"PGRST002","message":"schema cache"}', 'unavailable'],
        [504, '', 'unavailable'],
        [408, '', 'unavailable'],
        [413, '<html>too large</html>', 'batch_too_large'],
        [429, '{}', 'rate_limited'],
        [404, '{"code":"PGRST202","message":"missing"}', 'unsupported_protocol'],
        [403, '{"code":"42501","message":"permission denied"}', 'forbidden'],
        [403, '{"code":"42501","message":"permission denied for function anychess_sync_v1_pull"}', 'service_disabled'],
        [400, '{"code":"P0001","message":"anychess_sync:owner_mismatch"}', 'owner_mismatch'],
        [400, '{"code":"P0001","message":"anychess_sync:unknown"}', 'invalid_request'],
      ];
      for (const [status, body, expected] of cases) {
        d.proxy.fault('pull', { kind: 'status', status, body });
        await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1 }), code(expected), String(status));
      }
      d.proxy.fault('pull', { kind: 'status', status: 429, headers: { 'retry-after': '7' } });
      await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1 }), (e: SyncTransportError) => e.retryAfterMs === 7000);
      await d.sync();
      await r.t.push({ ...r.at, settledSeq: 0, ops: [await folderOp('one', 1, 'one')] });
      for (const body of ['not json', 'null', '[]', '{"entities":[]}']) {
        d.proxy.fault('pull', { kind: 'body', body });
        await assert.rejects(d.sync({}), (e: SyncTransportError) => syncErrorDisposition(e.code) === 'retry', body);
        assert.equal(await d.store.getFolder('one'), null);
      }
      assert.equal(d.proxy.pendingFaults, 0);
      await d.sync({});
      assert.ok(await d.store.getFolder('one'));
    });
  });

  it('reports a real statement timeout and a missing RPC', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const r = await rawInstall(s.transport(), account.id);
      sql('alter function public.anychess_sync_v1_pull(jsonb) rename to anychess_hidden; notify pgrst, \'reload schema\';');
      try {
        await until(async () => (await rawRpc('pull', s.auth.token()!, { ...r.at, cursor: r.cursor, limit: 1 })).status === 404, 'schema reload');
        await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1 }), code('unsupported_protocol'));
      } finally {
        sql('alter function public.anychess_hidden(jsonb) rename to anychess_sync_v1_pull; notify pgrst, \'reload schema\';');
        await until(async () => (await rawRpc('pull', s.auth.token()!, { ...r.at, cursor: r.cursor, limit: 1 })).status === 200, 'schema reload');
      }
      const holder = new PgConnection();
      try {
        await holder.run(`begin; select 1 from anychess_sync.spaces where user_id = '${account.id}' for update;`);
        const started = Date.now();
        await assert.rejects(r.t.pull({ ...r.at, cursor: r.cursor, limit: 1 }), code('unavailable'));
        assert.ok(Date.now() - started >= 7000);
        await holder.run('rollback;');
      } finally {
        holder.close();
      }
      await r.t.pull({ ...r.at, cursor: r.cursor, limit: 1 });
    });
  });

  it('times out and recovers from lost, truncated and delayed responses', async () => {
    await localWorld(async (w) => {
      const { account, a, all } = await trio(w);
      a.connect({ timeoutMs: 400 });
      for (const [i, kind] of (['drop-before', 'drop-after', 'truncate', 'hang-before', 'hang-after'] as const).entries()) {
        const game = await a.import(pgn(i, 'note'));
        a.proxy.fault('push', { kind });
        await assert.rejects(a.sync({}), code('unavailable'), kind);
        const ops = await a.pending();
        assert.equal(ops[0]!.status, 'retry');
        assert.equal(ops[0]!.last_error, 'unavailable');
        await a.restart();
        await a.sync({});
        assert.equal(entity(account.id, 'game', game.id)!.revision, 1);
      }
      a.connect();
      await settle(all);
      await converged(all);
      assert.equal(space(account.id)!.head, 10);
    });
  });

  it('is idempotent and keeps acknowledgements on both sides', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const a = await w.install(account);
      await a.sync();
      const game = await a.import(PLAIN_PGN);
      a.proxy.fault('push', { kind: 'drop-after' });
      await assert.rejects(a.sync({}), code('unavailable'));
      const [op] = await a.pending();
      const installId = op!.origin_install_id;
      const at = { protocol: 2, expectedUserId: account.id, appId: 'preview' as const, installId, generation: 1 };
      const remote = remoteOpFromOutbox(op!, 2);
      const [looked] = (await a.transport.lookup({ ...at, ops: [remote] })).results;
      const [again] = (await a.transport.push({ ...at, settledSeq: 0, ops: [remote] })).results;
      assert.deepEqual(again, looked);
      assert.equal(again!.outcome === 'applied' && again.replayed, true);
      const other = { ...remote, baseRevision: 1 };
      assert.deepEqual((await a.transport.push({ ...at, settledSeq: 0, ops: [other] })).results[0], { opId: op!.op_id, outcome: 'rejected', code: 'op_id_reused' });

      // An unsettled receipt survives compaction beyond 180 days.
      sql(`update anychess_sync.receipts set created_at = now() - interval '400 days' where user_id = '${account.id}'; select anychess_sync.compact();`);
      assert.equal(space(account.id)!.receipts, 1);
      await a.sync({});
      const [acked] = await a.ops();
      assert.equal(acked!.status, 'acked');
      assert.equal(acked!.ack_proof, `ack:${op!.op_id}:${op!.digest}`);
      assert.equal(acked!.payload, ARCHIVED_PAYLOAD);
      assert.equal(acked!.digest, op!.digest);
      assert.equal(await pruneAckedSyncOps(a.db, Date.now() + 179 * 86400_000), 0);
      assert.equal(entity(account.id, 'game', game.id)!.revision, 1);
      await a.sync({});
      sql('select anychess_sync.compact();');
      assert.equal(space(account.id)!.receipts, 0);
      const [stale] = (await a.transport.push({ ...at, settledSeq: 0, ops: [remote] })).results;
      assert.equal(stale!.outcome === 'conflict' && stale.reason, 'stale_operation');
    });
  });

  it('enforces batch, payload and page limits', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const s = await signIn(account);
      const r = await rawInstall(s.transport(), account.id);
      const push = (ops: RemoteOp[]) => r.t.push({ ...r.at, settledSeq: 0, ops });
      const many = await Promise.all(Array.from({ length: 51 }, (_, i) => folderOp(`m${i}`, i + 1, `f${i}`)));
      await assert.rejects(push(many), code('batch_too_large'));
      const big = await Promise.all([1, 2, 3].map((i) => sized(`b${i}`, 100 + i, `g${i}`, 800_000)));
      await assert.rejects(push(big), code('batch_too_large'));
      const [tooLarge] = (await push([await sized('t', 200, 'gt', SYNC_LIMITS.payloadBytes + 1)])).results;
      assert.deepEqual(tooLarge, { opId: 't', outcome: 'rejected', code: 'payload_too_large' });
      assert.equal(space(account.id)!.head, 0);

      // A full-size payload made of characters that expand when escaped.
      const max = await sized('max', 300, 'gmax', SYNC_LIMITS.payloadBytes, '"');
      assert.equal((await push([max])).results[0]!.outcome, 'applied');
      const page = await r.t.pull({ ...r.at, cursor: r.cursor, limit: 200 });
      const deferred = page.entities[0]!;
      assert.equal(deferred.content, 'deferred');
      assert.equal(deferred.bytes, SYNC_LIMITS.payloadBytes);
      assert.ok(Buffer.byteLength(JSON.stringify(page)) <= SUPABASE_SYNC_LIMITS.pageBytes);
      const parts: Uint8Array[] = [];
      for (let offset = 0; offset < deferred.bytes!;) {
        const items = [{ entityKind: deferred.entityKind, entityId: deferred.entityId, revision: deferred.revision, digest: deferred.digest, offset }];
        const response = await r.t.content({ ...r.at, items });
        assert.ok(Buffer.byteLength(JSON.stringify(response)) <= SUPABASE_SYNC_LIMITS.pageBytes);
        const [chunk] = checkContent(response, items, SYNC_LIMITS.responseBytes);
        assert.ok(chunk && !('missing' in chunk));
        parts.push(chunk.bytes);
        offset += chunk.bytes.length;
      }
      assert.equal(Buffer.concat(parts).toString('utf8'), max.payload);

      for (let i = 0; i < 5; i++) {
        const batch = await Promise.all(Array.from({ length: 50 }, (_, j) => folderOp(`p${i}-${j}`, 1000 + i * 50 + j, `p${i}-${j}`)));
        await push(batch);
      }
      const first = await r.t.pull({ ...r.at, cursor: page.cursor, limit: 200 });
      assert.equal(first.entities.length, 200);
      assert.equal(first.hasMore, true);
      const second = await r.t.pull({ ...r.at, cursor: first.cursor, limit: 200 });
      assert.equal(second.entities.length, 50);
      assert.equal(second.hasMore, false);

      const bytes = await Promise.all([1, 2, 3, 4].map((i) => sized(`y${i}`, 2000 + i, `y${i}`, 700_000, 'y')));
      await push(bytes.slice(0, 2));
      await push(bytes.slice(2));
      const bounded = await r.t.pull({ ...r.at, cursor: second.cursor, limit: 200 });
      assert.equal(bounded.entities.length, 1);
      assert.equal(bounded.hasMore, true);
      assert.ok(Buffer.byteLength(JSON.stringify(bounded)) <= SUPABASE_SYNC_LIMITS.pageBytes);
    });
  });

  it('splits a batch refused with HTTP 413', async () => {
    await localWorld(async (w) => {
      const { a, all } = await trio(w);
      for (let i = 0; i < 8; i++) await a.store.createFolder(`F${i}`);
      a.proxy.fault('push', { kind: 'status', status: 413, body: '<html/>' });
      const report = await a.sync({});
      assert.equal(report.pushed, 8);
      await settle(all);
      await converged(all);
    });
  });

  it('refreshes an expired access token once and stops when refresh is refused', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const d = await w.install(account);
      await d.sync();
      const saved = d.session.saved!;
      await d.session.hydrate({ ...saved, accessToken: localToken(account.id, -60) });
      d.connect();
      await d.import(PLAIN_PGN);
      assert.equal((await d.sync({})).pushed, 1);
      assert.notEqual(d.session.auth.token(), localToken(account.id, -60));

      // A token the client believes valid but the server rejects.
      await d.session.hydrate({ ...d.session.saved!, accessToken: `${localToken(account.id, 3600)}x` });
      d.connect();
      d.meter.reset();
      await d.sync({});
      assert.deepEqual(d.meter.calls.map((c) => c.status), [401, 200]);

      await d.session.hydrate({ ...d.session.saved!, accessToken: localToken(account.id, -60), refreshToken: 'invalid' });
      d.connect();
      await d.import(RICH_PGN);
      await assert.rejects(d.sync({}), code('unauthenticated'));
      assert.ok((await d.pending()).every((o) => o.status === 'pending'));
      await d.session.signIn();
      await d.sync({});
      assert.deepEqual(await d.pending(), []);
    });
  });

  it('works with a session created by the application sign-up', async () => {
    const auth = new SupabaseCloudAuth();
    const result = await auth.signUp(`signup-${Date.now()}@example.test`, 'Fixture-password-1');
    assert.ok(result.ok, JSON.stringify(result));
    try {
      const t = createSupabaseSyncTransport({ url: stack.apiUrl, apiKey: stack.anonKey, auth, userId: result.user.id, appId: 'preview', harness: true });
      await rawInstall(t, result.user.id);
      assert.ok(space(result.user.id));
    } finally {
      sql(`delete from auth.users where id = '${result.user.id}';`);
    }
  });

  it('rejects anonymous and service-role callers', async () => {
    await localWorld(async (w) => {
      const account = await w.account();
      const request = { protocol: 2, expectedUserId: account.id, appId: 'preview', installId: 'i', restoreEpoch: 0, cursor: null, settledSeq: 0 };
      for (const method of Object.keys(SYNC_RPC) as Array<keyof typeof SYNC_RPC>) {
        assert.equal((await rawRpc(method, stack.anonKey, request)).status, 401);
        const service = await rawHttp(`/rest/v1/rpc/${SYNC_RPC[method]}`, { token: stack.serviceKey, headers: { apikey: stack.serviceKey }, body: { p_request: request } });
        assert.equal(service.status, 403);
        const anonymous = await rawRpc(method, localToken(account.id, 600, { is_anonymous: true }), request);
        assert.equal(anonymous.json.message, 'anychess_sync:unauthenticated');
      }
      assert.equal(space(account.id), undefined);
    });
  });
});
