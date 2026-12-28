/** 05D.2A bis corrections B03, B04, B05, B07 and B08. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { createSupabaseSqliteCloudBackupRemote, isMissingObject, SqliteCloudBackupError } from '../sqliteCloudBackupRemote.ts';
import { assembleSegments, buildSegmentManifest, repairSegments, segmentPath, uploadSegments } from '../sqliteCloudSegments.ts';
import { readSyncMeta, writeSyncMeta } from '../sync/migrate.ts';
import { SYNC_LIMITS, SyncTransportError } from '../sync/remote/contract.ts';
import { readRetryDeadline } from '../sync/remote/limits.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal } from '../sync/restore.ts';
import { META } from '../sync/technical.ts';
import { PLAIN_PGN, USER_A, world, type Device, type World } from './lot05d1Fixture.ts';
import { BackupDevice, Bucket } from './lot05d2aBisBackupFixture.ts';
import { backupOf, blind, code, largeRivals, pair, raw, restoreInto, spy } from './lot05d2aBisFixture.ts';
import { bootRecovery, OWNER, paths } from './syncRestoreFixture.ts';

class Storage extends Bucket {
  override async download(path: string) {
    if (!this.objects.has(path)) throw new SqliteCloudBackupError('sqlite_cloud_backup_download_failed', 'validation', { httpStatus: 400, objectMissing: true });
    return super.download(path);
  }
}

async function backupDevice(w: World, run: (p: BackupDevice, d: Device, dir: string) => Promise<void>) {
  const dir = join(w.dir, 'p');
  await mkdir(dir);
  const p = new BackupDevice(dir, w.server.transport(USER_A), new Storage());
  const d = await p.device.open();
  try { await run(p, d, dir); } finally { await d.db.close(); }
}

describe('B03 resume state', () => {
  it('never reports synced while a pull is unfinished', async () => world(async (w) => {
    const { a, b } = await pair(w);
    for (let i = 0; i < 6; i++) await a.store.createFolder(`f${i}`);
    await a.sync({});
    const base = b.transport;
    let n = 0;
    b.use(spy(base, (m) => { if (m === 'pull' && ++n === 2) throw new Error('killed'); }).transport);
    await assert.rejects(b.sync({ pageSize: 2 }), /killed/);
    await b.restart();
    const s = await b.client.status();
    assert.notEqual(s.state, 'synced');
    assert.equal(s.resumePending, true);
    // Even with the previous successful outcome on record, the unfinished pull is visible.
    await writeSyncMeta(b.db, META.status, JSON.stringify({ error: null, deferred: 0, waiting: 0, lastSyncedAt: 1, at: 1 }));
    assert.equal((await b.client.status()).state, 'incomplete');
    b.use(base);
    const done = (await b.sync({})).status!;
    assert.deepEqual([done.state, done.resumePending], ['synced', false]);
  }));

  it('reports an interrupted reconciliation as pending', async () => world(async (w) => {
    const { a } = await pair(w);
    await a.store.createFolder('x');
    await a.sync({});
    const c = await w.device();
    c.use(spy(c.transport, (m) => { if (m === 'snapshot') throw new Error('killed'); }).transport);
    await assert.rejects(c.sync(), /killed/);
    assert.equal((await c.client.status()).resumePending, true);
  }));
});

describe('B04 Retry-After across restore', () => {
  for (const mode of ['memory', 'journal'] as const) {
    it(`keeps the server deadline through a ${mode} restore`, async () => world(async (w) => {
      const { a } = await pair(w);
      const backup = await backupOf(a, w.dir);
      await a.import(PLAIN_PGN);
      let clock = Date.now();
      const opts = { now: () => clock, random: () => 0 };
      w.server.fault({ method: 'open', when: 'before', error: new SyncTransportError('rate_limited', 120_000) });
      await assert.rejects(a.sync(opts), code('rate_limited'));
      if (mode === 'memory') await restoreInto(a, backup);
      else {
        await a.db.close();
        const runtime = createNodeGenerationBackupRuntime();
        const root = join(w.dir, 'root');
        await beginSyncReconcile(runtime, { root, activeDb: a.path, owner: a.owner, kind: 'local', targetSha256: createHash('sha256').update(readFileSync(backup)).digest('hex') });
        copyFileSync(backup, a.path);
        assert.equal(await resumeSyncReconcileJournal(runtime, root, a.path, a.owner), 'reconciled');
        a.db = NodeOpeningsSqlDatabase.open(a.path);
        await a.restart();
      }
      assert.equal((await readRetryDeadline(a.db))!.at, clock + 120_000);
      const s = spy(a.transport);
      a.use(s.transport);
      clock += 119_999;
      await assert.rejects(a.sync(opts), (e: SyncTransportError) => e.code === 'rate_limited' && e.retryAfterMs === 1);
      assert.equal(s.log.length, 0);
      clock += 1;
      assert.equal((await a.sync(opts)).mode, 'restore');
    }));
  }

  it('keeps the later deadline of the backup', async () => world(async (w) => {
    const { a } = await pair(w);
    const later = JSON.stringify({ at: Date.now() + 600_000, attempt: 1, code: 'rate_limited' });
    await writeSyncMeta(a.db, META.retryAt, later);
    const backup = await backupOf(a, w.dir);
    await writeSyncMeta(a.db, META.retryAt, JSON.stringify({ at: Date.now() + 1000, attempt: 1, code: 'rate_limited' }));
    await restoreInto(a, backup);
    assert.equal(await readSyncMeta(a.db, META.retryAt), later);
  }));
});

describe('B05 page memory', () => {
  it('applies held content in bounded groups', async () => world(async (w) => {
    const d = await w.device();
    await d.sync();
    const r = await raw(w.server.transport(USER_A));
    for (let i = 0; i < 8; i++) await d.store.createFolder(`f${i}`);
    for (const op of await largeRivals(d, 'x'.repeat(400_000))) await r.push(op);
    const base = d.transport;
    d.use(blind(base));
    assert.equal((await d.sync({})).conflicts, 8);
    d.use(base);
    // Each held payload is read once per group, and groups are applied before the next is read.
    const events: string[] = [];
    const get = d.db.getFirst.bind(d.db);
    const tx = d.db.withTransaction.bind(d.db);
    let depth = 0;
    d.db.getFirst = (async (q: string, p?: any) => { if (!depth && q.startsWith('SELECT payload FROM sync_conflicts')) events.push('read'); return get(q, p); }) as typeof d.db.getFirst;
    d.db.withTransaction = (async (fn: any) => { depth++; try { return await tx(fn); } finally { depth--; events.push('write'); } }) as typeof d.db.withTransaction;
    assert.equal((await d.sync({ maintenance: false })).pulled, 8);
    d.db.getFirst = get;
    d.db.withTransaction = tx;
    const groups = events.join(',').split('write').map((g) => g.split('read').length - 1).filter(Boolean);
    assert.equal(groups.reduce((x, y) => x + y, 0), 8);
    assert.ok(Math.max(...groups) * 400_000 <= SYNC_LIMITS.responseBytes, groups.join(' '));
  }));
});

describe('B07 unavailable remote backups', () => {
  it('recognises an object that storage reports missing', async (t) => {
    const env = { u: process.env.EXPO_PUBLIC_SUPABASE_URL, k: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY };
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    t.after(() => {
      for (const [k, v] of [['EXPO_PUBLIC_SUPABASE_URL', env.u], ['EXPO_PUBLIC_SUPABASE_ANON_KEY', env.k]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    });
    let body: object = { statusCode: '404', error: 'not_found', message: 'Object not found' };
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body), { status: 400 }));
    const remote = createSupabaseSqliteCloudBackupRemote({ accessToken: () => 'token' });
    await assert.rejects(remote.download('u/preview/x.db'), (e) => isMissingObject(e));
    body = { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' };
    await assert.rejects(remote.download('u/preview/x.db'), (e) => !isMissingObject(e));
    body = { message: 'bad' };
    await assert.rejects(remote.download('u/preview/x.db'), (e) => !isMissingObject(e));
  });

  it('uploads a missing identical object again and verifies it', async () => world(async (w) => backupDevice(w, async (p, d) => {
    await d.import(PLAIN_PGN);
    const first = await p.cloud();
    p.bucket.objects.delete(first.meta.storagePath);
    p.bucket.failAfter = p.bucket.uploads;
    await assert.rejects(p.cloud(), /network_unavailable/);
    p.bucket.failAfter = Infinity;
    const again = await p.cloud();
    assert.deepEqual([again.deduped, again.meta.id], [true, first.meta.id]);
    assert.ok(p.bucket.objects.has(first.meta.storagePath));
    const uploads = p.bucket.uploads;
    assert.equal((await p.cloud()).deduped, true);
    assert.equal(p.bucket.uploads, uploads);
    await p.restoreCloud(first.meta.id);
  })));

  it('creates a new backup when a logically identical copy is gone', async () => world(async (w) => backupDevice(w, async (p, d) => {
    await d.import(PLAIN_PGN);
    const first = await p.cloud();
    p.bucket.objects.delete(first.meta.storagePath);
    await writeSyncMeta(d.db, META.maintenance, '1');
    const second = await p.cloud();
    assert.equal(second.deduped, false);
    assert.notEqual(second.meta.id, first.meta.id);
    const third = await p.cloud();
    assert.deepEqual([third.deduped, third.meta.id], [true, second.meta.id]);
    await p.restoreCloud(second.meta.id);
  })));

  it('repairs missing segments idempotently', async () => world(async (w) => {
    const runtime = createNodeGenerationBackupRuntime();
    const path = join(w.dir, 'snap');
    await writeFile(path, randomBytes(200_000));
    const m = await buildSegmentManifest(runtime, path, 'o', 'preview', 50_000);
    const bucket = new Storage();
    await uploadSegments(runtime, bucket, 'u/preview', path, m, () => undefined);
    bucket.objects.delete(segmentPath('u/preview', m.segments[2]!.storedSha256));
    assert.equal(await repairSegments(runtime, bucket, 'u/preview', m, path, null, () => undefined), false);
    assert.equal(await repairSegments(runtime, bucket, 'u/preview', m, path, m, () => undefined), true);
    const uploads = bucket.uploads;
    assert.equal(await repairSegments(runtime, bucket, 'u/preview', m, path, m, () => undefined), true);
    assert.equal(bucket.uploads, uploads);
    await assembleSegments(runtime, bucket, 'u/preview', m);
  }));
});

describe('B08 leftover restore copies', () => {
  const leftovers = (dir: string) => readdirSync(dir).filter((f) => /quarantine-|cloud-candidate|cloud-download/.test(f));

  for (const kind of ['local', 'cloud'] as const) {
    it(`removes the ${kind} candidate when space runs out`, async () => world(async (w) => backupDevice(w, async (p, d, dir) => {
      await d.import(PLAIN_PGN);
      const id = kind === 'local' ? (await p.local()).id : (await p.cloud()).meta.id;
      const fs = p.runtime.fs;
      const write = fs.writeExclusive;
      fs.writeExclusive = async (path, data) => {
        if (/quarantine-|cloud-candidate/.test(path)) { await write(path, (data as Uint8Array).slice(0, 100)); throw new Error('ENOSPC: no space left on device'); }
        await write(path, data);
      };
      await assert.rejects(kind === 'local' ? p.restoreLocal(id) : p.restoreCloud(id));
      fs.writeExclusive = write;
      assert.deepEqual(leftovers(dir), []);
      await (kind === 'local' ? p.restoreLocal(id) : p.restoreCloud(id));
    })));
  }

  it('sweeps orphans at boot only when no journal needs them', async () => world(async (w) => backupDevice(w, async (p, d, dir) => {
    await p.local();
    const { activeDb, root } = paths(dir);
    const orphan = `${activeDb}.quarantine-0123abcd`;
    writeFileSync(orphan, 'x');
    writeFileSync(`${activeDb}.cloud-candidate`, 'x');
    writeFileSync(`${activeDb}.cloud-download`, 'x');
    await d.db.close();
    writeFileSync(`${activeDb}.sync-required`, 'broken');
    await assert.rejects(bootRecovery(dir, OWNER, 'space-a'));
    assert.equal(leftovers(dir).length, 3);
    await p.runtime.fs.remove(`${activeDb}.sync-required`);
    writeFileSync(join(root, 'restore.journal.json.unreadable'), '{}');
    assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'idle');
    assert.ok(existsSync(orphan));
    await p.runtime.fs.remove(join(root, 'restore.journal.json.unreadable'));
    assert.equal(await bootRecovery(dir, OWNER, 'space-a'), 'idle');
    assert.deepEqual(leftovers(dir), []);
    d.db = NodeOpeningsSqlDatabase.open(activeDb);
    writeFileSync(join(root, 'cloud-upload-1.db'), 'x');
    await p.cloud();
    assert.equal(existsSync(join(root, 'cloud-upload-1.db')), false);
  })));
});
