// Run against a disposable Supabase CLI stack with local email confirmation disabled.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { stableJson } from '../artifacts/mobile/lib/cloud/documentEquality.ts';

const base = new URL(process.env.LOT13D_SUPABASE_URL ?? 'http://127.0.0.1:56321');
const auth = process.env.LOT13D_SUPABASE_AUTH_URL && new URL(process.env.LOT13D_SUPABASE_AUTH_URL);
const rest = process.env.LOT13D_SUPABASE_REST_URL && new URL(process.env.LOT13D_SUPABASE_REST_URL);
const apiKey = process.env.LOT13D_SUPABASE_ANON_KEY;
if ([base, auth, rest].some(url => url && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) || !apiKey) {
  throw new Error('Use an isolated local Supabase URL and provide LOT13D_SUPABASE_ANON_KEY');
}

async function request(path, { token, method = 'GET', body, expected = 200 } = {}) {
  const target = auth && path.startsWith('/auth/v1/') ? new URL(path.slice(8), auth) :
    rest && path.startsWith('/rest/v1/') ? new URL(path.slice(8), rest) : new URL(path, base);
  const result = await fetch(target, {
    redirect: 'error',
    method,
    headers: { apikey: apiKey, Authorization: `Bearer ${token ?? apiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  }).catch(cause => { throw new Error(`Transport ${method} ${path.split('?')[0]}`, { cause }); });
  const statuses = Array.isArray(expected) ? expected : [expected];
  const raw = await result.text();
  let code = '';
  try { code = JSON.parse(raw)?.code ?? ''; } catch { /* diagnostics exclude raw bodies */ }
  assert.ok(statuses.includes(result.status), `${method} ${path.split('?')[0]} returned ${result.status} ${code}`);
  return raw ? JSON.parse(raw) : undefined;
}

async function signUp(label) {
  const credentials = { email: `lot13d-${label}-${randomUUID()}@example.test`, password: `Fixture!${randomUUID()}` };
  const session = await request('/auth/v1/signup', { method: 'POST', body: credentials });
  assert.ok(session.user?.id && session.access_token, 'Local fixture session unavailable');
  return { credentials, session };
}

function rpc(client, name, body, expected = 200) {
  return request(`/rest/v1/rpc/${name}`, { token: client.access_token, method: 'POST', body, expected });
}

const a = await signUp('a');
const b = await signUp('b');
const a2 = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: a.credentials });
const aId = a.session.user.id;
const bId = b.session.user.id;
assert.equal(a2.user.id, aId);
assert.notEqual(bId, aId);
const aScope = { p_expected_owner: aId, p_generation: 0 };
const bScope = { p_expected_owner: bId, p_generation: 0 };
const line = { fileId: 'fixture', pathId: 'path', contentRevision: 0, side: 'white', chessFingerprint: null };
const wrong = { rulesVersion: 1, attemptId: 'a1', episodeId: 'e1', sequence: 0, at: 1000, kind: 'wrong', mode: 'play', line };
const hint = { ...wrong, attemptId: 'a2', episodeId: 'e2', kind: 'hint', mode: 'recite' };
await rpc(a.session, 'append_opening_score_events', { ...aScope, p_events: [wrong, wrong] }, [200, 204]);
await rpc(a2, 'append_opening_score_events', { ...aScope, p_events: [hint] }, [200, 204]);
const page = await rpc(a2, 'pull_opening_score_events', { ...aScope, p_after: '0' });
assert.deepEqual(page.events.map(e => e.kind).sort(), ['hint', 'wrong']);
assert.equal(page.more, false);
assert.deepEqual((await rpc(a.session, 'pull_opening_score_events', { ...aScope, p_after: page.cursor })).events, []);
await rpc(b.session, 'append_opening_score_events', { ...aScope, p_events: [wrong] }, 403);
await rpc(b.session, 'pull_opening_score_events', { ...aScope, p_after: '0' }, 403);
assert.deepEqual((await rpc(b.session, 'pull_opening_score_events', { ...bScope, p_after: '0' })).events, []);
await rpc(a.session, 'append_opening_score_events', { ...aScope, p_generation: 1, p_events: [wrong] }, 400);
await request('/rest/v1/opening_score_events', { token: b.session.access_token, method: 'DELETE', expected: 403 });

const document = { user_id: aId, doc_key: 'private-fixture', payload: { fixture: true }, revision: 1 };
await request('/rest/v1/user_documents',
  { token: a.session.access_token, method: 'POST', body: document, expected: 201 });
assert.deepEqual(await request('/rest/v1/user_documents', { token: b.session.access_token }), []);
await request('/rest/v1/user_private_backups', {
  token: a.session.access_token, method: 'POST', expected: 201,
  body: { user_id: aId, content_sha256: 'fixture', byte_size: 3, file_text: 'abc' },
});
assert.deepEqual(await request('/rest/v1/user_private_backups', { token: b.session.access_token }), []);
const generationKey = 'anychess.cloud.workspaceGeneration.v1';
await rpc(a.session, 'replace_user_workspace_atomic', {
  p_documents: [{ doc_key: 'replacement', payload: { fixture: true } }],
  p_generation_doc_key: generationKey,
  p_generation_payload: { version: 1, generation: 1, ownerId: aId, updatedAtIso: new Date().toISOString() },
  p_new_generation: 1,
});
await rpc(a2, 'append_opening_score_events', { ...aScope, p_events: [wrong] }, 400);
assert.deepEqual((await rpc(a2, 'pull_opening_score_events',
  { ...aScope, p_generation: 1, p_after: '0' })).events, []);

const staged = { ...hint, attemptId: 'replacement-score' };
await rpc(a.session, 'stage_opening_score_replace',
  { p_owner: aId, p_token: 'fixture-replace', p_events: [staged] }, [200, 204]);
const replace = {
  p_owner: aId, p_token: 'fixture-replace', p_event_count: 1, p_expected_generation: 1,
  p_documents: [{ doc_key: 'atomic-fixture', payload: { fixture: true } }],
  p_generation_doc_key: generationKey,
  p_generation_payload: { version: 1, generation: 2, ownerId: aId, updatedAtIso: new Date().toISOString() },
  p_new_generation: 2,
};
await rpc(a.session, 'replace_workspace_with_score', { ...replace, p_event_count: 2 }, 400);
assert.deepEqual((await rpc(a2, 'pull_opening_score_events',
  { ...aScope, p_generation: 1, p_after: '0' })).events, []);
await rpc(a.session, 'replace_workspace_with_score', replace);
assert.deepEqual((await rpc(a2, 'pull_opening_score_events',
  { ...aScope, p_generation: 2, p_after: '0' })).events, [staged]);
await rpc(a2, 'append_opening_score_events', { ...aScope, p_generation: 1, p_events: [wrong] }, 400);

const content = { version: 1, rootFolderId: 'root', folders: [{ id: 'root' }],
  files: [{ id: 'pgn', folderId: 'root', pgnText: '1. e4 {Échec} e5 *' }] };
const payload = { title: 'Recette 13D', public_author_name: 'Compte fictif', side: 'white', language: 'fr',
  content_sha256: createHash('sha256').update(stableJson(content)).digest('hex'),
  byte_size: Buffer.byteLength(JSON.stringify(content)), content };
const publication = await rpc(a.session, 'publish_community_publication', { p_payload: payload, p_expected_version: null });
assert.equal(publication.version, 1);
await request('/rest/v1/community_download_events', {
  token: b.session.access_token, method: 'POST', expected: 403,
  body: { publication_id: publication.id, user_id: bId, publication_version: 1 },
});
const visible = await request(`/rest/v1/community_publications?id=eq.${publication.id}`,
  { token: b.session.access_token });
assert.equal(visible[0]?.content_sha256, createHash('sha256').update(stableJson(visible[0]?.content)).digest('hex'));
const download = { p_publication_id: publication.id, p_publication_version: 1 };
assert.equal((await rpc(b.session, 'record_community_download', download)).counted, true);
assert.equal((await rpc(b.session, 'record_community_download', download)).counted, false);
await rpc(b.session, 'report_community_publication', { p_publication_id: publication.id, p_reason: 'Signalement de recette' }, [200, 204]);
const reports = await request('/rest/v1/community_publication_reports', { token: a.session.access_token });
assert.deepEqual(reports, []);
await rpc(a.session, 'withdraw_community_publication', { p_publication_id: publication.id });
console.log('Auth et PostgREST locaux · journal score, génération, RLS, compteur, signalement et retrait OK.');
await rpc(a.session, 'publish_community_publication',
  { p_payload: { ...payload, id: publication.id }, p_expected_version: 0 }, 409);
console.log('Conflit CAS refusé.');
