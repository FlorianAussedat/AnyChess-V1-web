/** 05D.2A bis: backups of large libraries (A05). */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { portableSha256 } from '../backupStream.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { SQLITE_CLOUD_BACKUP_MAX_BYTES } from '../sqliteCloudBackupRemote.ts';
import { assembleSegments, buildSegmentManifest, isSegmented, manifestBytes, parseSegmentManifest, segmentPath, uploadSegments } from '../sqliteCloudSegments.ts';
import { armLocalSyncFoundation, markSyncOpInFlight, markSyncOpRetry } from '../sync/outbox.ts';
import { PLAIN_PGN, RICH_PGN, USER_A, world } from './lot05d1Fixture.ts';
import { BackupDevice, Bucket } from './lot05d2aBisBackupFixture.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function temp(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'bis-backup-'));
  try { await run(dir); } finally { await removeSqlitePreviewTempRoot(dir); }
}

describe('A05 large backups', () => {
  it('hashes incrementally like the reference implementation', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 100_003]) {
      const data = randomBytes(n);
      const h = portableSha256();
      for (let i = 0; i < n; i += 37) h.update(data.subarray(i, i + 37));
      assert.equal(h.digest(), sha(data));
    }
  });

  it('segments compressible and incompressible data and verifies every segment', async () => temp(async (dir) => {
    const runtime = createNodeGenerationBackupRuntime();
    for (const [name, data, encoding] of [['zero', Buffer.alloc(300_000), 'deflate'], ['noise', randomBytes(300_000), 'raw']] as const) {
      const path = join(dir, name);
      await writeFile(path, data);
      const m = await buildSegmentManifest(runtime, path, 'owner', 'preview', 64 * 1024);
      assert.ok(m.segments.every((s) => s.encoding === encoding));
      assert.equal(m.sha256, sha(data));
      const bucket = new Bucket();
      await uploadSegments(runtime, bucket, 'u/preview', path, m, () => undefined);
      const parsed = parseSegmentManifest(manifestBytes(m), 'owner', 'preview');
      const out = join(dir, `${name}.out`);
      await assembleSegments(runtime, bucket, 'u/preview', parsed, out);
      assert.equal(sha(await runtime.fs.readBytes(out)), m.sha256);
      assert.throws(() => parseSegmentManifest(manifestBytes(m), 'other', 'preview'), /owner_mismatch/);
      assert.throws(() => parseSegmentManifest(manifestBytes(m), 'owner', 'dev'), /owner_mismatch/);
      assert.throws(() => parseSegmentManifest(manifestBytes({ ...m, bytes: m.bytes + 1 }), 'owner', 'preview'), /integrity/);
      assert.throws(() => parseSegmentManifest(manifestBytes({ ...m, version: 2 as 1 }), 'owner', 'preview'), /integrity/);
      const key = segmentPath('u/preview', m.segments[1]!.storedSha256);
      bucket.objects.get(key)![0]! ^= 1;
      await assert.rejects(assembleSegments(runtime, bucket, 'u/preview', m), /integrity/);
      bucket.objects.delete(key);
      await assert.rejects(assembleSegments(runtime, bucket, 'u/preview', m), /download_failed/);
    }
  }));

  it('backs up and restores a database larger than one storage object', async () => world(async (w) => {
    const dir = join(w.dir, 'p');
    await mkdir(dir);
    const p = new BackupDevice(dir, w.server.transport(USER_A));
    const d = await p.device.open();
    try {
      const g = await d.import(RICH_PGN);
      await d.sync();
      const small = await p.cloud();
      assert.equal(isSegmented(small.meta.inventory), false);
      await d.db.withTransaction(async (tx) => {
        for (let i = 0; i < 36; i++) await tx.run('INSERT INTO kv_docs (key, value) VALUES (?, ?)', [`bis.filler.${i}`, randomBytes(768 * 1024).toString('base64')]);
      });
      await d.store.renameGame(g.id, 'Pending');
      const pending = (await d.pending())[0]!;

      p.bucket.failAfter = p.bucket.uploads + 3;
      await assert.rejects(p.cloud(), /network_unavailable/);
      assert.equal(p.bucket.rows.length, 1);
      assert.deepEqual(readdirSync(join(dir, 'backups')).filter((f) => f.startsWith('cloud-upload-')), []);
      p.bucket.failAfter = Infinity;
      p.bucket.capacity = p.bucket.used + 1024;
      await assert.rejects(p.cloud(), /storage_quota/);
      p.bucket.capacity = Infinity;
      const before = p.bucket.uploads;
      const large = await p.cloud();
      assert.ok(isSegmented(large.meta.inventory));
      assert.ok(Number(large.meta.inventory.snapshotBytes) > SQLITE_CLOUD_BACKUP_MAX_BYTES);
      const manifest = parseSegmentManifest(p.bucket.objects.get(large.meta.storagePath)!, d.owner, 'preview');
      assert.ok(p.bucket.uploads - before <= manifest.segments.length + 1);
      for (const path of p.bucket.objects.keys()) assert.ok(path.startsWith(`${USER_A}/preview/`));
      assert.equal((await p.cloud()).deduped, true);

      const local = await p.local();
      assert.ok(local.bytes > SQLITE_CLOUD_BACKUP_MAX_BYTES);
      await d.sync({});
      await d.store.deleteGame(g.id);
      await d.sync({});

      const key = segmentPath(`${USER_A}/preview`, manifest.segments[0]!.storedSha256);
      const kept = p.bucket.objects.get(key)!;
      p.bucket.objects.delete(key);
      await assert.rejects(p.restoreCloud(large.meta.id));
      assert.equal(existsSync(`${d.path}.cloud-download`), false);
      assert.equal(await d.store.getGame(g.id), null);
      p.bucket.objects.set(key, kept);

      await p.restoreCloud(large.meta.id);
      assert.equal(existsSync(`${d.path}.cloud-download`), false);
      assert.equal((await d.store.getGame(g.id))!.displayName, 'Pending');
      assert.ok((await d.ops()).some((o) => o.op_id === pending.op_id));
      const r = await d.sync({});
      assert.equal(r.mode, 'restore');
      assert.equal(r.pushed, 0);

      await p.restoreLocal(local.id);
      assert.equal((await d.store.getGame(g.id))!.displayName, 'Pending');
      await p.restoreCloud(small.meta.id);
      assert.ok(await d.store.getGame(g.id));
      assert.equal(await d.db.getFirst("SELECT 1 FROM kv_docs WHERE key = 'bis.filler.0'"), null);
    } finally {
      await d.db.close();
    }
  }));

  it('does not deduplicate a backup that carries new unresolved sync work', async () => world(async (w) => {
    const dir = join(w.dir, 'p');
    await mkdir(dir);
    const p = new BackupDevice(dir, w.server.transport(USER_A));
    const d = await p.device.open(false);
    try {
      await d.import(PLAIN_PGN);
      const first = await p.cloud();
      assert.equal(first.meta.inventory.syncDigest, undefined);
      assert.equal((await p.cloud()).deduped, true);
      await armLocalSyncFoundation(d.db);
      await d.sync();
      const synced = await p.cloud();
      assert.equal(synced.deduped, false);
      await d.sync({});
      assert.equal((await p.cloud()).deduped, true);
      await d.store.createFolder('x');
      const pending = await p.cloud();
      assert.ok(pending.meta.inventory.syncDigest);
      const [op] = await d.pending();
      await markSyncOpInFlight(d.db, op!.op_id);
      const flight = await p.cloud();
      assert.equal(flight.deduped, false);
      await markSyncOpRetry(d.db, op!.op_id, 'unavailable');
      assert.equal((await p.cloud()).deduped, false);
      assert.equal((await p.cloud()).deduped, true);
      await d.sync({});
      await p.restoreCloud(synced.meta.id);
      assert.equal((await d.sync({})).mode, 'restore');
    } finally {
      await d.db.close();
    }
  }));
});
