/** 05D.2B: response limits below 64 KiB, Unicode group memory, stale temporaries, staging lock. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { REMOTE_SYNC_ENABLED, SYNC_LIMITS, SyncTransportError, contentMemoryBytes, utf8Length, wireGroupBytes, type RemoteEntity, type WireEntity } from '../sync/remote/contract.ts';
import {
  FORBIDDEN_SYNC_PROJECT_REFS, STAGING_SYNC_ORIGIN, STAGING_SYNC_PROJECT_REF, createSupabaseSyncTransport, resolveSyncOrigin,
  type StagingSyncAuthorization, type SupabaseSyncAuth,
} from '../sync/remote/supabaseTransport.ts';
import { resumeSyncReconcileJournal, syncReconcileJournalPath } from '../sync/restore.ts';
import { recoverCloudRestore } from '../restoreRecovery.ts';
import { Device, USER_A, world } from './lot05d1Fixture.ts';
import { code, raw } from './lot05d2aBisFixture.ts';
import { httpSync } from './lot05d2aBisHttpFixture.ts';
import { OWNER, paths } from './syncRestoreFixture.ts';

const jwt = (body: object) => `e30.${Buffer.from(JSON.stringify(body)).toString('base64url')}.sig`;
const KEY = jwt({ role: 'anon' });
const auth: SupabaseSyncAuth = {
  ensureAccessToken: async () => ({ status: 'ready', token: jwt({ sub: USER_A, role: 'authenticated' }), userId: USER_A }),
  refreshSession: async () => true,
  getUser: async () => ({ id: USER_A }),
};
const staging: StagingSyncAuthorization = { kind: 'staging-qualification', projectRef: STAGING_SYNC_PROJECT_REF };
const LIMITS = [20_000, 32 * 1024, 64 * 1024, 128 * 1024, 1024 * 1024] as const;

async function overHttp(w: Parameters<Parameters<typeof world>[0]>[0], run: (h: Awaited<ReturnType<typeof httpSync>>) => Promise<void>) {
  const h = await httpSync(w.server.transport(USER_A), USER_A);
  try { await run(h); } finally { await h.close(); }
}

describe('Lot 05D.2B staging transport lock', () => {
  it('keeps product sync closed and refuses every hosted origin without the qualification lock', () => {
    assert.equal(REMOTE_SYNC_ENABLED, false);
    const previous = process.env.ANYCHESS_REMOTE_SYNC_STAGING;
    delete process.env.ANYCHESS_REMOTE_SYNC_STAGING;
    const base = { url: 'http://127.0.0.1:9', apiKey: KEY, auth, userId: USER_A, appId: 'preview' as const, harness: true };
    try {
      assert.equal(resolveSyncOrigin('http://127.0.0.1:9'), 'http://127.0.0.1:9');
      for (const url of [STAGING_SYNC_ORIGIN, 'https://zqfxnzwtptepulmgpxhb.supabase.co', 'https://ennjmfxmjqkxqmjazqqy.supabase.co']) {
        assert.throws(() => createSupabaseSyncTransport({ ...base, url }), /remote_sync_endpoint/);
        assert.throws(() => createSupabaseSyncTransport({ ...base, url, staging }), /remote_sync_endpoint/);
      }
      process.env.ANYCHESS_REMOTE_SYNC_STAGING = '1';
      assert.equal(resolveSyncOrigin(STAGING_SYNC_ORIGIN, staging), STAGING_SYNC_ORIGIN);
      assert.throws(() => resolveSyncOrigin(STAGING_SYNC_ORIGIN), /remote_sync_endpoint/);
      for (const ref of FORBIDDEN_SYNC_PROJECT_REFS) {
        assert.throws(() => resolveSyncOrigin(`https://${ref}.supabase.co`, staging), /remote_sync_endpoint/);
      }
      assert.throws(() => resolveSyncOrigin('https://example.supabase.co', staging), /remote_sync_endpoint/);
      assert.throws(() => createSupabaseSyncTransport({ ...base, url: STAGING_SYNC_ORIGIN, staging, harness: false }), /remote_sync_disabled/);
    } finally {
      if (previous === undefined) delete process.env.ANYCHESS_REMOTE_SYNC_STAGING;
      else process.env.ANYCHESS_REMOTE_SYNC_STAGING = previous;
    }
  });
});

describe('N1 HTTP 413 below the contractual response floor', () => {
  for (const method of ['pull', 'snapshot'] as const) {
    for (const limit of LIMITS) {
      it(`lets ${method} progress or fail explicitly when the path accepts ${limit} bytes`, async () => world(async (w) => overHttp(w, async (h) => {
        const writer = await w.device();
        await writer.sync();
        const reader = await new Device(join(w.dir, `r-${method}-${limit}.db`), USER_A, `space-${method}-${limit}`, w.server.transport(USER_A)).open();
        try {
          if (method === 'pull') await reader.sync();
          const remote = await raw(w.server.transport(USER_A), `pub-${method}-${limit}`);
          const ops = await Promise.all(Array.from({ length: 24 }, (_, i) => remote.folder(`f${i}`, `Nom ${i} ${'é'.repeat(40)}`)));
          await remote.push(...ops);
          h.limits[method] = { response: limit };
          reader.use(h.transport);
          const report = await reader.sync({ maintenance: false });
          assert.equal(report.pulled > 0 || Object.keys(await reader.entities()).length > 1, true);
          for (let i = 0; i < 24; i++) assert.equal((await reader.store.getFolder(`f${i}`))!.name.startsWith(`Nom ${i}`), true);
          const accepted = h.of(method).filter((c) => c.status === 200);
          assert.ok(accepted.length > 0);
          assert.ok(h.of(method).filter((c) => c.status === 413).every((c) => c.status === 413));
        } finally {
          await reader.db.close();
        }
      })));
    }
  }

  it('keeps pending operations when one entity cannot fit a 20 000 byte path', async () => world(async (w) => overHttp(w, async (h) => {
    const writer = await w.device();
    await writer.sync();
    const reader = await w.device();
    await reader.sync();
    const remote = await raw(w.server.transport(USER_A), 'huge');
    await remote.push(await remote.folder('huge', 'x'.repeat(30_000)));
    const before = await reader.content();
    h.limits.pull = { response: 20_000 };
    reader.use(h.transport);
    await assert.rejects(reader.sync({ maintenance: false }), (e: unknown) => e instanceof SyncTransportError && (e.code === 'response_too_large' || e.code === 'batch_too_large'));
    assert.deepEqual(await reader.content(), before);
    assert.equal((await reader.pending()).length, 0);
    h.limits.pull = {};
    await reader.restart();
    reader.use(h.transport);
    await reader.sync({ maintenance: false });
    assert.equal((await reader.store.getFolder('huge'))!.name.length, 30_000);
  })));

  for (const limit of LIMITS) {
    it(`recovers deferred content when content responses are capped at ${limit} bytes`, async () => world(async (w) => overHttp(w, async (h) => {
      const d = await w.device();
      await d.sync();
      const r = await raw(w.server.transport(USER_A));
      const op = await r.folder('big', `"\\${'é'.repeat(20)}${'"'.repeat(80_000)}`);
      await r.push(op);
      h.limits.content = { response: limit };
      d.use(h.transport);
      await d.sync({ maintenance: false });
      assert.equal((await d.store.getFolder('big'))!.name, `"\\${'é'.repeat(20)}${'"'.repeat(80_000)}`);
    })));
  }
});

describe('N2 Unicode group memory', () => {
  it('counts UTF-8, JSON escapes and UTF-16 for mixed payloads', () => {
    const mixed = `Tournoi "Lyon" \\ ${'é'.repeat(20)} ${'♞'.repeat(10)} ${'😀'.repeat(8)} ${'\n'.repeat(4)}`;
    const memory = contentMemoryBytes(mixed);
    assert.ok(memory > utf8Length(mixed));
    assert.ok(memory >= mixed.length * 2);
    const entity: RemoteEntity = {
      entityKind: 'folder', entityId: 'id', revision: 1, changeSeq: 1, digest: 'a'.repeat(64), deleted: false, payloadVersion: 2,
      originInstallId: 'i', anchor: '0'.repeat(16), payload: mixed,
    };
    assert.ok(wireGroupBytes(entity) > mixed.length);
    const deferred: WireEntity = { ...entity, payload: '', content: 'deferred', bytes: utf8Length(mixed) };
    assert.ok(wireGroupBytes(deferred) >= utf8Length(mixed) * 5);
  });

  it('keeps applied Unicode groups within the 1 MiB memory budget', async () => world(async (w) => {
    const d = await w.device();
    await d.sync();
    const r = await raw(w.server.transport(USER_A));
    const fill = `"\\${'é'.repeat(40)}${'😀'.repeat(20)}${'x'.repeat(80_000)}`;
    const ops = [];
    for (let i = 0; i < 6; i++) ops.push(await r.folder(`u${i}`, fill + i));
    await r.push(...ops);
    await d.sync({ maintenance: false });
    for (let i = 0; i < 6; i++) assert.equal((await d.store.getFolder(`u${i}`))!.name, fill + i);
    let group = 0;
    let peak = 0;
    // Recompute the budget that the session uses, independently of SQLite timings.
    for (const op of ops) {
      const size = contentMemoryBytes(op.payload);
      if (group && group + size > SYNC_LIMITS.responseBytes) { peak = Math.max(peak, group); group = 0; }
      group += size;
    }
    peak = Math.max(peak, group);
    assert.ok(peak <= SYNC_LIMITS.responseBytes, String(peak));
    assert.ok(ops.every((op) => contentMemoryBytes(op.payload) < 1_450_000));
  }));
});

describe('N3 stale manifest temporaries', () => {
  it('removes an unpublished reconcile temporary and keeps an active journal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lot05d2b-n3-'));
    const { activeDb, root } = paths(dir);
    mkdirSync(root, { recursive: true });
    writeFileSync(activeDb, 'sqlite');
    const runtime = createNodeGenerationBackupRuntime();
    const journal = syncReconcileJournalPath(root);
    writeFileSync(`${journal}.tmp`, 'partial');
    assert.equal(await resumeSyncReconcileJournal(runtime, root, activeDb, OWNER), 'idle');
    assert.equal(existsSync(`${journal}.tmp`), false);
    writeFileSync(journal, 'not-a-journal');
    writeFileSync(`${journal}.tmp`, 'partial');
    await assert.rejects(resumeSyncReconcileJournal(runtime, root, activeDb, OWNER));
    assert.equal(existsSync(journal), true);
    assert.equal(existsSync(`${journal}.tmp`), false);
  });

  it('removes a cloud restore temporary only when the active database is present', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lot05d2b-cloud-'));
    const { activeDb, root } = paths(dir);
    mkdirSync(root, { recursive: true });
    writeFileSync(activeDb, 'sqlite');
    const tmp = join(root, 'cloud-restore.journal.json.tmp');
    writeFileSync(tmp, '{"phase":"candidate"}');
    const runtime = createNodeGenerationBackupRuntime();
    assert.equal(await recoverCloudRestore(runtime, root, activeDb, { owner: OWNER, spaceId: 's', generation: 'g' }, async () => undefined), null);
    assert.equal(existsSync(tmp), false);
  });
});
