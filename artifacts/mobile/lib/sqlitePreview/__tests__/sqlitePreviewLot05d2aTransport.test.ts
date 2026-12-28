/** Offline checks of the Supabase transport. The real stack is exercised by localSupabase/*.it.ts. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { SessionEnsureResult } from '../../cloud/types.ts';
import { REMOTE_SYNC_ENABLED, SyncTransportError, type OpenRequest } from '../sync/remote/contract.ts';
import { syncErrorFromRpc } from '../sync/remote/rpcTransport.ts';
import { createSupabaseSyncTransport, type SupabaseSyncAuth } from '../sync/remote/supabaseTransport.ts';
import { USER_A, USER_B } from './lot05d1Fixture.ts';

const jwt = (body: object) => `e30.${Buffer.from(JSON.stringify(body)).toString('base64url')}.sig`;
const KEY = jwt({ role: 'anon' });
const request: OpenRequest = { protocol: 2, expectedUserId: USER_A, appId: 'preview', installId: 'i', restoreEpoch: 0, cursor: null, settledSeq: 0 };

function auth(user: string | null = USER_A, token = jwt({ sub: user, role: 'authenticated' })) {
  const state = { user, token, refreshes: 0, refresh: true };
  const api: SupabaseSyncAuth = {
    ensureAccessToken: async (): Promise<SessionEnsureResult> => (state.user ? { status: 'ready', token: state.token, userId: state.user } : { status: 'absent' }),
    refreshSession: async () => (state.refreshes++, state.refresh),
    getUser: async () => (state.user ? { id: state.user } : null),
  };
  return { state, api };
}

function transport(api: SupabaseSyncAuth, fetchImpl: typeof fetch, timeoutMs = 1000) {
  return createSupabaseSyncTransport({ url: 'http://127.0.0.1:9', apiKey: KEY, auth: api, userId: USER_A, appId: 'preview', fetch: fetchImpl, timeoutMs, harness: true });
}

const code = (c: string) => (e: unknown) => e instanceof SyncTransportError && e.code === c;
const ok = () => new Response('{"protocol":1}', { status: 200 });

describe('Lot 05D.2A Supabase transport', () => {
  it('stays closed to product use and remote hosts', () => {
    assert.equal(REMOTE_SYNC_ENABLED, false);
    const base = { url: 'http://127.0.0.1:9', apiKey: KEY, auth: auth().api, userId: USER_A, appId: 'preview' as const };
    assert.throws(() => createSupabaseSyncTransport(base), /remote_sync_disabled/);
    for (const url of ['https://zqfxnzwtptepulmgpxhb.supabase.co', 'https://ovpjzkkqoecqrrvxpygf.supabase.co', 'http://localhost:1', 'http://192.168.1.2', 'http://127.0.0.1:1/path']) {
      assert.throws(() => createSupabaseSyncTransport({ ...base, url, harness: true }), /remote_sync_endpoint/);
    }
    assert.throws(() => createSupabaseSyncTransport({ ...base, apiKey: jwt({ role: 'service_role' }), harness: true }), /remote_sync_key/);
  });

  it('sends only for its own account and application', async () => {
    let sent = 0;
    const f = (async () => (sent++, ok())) as typeof fetch;
    const a = auth();
    const t = transport(a.api, f);
    await assert.rejects(t.open({ ...request, expectedUserId: USER_B }), code('owner_mismatch'));
    await assert.rejects(t.open({ ...request, appId: 'dev' }), code('unsupported_app'));
    await assert.rejects(transport(auth(USER_B).api, f).open(request), code('owner_mismatch'));
    await assert.rejects(transport(auth(USER_A, jwt({ sub: USER_B, role: 'authenticated' })).api, f).open(request), code('owner_mismatch'));
    await assert.rejects(transport(auth(USER_A, jwt({ sub: USER_A, role: 'service_role' })).api, f).open(request), code('unauthenticated'));
    await assert.rejects(transport(auth(null).api, f).open(request), code('unauthenticated'));
    assert.equal(sent, 0);
    const switching = (async () => ((a.state.user = USER_B), ok())) as typeof fetch;
    await assert.rejects(transport(a.api, switching).open(request), code('owner_mismatch'));
  });

  it('retries once after a 401 and bounds time and size', async () => {
    const a = auth();
    let calls = 0;
    const denied = (async () => (calls++, new Response('{"code":"PGRST303"}', { status: 401 }))) as typeof fetch;
    await assert.rejects(transport(a.api, denied).open(request), code('unauthenticated'));
    assert.deepEqual([calls, a.state.refreshes], [2, 1]);
    const hang = (() => new Promise(() => undefined)) as unknown as typeof fetch;
    await assert.rejects(transport(a.api, hang, 20).open(request), code('unavailable'));
    const huge = (async () => new Response('x'.repeat(70_000))) as typeof fetch;
    await assert.rejects(transport(a.api, huge).open(request), (e: { detail?: string }) => e.detail === 'response_too_large');
    const bytes = (async () => new Response(new Uint8Array([0xff, 0xfe]))) as typeof fetch;
    await assert.rejects(transport(a.api, bytes).open(request), (e: { detail?: string }) => e.detail === 'response_encoding');
  });

  it('classifies transient PostgreSQL failures and deleted accounts', () => {
    for (const c of ['40001', '40P01', '55P03', '57014']) assert.equal(syncErrorFromRpc({ status: 409, code: c }).code, 'unavailable');
    assert.equal(syncErrorFromRpc({ status: 400, code: 'P0001', message: 'anychess_sync:account_deleted' }).code, 'account_deleted');
    assert.equal(syncErrorFromRpc({ status: 409, code: '23503' }).code, 'invalid_request');
    assert.equal(syncErrorFromRpc({ status: 409, code: '23505' }).code, 'invalid_request');
  });

  it('keeps the local Supabase suite out of the default test run', () => {
    const here = join(fileURLToPath(import.meta.url), '..', 'localSupabase');
    const files = readdirSync(here);
    assert.ok(files.some((f) => f.endsWith('.it.ts')));
    assert.ok(!files.some((f) => f.endsWith('.test.ts')));
    const root = join(here, '../../../../../../');
    const runner = readFileSync(join(root, 'scripts/lot05d2a/local-supabase.sh'), 'utf8');
    assert.doesNotMatch(runner, /supabase\.co|link |--linked|--remote|db push/);
    assert.match(runner, /env -i/);
  });
});
