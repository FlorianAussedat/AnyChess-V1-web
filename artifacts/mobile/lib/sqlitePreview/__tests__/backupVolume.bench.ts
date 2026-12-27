/**
 * Backup and restore of a library through the sync states of 05D.2A bis.
 * node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/sqlitePreview/__tests__/backupVolume.bench.ts 1000
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { armLocalSyncFoundation, markSyncOpInFlight, markSyncOpRetry } from '../sync/outbox.ts';
import { isSegmented } from '../sqliteCloudSegments.ts';
import { SyncTransportError } from '../sync/remote/contract.ts';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { BackupDevice } from './lot05d2aBisBackupFixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { game } from './syncVolumeGames.ts';

const n = Number(process.argv[2]);
const dir = await mkdtemp(join(tmpdir(), 'bkvol-'));
const server = new MemorySyncServer();
server.quotaBytes = Number.MAX_SAFE_INTEGER;
await mkdir(join(dir, 'a'));
const p = new BackupDevice(join(dir, 'a'), server.transport(USER_A));
const a = await p.device.open(false);
const b = await new Device(join(dir, 'b.db'), USER_A, 'space-b', server.transport(USER_A)).open();
const f = await a.store.createFolder('F');
for (let i = 0; i < n; i += 500) await a.store.addGames(Array.from({ length: Math.min(500, n - i) }, (_, j) => game(i + j, f.id)));

const states: Record<string, unknown> = {};
async function backup(name: string) {
  const t0 = performance.now();
  const { meta, deduped } = await p.cloud();
  const ms = Math.round(performance.now() - t0);
  const seg = isSegmented(meta.inventory);
  states[name] = { ms, deduped, segmented: seg, snapshot: seg ? meta.inventory.snapshotBytes : meta.byteSize, stored: seg ? meta.inventory.storedBytes : meta.byteSize,
    open: (await a.pending()).length, conflicts: (await a.conflicts()).length };
  return meta.id;
}

await backup('before');
await armLocalSyncFoundation(a.db);
assert.equal((await a.sync()).status!.state, 'synced');
await b.sync();
const published = await backup('published');
const k = Math.max(10, Math.floor(n / 20));
for (let r = 0; r < 3; r++) {
  for (let i = 0; i < k; i++) await a.store.renameGame(`game_bench_${i}`, `R${r}-${i}`);
  await a.sync({});
}
await b.sync({});
await backup('edited');
await a.store.renameGame('game_bench_0', 'uncertain');
await markSyncOpInFlight(a.db, (await a.pending())[0]!.op_id);
await backup('in_flight');
await markSyncOpRetry(a.db, (await a.pending())[0]!.op_id, 'unavailable');
await backup('retry');
await a.store.renameGame('game_bench_1', 'pending');
await backup('pending');
await a.sync({});
await b.sync({});
await b.store.renameGame('game_bench_2', 'B');
await b.sync({});
await a.store.renameGame('game_bench_2', 'A');
await a.sync({});
assert.ok((await a.conflicts()).length >= 2);
const conflicted = await backup('conflict');
const conflicts = await a.client.conflicts();

// Interrupted upload keeps the previous backup.
await a.store.renameGame('game_bench_3', 'later');
const rows = p.bucket.rows.length;
p.bucket.failAfter = p.bucket.uploads;
await assert.rejects(p.cloud());
p.bucket.failAfter = Infinity;
assert.equal(p.bucket.rows.length, rows);
const base = a.transport;
a.use({ ...base, push: async (q) => { await base.push(q); throw new SyncTransportError('unavailable'); } });
await assert.rejects(a.sync({}));
a.use(base);
const interrupted = await backup('interrupted');

const local = await p.local();
const t1 = performance.now();
await p.restoreCloud(conflicted);
const restoreMs = Math.round(performance.now() - t1);
assert.deepEqual((await a.client.conflicts()).map((c) => [c.id, c.remote?.digest, c.local?.digest]), conflicts.map((c) => [c.id, c.remote?.digest, c.local?.digest]));
const after = await a.sync({});
assert.equal(after.mode, 'restore');
assert.equal(after.pushed, 0);
await p.restoreLocal(local.id);
assert.equal((await a.sync({})).mode, 'restore');
await p.restoreCloud(interrupted);
assert.equal((await a.sync({})).mode, 'restore');
await p.restoreCloud(published);
const last = await a.sync({});
assert.equal(last.mode, 'restore');
assert.equal(last.pushed, 0);
const sqlite = (await stat(a.path)).size;
console.log(JSON.stringify({ games: n, states, localBytes: local.bytes, restoreMs, sqlite, maxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) }));
await a.db.close();
await b.db.close();
await rm(join(dir, 'a'), { recursive: true, force: true });
await removeSqlitePreviewTempRoot(dir);
