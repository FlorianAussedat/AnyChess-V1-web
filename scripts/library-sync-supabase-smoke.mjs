/**
 * Isolated library-sync HTTP smoke against disposable GoTrue + PostgREST.
 * Real signup sessions, two owners, no production hosts.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

const auth = process.env.LOT13D_SUPABASE_AUTH_URL && new URL(process.env.LOT13D_SUPABASE_AUTH_URL);
const rest = process.env.LOT13D_SUPABASE_REST_URL && new URL(process.env.LOT13D_SUPABASE_REST_URL);
const apiKey = process.env.LOT13D_SUPABASE_ANON_KEY;
if (!auth || !rest || !apiKey) {
  throw new Error('Require LOT13D_SUPABASE_AUTH_URL, LOT13D_SUPABASE_REST_URL, LOT13D_SUPABASE_ANON_KEY');
}
if (![auth, rest].every((url) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
  throw new Error('Library sync smoke accepts loopback hosts only');
}

async function request(path, { token, method = 'GET', body, expected = 200 } = {}) {
  const target = path.startsWith('/auth/v1/')
    ? new URL(path.slice('/auth/v1'.length), auth)
    : new URL(path.slice('/rest/v1'.length), rest);
  const result = await fetch(target, {
    redirect: 'error',
    method,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${token ?? apiKey}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch((cause) => {
    throw new Error(`Transport ${method} ${path.split('?')[0]}`, { cause });
  });
  const statuses = Array.isArray(expected) ? expected : [expected];
  const raw = await result.text();
  let code = '';
  try {
    code = JSON.parse(raw)?.code ?? '';
  } catch {
    /* diagnostics exclude raw bodies */
  }
  assert.ok(
    statuses.includes(result.status),
    `${method} ${path.split('?')[0]} returned ${result.status} ${code}`,
  );
  return raw ? JSON.parse(raw) : undefined;
}

async function signUp(label) {
  const credentials = {
    email: `library-sync-${label}-${randomUUID()}@example.test`,
    password: `Fixture!${randomUUID()}`,
  };
  const session = await request('/auth/v1/signup', { method: 'POST', body: credentials });
  assert.ok(session.user?.id && session.access_token, 'Local fixture session unavailable');
  return { credentials, session };
}

function rpc(client, name, body, expected = 200) {
  return request(`/rest/v1/rpc/${name}`, {
    token: client.access_token,
    method: 'POST',
    body,
    expected,
  });
}

function digest(payload) {
  return createHash('sha256').update(payload).digest('hex');
}

function event(id, revision, moves) {
  const payload = JSON.stringify({ id, moves });
  return {
    kind: 'game',
    id,
    revision,
    digest: digest(payload),
    payload,
  };
}

const a = await signUp('a');
const b = await signUp('b');
const a2 = await request('/auth/v1/token?grant_type=password', {
  method: 'POST',
  body: a.credentials,
});
assert.equal(a2.user.id, a.session.user.id);
assert.notEqual(b.session.user.id, a.session.user.id);

const aId = a.session.user.id;
const bId = b.session.user.id;
const aScope = { p_expected_owner: aId, p_generation: 0 };
const bScope = { p_expected_owner: bId, p_generation: 0 };

const page1 = Array.from({ length: 50 }, (_, i) => event(`g${i}`, 1, `1. e4 ${i}`));
const page2 = Array.from({ length: 25 }, (_, i) => event(`g${i + 50}`, 1, `1. d4 ${i}`));

await rpc(a.session, 'append_library_sync_events', { ...aScope, p_events: page1 }, [200, 204]);
await rpc(a2, 'append_library_sync_events', { ...aScope, p_events: page1 }, [200, 204]); // idempotent
await rpc(a.session, 'append_library_sync_events', { ...aScope, p_events: page2 }, [200, 204]);

const first = await rpc(a2, 'pull_library_sync_events', { ...aScope, p_after: '0' });
assert.equal(first.events.length, 50);
assert.equal(first.more, true);
const second = await rpc(a2, 'pull_library_sync_events', { ...aScope, p_after: first.cursor });
assert.equal(second.events.length, 25);
assert.equal(second.more, false);
assert.deepEqual(
  [...first.events, ...second.events].map((row) => row.id),
  page1.concat(page2).map((row) => row.id),
);

// Cross-owner denied
await rpc(b.session, 'append_library_sync_events', { ...aScope, p_events: page1.slice(0, 1) }, 403);
await rpc(b.session, 'pull_library_sync_events', { ...aScope, p_after: '0' }, 403);
assert.deepEqual((await rpc(b.session, 'pull_library_sync_events', { ...bScope, p_after: '0' })).events, []);

// Conflict: same revision, different digest
const conflict = event('g0', 1, '1. Nf3 conflict');
await rpc(a.session, 'append_library_sync_events', { ...aScope, p_events: [conflict] }, 409);

// Stale generation
await rpc(a.session, 'append_library_sync_events', { ...aScope, p_generation: 1, p_events: [] }, 400);

// Direct table mutation blocked for authenticated
await request('/rest/v1/library_sync_events', {
  token: a.session.access_token,
  method: 'POST',
  expected: [401, 403, 405],
  body: {
    owner_id: aId,
    generation: 0,
    entity_kind: 'game',
    entity_id: 'hack',
    revision: 1,
    digest: digest('x'),
    payload: 'x',
  },
});

console.log(
  JSON.stringify({
    ok: true,
    owners: 2,
    events: 75,
    auth: 'gotrue',
    rest: 'postgrest',
    production: false,
  }),
);
