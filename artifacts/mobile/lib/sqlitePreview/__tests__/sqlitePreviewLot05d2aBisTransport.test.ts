/** 05D.2A bis: error classification (A12), Retry-After (A13) and telemetry (A14). */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { SupabaseCloudAuth } from '../../cloud/SupabaseCloud.ts';
import type { CloudSession } from '../../cloud/types.ts';
import { SYNC_LIMITS, syncErrorDisposition, syncRetryDelayMs, SyncTransportError, type OpenRequest } from '../sync/remote/contract.ts';
import { readRetryDeadline } from '../sync/remote/limits.ts';
import { syncErrorFromRpc } from '../sync/remote/rpcTransport.ts';
import { createSupabaseSyncTransport, parseRetryAfter, type SupabaseSyncAuth, type SupabaseSyncExchange, type SupabaseSyncTransportOptions } from '../sync/remote/supabaseTransport.ts';
import { PLAIN_PGN, USER_A, USER_B, world } from './lot05d1Fixture.ts';
import { code, pair, spy } from './lot05d2aBisFixture.ts';

const jwt = (body: object) => `e30.${Buffer.from(JSON.stringify(body)).toString('base64url')}.sig`;
const KEY = jwt({ role: 'anon' });
const token = (sub = USER_A, exp = Math.floor(Date.now() / 1000) + 3600) => jwt({ sub, role: 'authenticated', exp });
const request: OpenRequest = { protocol: 2, expectedUserId: USER_A, appId: 'preview', installId: 'i', restoreEpoch: 0, cursor: null, settledSeq: 0 };
const ok = () => new Response('{"protocol":2}', { status: 200 });
const denied = () => new Response('{"code":"PGRST303"}', { status: 401 });

function transport(auth: SupabaseSyncAuth, f: () => Response | Promise<Response>, extra: Partial<SupabaseSyncTransportOptions> = {}) {
  return createSupabaseSyncTransport({ url: 'http://127.0.0.1:9', apiKey: KEY, auth, userId: USER_A, appId: 'preview', fetch: (async () => f()) as typeof fetch, timeoutMs: 1000, harness: true, ...extra });
}

const simple = (): SupabaseSyncAuth => ({
  ensureAccessToken: async () => ({ status: 'ready', token: token(), userId: USER_A }),
  refreshSession: async () => true,
  getUser: async () => ({ id: USER_A }),
});

const cause = (c: string, reason: string) => (e: unknown) => {
  assert.ok(e instanceof SyncTransportError, String(e));
  assert.deepEqual([e.code, e.reason], [c, reason]);
  return true;
};

describe('A12 error classification', () => {
  const realFetch = globalThis.fetch;
  const env = { url: process.env.EXPO_PUBLIC_SUPABASE_URL, key: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY };
  let refresh: () => Response | Promise<Response>;
  beforeEach(() => {
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = KEY;
    globalThis.fetch = (async (input: unknown) => {
      if (String(input).includes('grant_type=refresh_token')) return refresh();
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const [k, v] of [['EXPO_PUBLIC_SUPABASE_URL', env.url], ['EXPO_PUBLIC_SUPABASE_ANON_KEY', env.key]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
  async function session(access = token()) {
    let saved: CloudSession | null = { accessToken: access, refreshToken: 'r', user: { id: USER_A, email: 'a@example.test' } };
    const auth = new SupabaseCloudAuth({ load: async () => saved, save: async (s) => void (saved = s) });
    await auth.hydrate();
    return { auth, swap: (s: CloudSession) => { saved = s; } };
  }
  const renewed = () => new Response(JSON.stringify({ access_token: token(USER_A, Math.floor(Date.now() / 1000) + 7200), refresh_token: 'r2', user: { id: USER_A, email: 'a@example.test' } }));

  it('treats 401 then 503 as a temporary outage and recovers', async () => {
    const { auth } = await session();
    refresh = () => new Response('{}', { status: 503 });
    await assert.rejects(transport(auth, denied).open(request), cause('unavailable', 'refresh_unavailable'));
    refresh = renewed;
    let n = 0;
    assert.deepEqual(await transport(auth, () => (n++ ? ok() : denied())).open(request), { protocol: 2 });
  });

  it('honours 429 during renewal', async (t) => {
    let clock = Date.now();
    t.mock.method(Date, 'now', () => clock);
    const now = () => clock;
    const { auth } = await session();
    let refreshes = 0;
    refresh = () => { refreshes++; return new Response('{}', { status: 429, headers: { 'retry-after': '180' } }); };
    await assert.rejects(transport(auth, denied, { now }).open(request), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 180_000);
    assert.equal(refreshes, 1);
    clock += 30_000;
    await assert.rejects(transport(auth, denied, { now }).open(request), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 150_000);
    assert.equal(refreshes, 1);
    refresh = () => { refreshes++; return new Response('{}', { status: 429, headers: { 'retry-after': '40' } }); };
    const expired = await session(token(USER_A, 1));
    await assert.rejects(transport(expired.auth, ok, { now }).open(request), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 40_000);
    clock += 39_000;
    await assert.rejects(transport(expired.auth, ok, { now }).open(request), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 1_000);
    assert.equal(refreshes, 2);
    clock += 1_000;
    refresh = () => { refreshes++; return renewed(); };
    assert.deepEqual(await transport(expired.auth, ok, { now }).open(request), { protocol: 2 });
    assert.equal(refreshes, 3);
  });

  it('reports an interrupted renewal as offline', async () => {
    const { auth } = await session();
    refresh = () => { throw new TypeError('fetch failed'); };
    await assert.rejects(transport(auth, denied).open(request), cause('unavailable', 'offline'));
  });

  it('reports a definitive refusal', async () => {
    const { auth } = await session();
    refresh = () => new Response('{"error":"invalid_grant"}', { status: 400 });
    await assert.rejects(transport(auth, denied).open(request), cause('unauthenticated', 'auth_refused'));
  });

  it('detects an account change during renewal', async () => {
    const { auth, swap } = await session();
    refresh = async () => {
      swap({ accessToken: token(USER_B), refreshToken: 'b', user: { id: USER_B, email: 'b@example.test' } });
      await auth.hydrate();
      return renewed();
    };
    await assert.rejects(transport(auth, denied).open(request), cause('owner_mismatch', 'account_changed'));
  });

  it('maps each cause', () => {
    const cases: Array<[Parameters<typeof syncErrorFromRpc>[0], string, string]> = [
      [{ status: 400, message: 'anychess_sync:account_deleted' }, 'account_deleted', 'account_deleted'],
      [{ status: 400, message: 'anychess_sync:service_disabled' }, 'service_disabled', 'service_disabled'],
      [{ status: 400, message: 'anychess_sync:quota_exceeded' }, 'quota_exceeded', 'quota'],
      [{ status: 400, message: 'anychess_sync:invalid_request' }, 'invalid_request', 'validation'],
      [{ status: 400, message: 'anychess_sync:owner_mismatch' }, 'owner_mismatch', 'account_changed'],
      [{ status: 500, code: 'XX000' }, 'unavailable', 'server_transient'],
      [{ status: 401 }, 'unauthenticated', 'session_expired'],
      [{ status: 403, code: '42501', message: 'permission denied for function anychess_sync_v1_open' }, 'service_disabled', 'service_disabled'],
      [{ status: 403 }, 'forbidden', 'permanent'],
      [{ status: 409, code: '23503' }, 'invalid_request', 'permanent'],
      [{ status: 400, message: 'prefix anychess_sync:account_deleted' }, 'invalid_request', 'validation'],
    ];
    for (const [f, c, r] of cases) cause(c, r)(syncErrorFromRpc(f));
    assert.equal(syncErrorDisposition('service_disabled'), 'retry');
    assert.equal(syncErrorDisposition('account_deleted'), 'stop');
  });

  it('keeps local work through a suspension and resumes afterwards', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.import(PLAIN_PGN);
    const before = await a.pending();
    w.server.disabled = true;
    await assert.rejects(a.sync({}), code('service_disabled'));
    assert.deepEqual(await a.pending(), before);
    assert.equal((await a.client.status()).state, 'temporary_error');
    w.server.disabled = false;
    assert.equal((await a.sync({})).status!.state, 'synced');
  }));
});

describe('A13 Retry-After', () => {
  const now = Date.UTC(2026, 11, 27, 12, 0, 0);
  it('parses seconds and HTTP dates only', () => {
    assert.equal(parseRetryAfter('180', now), 180);
    assert.equal(parseRetryAfter(new Date(now + 180_000).toUTCString(), now), 180);
    assert.equal(parseRetryAfter(new Date(now - 5_000).toUTCString(), now), 0);
    for (const v of [null, '', '-1', '1.5', 'soon', '2026-12-27', '99999999999999']) assert.equal(parseRetryAfter(v, now), undefined, String(v));
  });

  it('never shortens the server delay and only spreads upward', () => {
    const e = new SyncTransportError('rate_limited', 180_000);
    assert.equal(syncRetryDelayMs(1, e), 180_000);
    assert.equal(syncRetryDelayMs(1, e, 0.5), 189_000);
    assert.equal(syncRetryDelayMs(1, e, 5), 198_000);
    assert.equal(syncRetryDelayMs(1, e, -1), 180_000);
    assert.equal(syncRetryDelayMs(1, new SyncTransportError('rate_limited')), 5_000);
    assert.equal(syncRetryDelayMs(1, new SyncTransportError('unavailable', 1_000)), 2_000);
  });

  it('carries an HTTP date through the transport', async () => {
    const t = transport(simple(), () => new Response('{}', { status: 503, headers: { 'retry-after': new Date(now + 120_000).toUTCString() } }), { now: () => now });
    await assert.rejects(t.open(request), (e: SyncTransportError) => e.retryAfterMs === 120_000);
  });

  it('persists the deadline across restarts and sends nothing before it', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.import(PLAIN_PGN);
    let clock = now;
    const opts = { now: () => clock, random: () => 0 };
    w.server.fault({ method: 'push', when: 'before', error: new SyncTransportError('rate_limited', 180_000) });
    await assert.rejects(a.sync(opts), code('rate_limited'));
    assert.equal((await readRetryDeadline(a.db))!.at, now + 180_000);
    await a.restart();
    const s = spy(a.transport);
    a.use(s.transport);
    clock += 179_999;
    await assert.rejects(a.sync(opts), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 1);
    assert.equal(s.log.length, 0);
    assert.equal((await a.client.status()).retryAt, now + 180_000);
    clock += 1;
    assert.equal((await a.sync(opts)).status!.state, 'synced');
    assert.equal(await readRetryDeadline(a.db), null);
  }));
});

describe('A14 telemetry', () => {
  const observe = () => { const seen: SupabaseSyncExchange[] = []; return { seen, observe: (e: SupabaseSyncExchange) => void seen.push(e) }; };

  it('counts a complete exchange', async () => {
    const o = observe();
    await transport(simple(), ok, { observe: o.observe }).open(request);
    const [e] = o.seen;
    assert.equal(e!.outcome, 'complete');
    assert.equal(e!.responseBytes, 14);
    assert.equal(e!.processedBytes, 14);
    assert.ok(e!.requestBytes > 0 && e!.decodeMs! >= 0);
  });

  it('counts the bytes of an interrupted stream', async () => {
    const o = observe();
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { if (sent) c.error(new Error('cut')); else { sent = true; c.enqueue(new Uint8Array(1000).fill(32)); } } });
    await assert.rejects(transport(simple(), () => new Response(stream), { observe: o.observe }).open(request), code('unavailable'));
    assert.deepEqual([o.seen[0]!.outcome, o.seen[0]!.responseBytes, o.seen[0]!.processedBytes], ['partial', 1000, 0]);
  });

  it('stops reading an oversized stream', async () => {
    const o = observe();
    let produced = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { produced += 65536; c.enqueue(new Uint8Array(65536).fill(32)); } });
    const t = transport(simple(), () => new Response(stream), { observe: o.observe });
    await assert.rejects(t.pull({ ...request, generation: 1, cursor: 'c', limit: 1 }), (e: any) => e.detail === 'response_too_large');
    assert.equal(o.seen[0]!.outcome, 'too_large');
    assert.ok(produced <= SYNC_LIMITS.responseBytes + 4 * 65536);
  });

  it('reports decode errors and connection failures', async () => {
    const o = observe();
    await assert.rejects(transport(simple(), () => new Response('nope'), { observe: o.observe }).open(request), code('invalid_response'));
    await assert.rejects(transport(simple(), () => new Response(new Uint8Array([0xff])), { observe: o.observe }).open(request), code('invalid_response'));
    await assert.rejects(transport(simple(), () => { throw new TypeError('down'); }, { observe: o.observe }).open(request), cause('unavailable', 'offline'));
    assert.deepEqual(o.seen.map((e) => e.outcome), ['decode_error', 'decode_error', 'failed']);
    assert.equal(o.seen[0]!.responseBytes, 4);
  });

  it('isolates a failing collector and works without one', async () => {
    assert.deepEqual(await transport(simple(), ok, { observe: () => { throw new Error('x'); } }).open(request), { protocol: 2 });
    await assert.rejects(transport(simple(), () => new Response('{}', { status: 503 }), { observe: () => { throw new Error('x'); } }).open(request), code('unavailable'));
    assert.deepEqual(await transport(simple(), ok).open(request), { protocol: 2 });
  });

  it('refuses a body whose size cannot be bounded', async () => {
    const fake = { ok: true, status: 200, headers: new Headers(), body: undefined, text: async () => '{}' } as unknown as Response;
    await assert.rejects(transport(simple(), () => fake).open(request), (e: any) => e.detail === 'response_unbounded');
  });
});
