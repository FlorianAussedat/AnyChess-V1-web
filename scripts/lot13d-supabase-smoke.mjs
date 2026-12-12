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
const legacyGeneration = {
  p_documents: [{ doc_key: 'replacement', payload: { fixture: true } }],
  p_generation_doc_key: generationKey,
  p_generation_payload: { version: 1, generation: 1, ownerId: aId, updatedAtIso: new Date().toISOString() },
  p_new_generation: 1,
};
await rpc(a.session, 'replace_user_workspace_atomic', legacyGeneration, 409);
await rpc(a.session, 'publish_workspace_generation', {
  p_doc_key: generationKey, p_payload: legacyGeneration.p_generation_payload,
  p_updated_at: new Date().toISOString(), p_new_generation: 1,
}, 409);
await rpc(b.session, 'replace_user_workspace_atomic', {
  ...legacyGeneration, p_generation_payload: { ...legacyGeneration.p_generation_payload, ownerId: bId },
});
await rpc(a.session, 'replace_workspace_with_score', {
  ...legacyGeneration, p_owner: aId, p_token: 'empty-replacement', p_event_count: 0, p_expected_generation: 0,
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
const nextGeneration = {
  ...replace, p_token: 'concurrent-replace', p_expected_generation: 2, p_new_generation: 3,
  p_generation_payload: { ...replace.p_generation_payload, generation: 3 },
};
await rpc(a.session, 'stage_opening_score_replace',
  { p_owner: aId, p_token: nextGeneration.p_token, p_events: [staged] }, [200, 204]);
await rpc(b.session, 'replace_workspace_with_score', nextGeneration, 403);
await Promise.all([
  rpc(a.session, 'replace_workspace_with_score', nextGeneration),
  rpc(a2, 'append_opening_score_events', { ...aScope, p_generation: 2, p_events: [wrong] }, [200, 204, 400]),
]);
await rpc(a2, 'append_opening_score_events', { ...aScope, p_generation: 2, p_events: [wrong] }, 400);
assert.deepEqual((await rpc(a2, 'pull_opening_score_events',
  { ...aScope, p_generation: 3, p_after: '0' })).events, [staged]);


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

if (process.env.LOT13D_BENCH === '1') {
  const { DatabaseSync } = await import('node:sqlite');
  const { ExpoOpeningsSqlDatabase } = await import('../artifacts/mobile/lib/openingsSqlite/ExpoOpeningsSqlDatabase.ts');
  const { SCORE_SCHEMA, INSERT_SCORE_EVENT } = await import('../artifacts/mobile/lib/openingScore/schema.ts');
  const { transferScoreJournal } = await import('../artifacts/mobile/lib/openingScore/transport.ts');
  const databases = new Map();
  ExpoOpeningsSqlDatabase.open = async (name) => {
    const sqlite = new DatabaseSync(':memory:');
    databases.set(name, sqlite);
    return {
      async exec(sql) { sqlite.exec(sql); },
      async run(sql, params = []) { sqlite.prepare(sql).run(...params); },
      async getAll(sql, params = []) { return sqlite.prepare(sql).all(...params); },
      async getFirst(sql, params = []) { return sqlite.prepare(sql).get(...params) ?? null; },
      async withTransaction(operation) {
        sqlite.exec('BEGIN');
        try {
          const value = await operation();
          sqlite.exec('COMMIT');
          return value;
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    };
  };
  const { loadScoreCheckpoint } = await import('../artifacts/mobile/lib/openingScore/store.ts');
  const { buildEnvelope, encodeBackupFile, decodeAndValidateBackup } = await import('../artifacts/mobile/lib/personalBackup/format.ts');
  const { buildBackupInventory } = await import('../artifacts/mobile/lib/personalBackup/inventory.ts');
  const { StorageKeys } = await import('../artifacts/mobile/lib/storage/StorageKeys.ts');
  const { sha256Hex } = await import('../artifacts/mobile/lib/personalBackup/integrity.ts');
  const { buildScoreAttachment } = await import('../artifacts/mobile/lib/personalBackup/scoreAttachment.ts');
  for (const count of [1_000, 10_000, 100_000]) {
    const fixture = await signUp(`benchmark-${count}`);
    const owner = fixture.session.user.id;
    const receiver = `${owner}-second-device`;
    const scope = { p_expected_owner: owner, p_generation: 0 };
    const metrics = { upBytes: 0, downBytes: 0, rpcMs: 0, pages: 0, peakRssMiB: 0 };
    const timeRpc = async (name, body, expected) => {
      const started = performance.now();
      const result = await rpc(fixture.session, name, body, expected);
      metrics.rpcMs += performance.now() - started;
      return result;
    };
    const remote = {
      async push(_generation, events) {
        const body = { ...scope, p_events: events };
        metrics.upBytes += Buffer.byteLength(JSON.stringify(body));
        await timeRpc('append_opening_score_events', body, [200, 204]);
      },
      async pull(_generation, cursor) {
        const page = await timeRpc('pull_opening_score_events', { ...scope, p_after: cursor }, 200);
        metrics.downBytes += Buffer.byteLength(JSON.stringify(page));
        return page;
      },
    };
    await loadScoreCheckpoint(owner, 0);
    const sqlite = [...databases.values()].at(-1);
    const insert = sqlite.prepare(INSERT_SCORE_EVENT);
    const events = [];
    const seed = (index) => {
      const event = { ...wrong, attemptId: `bench-${index}`, episodeId: `episode-${index}`,
        at: 1000 + index, line: { ...line, pathId: `path-${index % Math.min(count / 10, 5_000)}` } };
      insert.run(event.attemptId, 0, event.episodeId, event.line.fileId, event.line.pathId,
        event.at, event.mode, JSON.stringify(event));
      return event;
    };
    sqlite.exec(SCORE_SCHEMA);
    sqlite.exec('BEGIN');
    for (let index = 0; index < count; index++) events.push(seed(index));
    sqlite.exec('COMMIT');
    const run = async (localOwner) => {
      const start = performance.now();
      for (let pass = 0; pass < 2_048; pass++) {
        const page = await transferScoreJournal({ owner: localOwner, generation: 0, remote, assertCurrent() {} });
        metrics.pages++;
        metrics.peakRssMiB = Math.max(metrics.peakRssMiB, process.memoryUsage.rss() / 1048576);
        if (!page.more) return Math.round(performance.now() - start);
      }
      throw new Error('Benchmark exceeded page cap');
    };
    const firstMs = await run(owner);
    const uploadBytes = metrics.upBytes;
    const secondMs = await run(receiver);
    assert.equal(metrics.upBytes, uploadBytes, 'A downloaded page must not be reuploaded');
    const secondSqlite = [...databases.values()].at(-1);
    assert.equal(secondSqlite.prepare('select count(*) as n from score_events').get().n, count);
    const initial = { ...metrics };
    seed(count);
    const incrementalMs = await run(owner) + await run(receiver);
    assert.equal(secondSqlite.prepare('select count(*) as n from score_events').get().n, count + 1);
    const attachmentStart = performance.now();
    const attachment = await buildScoreAttachment(owner, events);
    const docs = { [StorageKeys.repertoires.key]: JSON.stringify({ version: 2, files: [], folders: [] }) };
    const envelope = await buildEnvelope({
      docs, accountScope: { ownerId: owner }, inventory: buildBackupInventory(docs),
      scoreJournal: attachment, compression: 'gzip',
    });
    const fileText = encodeBackupFile(envelope);
    const exportMs = Math.round(performance.now() - attachmentStart);
    const backupStarted = performance.now();
    const digest = await sha256Hex(JSON.stringify([envelope.integrity.digest, attachment.digest]));
    await request('/rest/v1/user_private_backups', {
      token: fixture.session.access_token, method: 'POST', expected: 201,
      body: { user_id: owner, content_sha256: digest, byte_size: Buffer.byteLength(fileText),
        file_text: fileText, inventory: { scoreEventCount: count } },
    });
    const [backup] = await request('/rest/v1/user_private_backups?select=id,content_sha256,file_text',
      { token: fixture.session.access_token });
    assert.equal(backup.content_sha256, digest);
    const decoded = await decodeAndValidateBackup(backup.file_text);
    assert.ok(decoded.ok, !decoded.ok ? [decoded.issue, decoded.detail].join(' ') : undefined);
    assert.equal(decoded.envelope.scoreJournal.events.length, count);
    await request(`/rest/v1/user_private_backups?id=eq.${backup.id}`, {
      token: fixture.session.access_token, method: 'DELETE', expected: 204,
    });
    console.log(JSON.stringify({ count, firstMs, secondMs, ...initial, incrementalMs,
      incrementalUploadBytes: metrics.upBytes - initial.upBytes,
      incrementalDownloadBytes: metrics.downBytes - initial.downBytes,
      exportMs, exportBytes: Buffer.byteLength(fileText),
      backupHttpAndValidationMs: Math.round(performance.now() - backupStarted),
      exportAttachmentBytes: Buffer.byteLength(JSON.stringify(attachment)) }));
  }
}
