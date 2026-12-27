/**
 * Volume measurements against the local Supabase stack.
 * scripts/lot05d2a/local-supabase.sh bench 100 1000 5000 10000
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { armLocalSyncFoundation } from '../../sync/outbox.ts';
import { SyncTransportError, type SyncTransport } from '../../sync/remote/contract.ts';
import type { SupabaseSyncExchange } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';
import { game } from '../syncVolumeGames.ts';
import { createAccount, deleteAccount, rows, signIn, space, sql } from './stack.ts';

type Meter = { calls: SupabaseSyncExchange[]; tx: number[]; gzip: number };

async function device(dir: string, name: string, account: Awaited<ReturnType<typeof createAccount>>, armed: boolean, sampleGzip: boolean) {
  const meter: Meter = { calls: [], tx: [], gzip: 0 };
  const session = await signIn(account);
  const transport = session.transport({
    observe: (e) => void meter.calls.push(e),
    fetch: sampleGzip
      ? async (input, init) => {
          meter.gzip += gzipSync(String(init!.body)).length;
          const res = await fetch(input, init);
          const body = await res.arrayBuffer();
          meter.gzip += gzipSync(new Uint8Array(body)).length;
          return new Response(body, { status: res.status, headers: res.headers });
        }
      : undefined,
  });
  const d = await new Device(join(dir, `${name}.db`), account.id, `s-${name}`, transport).open(armed);
  const original = d.db.withTransaction.bind(d.db);
  let depth = 0;
  d.db.withTransaction = async <T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>) => {
    if (depth > 0) return original(fn);
    const t0 = performance.now();
    depth++;
    try {
      return await original(fn);
    } finally {
      depth--;
      meter.tx.push(performance.now() - t0);
    }
  };
  return { d, meter };
}

async function outbox(d: Device) {
  const list = await d.db.getAll<{ status: string; n: number; bytes: number }>(
    'SELECT status, COUNT(*) AS n, SUM(length(CAST(payload AS BLOB))) AS bytes FROM sync_outbox GROUP BY status',
  );
  return Object.fromEntries(list.map((r) => [r.status, { rows: Number(r.n), bytes: Number(r.bytes) }]));
}

async function phase<T>(meter: Meter, work: () => Promise<T>) {
  meter.calls.length = 0;
  meter.tx.length = 0;
  meter.gzip = 0;
  await new Promise((r) => setImmediate(r));
  globalThis.gc?.();
  const start = process.memoryUsage();
  let peakHeap = start.heapUsed;
  let peakRss = start.rss;
  const timer = setInterval(() => {
    const m = process.memoryUsage();
    peakHeap = Math.max(peakHeap, m.heapUsed);
    peakRss = Math.max(peakRss, m.rss);
  }, 20);
  const t0 = performance.now();
  const result = await work();
  const ms = Math.round(performance.now() - t0);
  clearInterval(timer);
  const end = process.memoryUsage();
  peakHeap = Math.max(peakHeap, end.heapUsed);
  peakRss = Math.max(peakRss, end.rss);
  await new Promise((r) => setImmediate(r));
  globalThis.gc?.();
  const retained = process.memoryUsage().heapUsed;
  const sum = (f: (c: SupabaseSyncExchange) => number) => meter.calls.reduce((n, c) => n + f(c), 0);
  const tx = [...meter.tx].sort((x, y) => x - y);
  return {
    result,
    stats: {
      ms,
      requests: meter.calls.length,
      up: sum((c) => c.requestBytes),
      down: sum((c) => c.responseBytes),
      gzip: meter.gzip || undefined,
      httpMs: sum((c) => c.durationMs),
      httpMaxMs: Math.max(0, ...meter.calls.map((c) => c.durationMs)),
      txCount: tx.length,
      txTotalMs: Math.round(tx.reduce((n, x) => n + x, 0)),
      txP95Ms: Math.round(tx[Math.floor(tx.length * 0.95)] ?? 0),
      txMaxMs: Math.round(tx.at(-1) ?? 0),
      heapPeakMiB: +(peakHeap / 2 ** 20).toFixed(1),
      heapDeltaMiB: +((peakHeap - start.heapUsed) / 2 ** 20).toFixed(1),
      heapRetainedMiB: +(retained / 2 ** 20).toFixed(1),
      rssPeakMiB: +(peakRss / 2 ** 20).toFixed(1),
    },
  };
}

function postgresSize() {
  sql('vacuum analyze anychess_sync.entities; vacuum analyze anychess_sync.receipts; vacuum analyze anychess_sync.anchors;');
  const list = rows<{ name: string; total: number; indexes: number; toast: number }>(
    `select relname as name, pg_total_relation_size(oid) as total, pg_indexes_size(oid) as indexes,
       case when reltoastrelid <> 0 then pg_total_relation_size(reltoastrelid) else 0 end as toast
     from pg_class where relnamespace = 'anychess_sync'::regnamespace and relkind = 'r' order by relname`,
  );
  return { total: list.reduce((n, r) => n + r.total, 0), indexes: list.reduce((n, r) => n + r.indexes, 0), tables: Object.fromEntries(list.map((r) => [r.name, r.total])) };
}

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
for (const n of sizes.length ? sizes : [100, 1000, 5000]) {
  sql('truncate anychess_sync.spaces cascade;');
  const dir = await mkdtemp(join(tmpdir(), 'lot05d2a-bench-'));
  const account = await createAccount();
  const gz = process.env.BENCH_GZIP === '1';
  const { d: a, meter: ma } = await device(dir, 'a', account, false, gz);
  const { d: b, meter: mb } = await device(dir, 'b', account, true, gz);
  const folders: string[] = [];
  for (let i = 0; i < 10; i++) folders.push((await a.store.createFolder(`Dossier ${i}`)).id);
  const add = async (d: Device, from: number, count: number, folder?: string) => {
    for (let i = 0; i < count; i += 500) {
      await d.store.addGames(Array.from({ length: Math.min(500, count - i) }, (_, j) => game(from + i + j, folder ?? folders[(from + i + j) % 10]!)));
    }
  };
  await add(a, 0, n);
  const before = (await stat(a.path)).size;
  await armLocalSyncFoundation(a.db);

  const publish = await phase(ma, () => a.sync({ initialPublication: 'grant' }));
  const fetched = await phase(mb, () => b.sync({ initialPublication: 'grant' }));
  assert.equal(publish.result.conflicts + fetched.result.conflicts + publish.result.rejected + publish.result.deferred, 0);
  assert.equal(fetched.result.pushed, 0);
  const outboxAfterPublish = await outbox(a);
  const sizeA = (await stat(a.path)).size;
  const sizeB = (await stat(b.path)).size;
  const pg = postgresSize();
  const server = space(account.id)!;

  const idle = await phase(ma, () => a.sync({}));
  assert.equal(idle.stats.requests, 1);
  await a.store.renameGame('game_bench_0', 'Isolée');
  const oneUp = await phase(ma, () => a.sync({}));
  const oneDown = await phase(mb, () => b.sync({}));
  assert.equal(oneUp.result.pushed, 1);
  assert.equal(oneDown.result.pulled, 1);
  for (let i = 1; i <= 20; i++) await b.store.renameGame(`game_bench_${i}`, `Delta ${i}`);
  const deltaUp = await phase(mb, () => b.sync({}));
  const deltaDown = await phase(ma, () => a.sync({}));
  assert.equal(deltaUp.result.pushed, 20);
  assert.equal(deltaDown.result.pulled, 20);

  const mass = Math.max(20, Math.floor(n / 10));
  const t0 = performance.now();
  const bulk = await a.store.createFolder('Import massif');
  await add(a, n, mass, bulk.id);
  const importLocalMs = Math.round(performance.now() - t0);
  const importUp = await phase(ma, () => a.sync({}));
  const importDown = await phase(mb, () => b.sync({}));
  assert.equal(importUp.result.pushed, importDown.result.pulled);

  // Interrupted publication and interrupted fetch, then their resumption.
  await add(a, n + mass, mass);
  const cut = (d: Device, method: 'push' | 'pull', after: number): SyncTransport => {
    const base = d.transport;
    let seen = 0;
    return { ...base, [method]: async (r: never) => {
      const res = await (base[method] as (q: never) => Promise<unknown>)(r);
      if (++seen === after) throw new SyncTransportError('unavailable');
      return res;
    } };
  };
  const ta = a.transport;
  a.use(cut(a, 'push', 1));
  await assert.rejects(a.sync({}));
  a.use(ta);
  const resumeUp = await phase(ma, () => a.sync({}));
  const tb = b.transport;
  b.use(cut(b, 'pull', 1));
  await assert.rejects(b.sync({ pageSize: 10 }));
  b.use(tb);
  const resumeDown = await phase(mb, () => b.sync({}));
  assert.equal(resumeUp.result.conflicts + resumeDown.result.conflicts, 0);

  const t1 = performance.now();
  await a.store.deleteFolder(bulk.id);
  const deleteLocalMs = Math.round(performance.now() - t1);
  const deleteUp = await phase(ma, () => a.sync({ confirmMassDelete: true }));
  const deleteDown = await phase(mb, () => b.sync({}));
  assert.equal(deleteUp.result.pushed, deleteDown.result.pulled);
  assert.equal(deleteUp.result.conflicts + deleteDown.result.conflicts, 0);

  const final = await phase(mb, () => b.sync({}));
  assert.equal(final.result.verification, 'complete');
  assert.equal(final.result.dependencies, 0);

  console.log(JSON.stringify({
    games: n,
    entities: server.live_count,
    mass,
    publish: publish.stats,
    fetch: fetched.stats,
    idle: idle.stats,
    isolated: { up: oneUp.stats, down: oneDown.stats },
    delta20: { up: deltaUp.stats, down: deltaDown.stats },
    massImport: { localMs: importLocalMs, up: importUp.stats, down: importDown.stats },
    resume: { up: resumeUp.stats, down: resumeDown.stats },
    massDelete: { localMs: deleteLocalMs, up: deleteUp.stats, down: deleteDown.stats },
    sqlite: { beforeSync: before, a: sizeA, b: sizeB, aEnd: (await stat(a.path)).size, bEnd: (await stat(b.path)).size },
    postgres: { ...pg, payloadBytes: server.bytes_used, receipts: server.receipts, end: postgresSize() },
    outbox: { afterPublish: outboxAfterPublish, end: await outbox(a), receiver: await outbox(b) },
  }));
  await a.db.close();
  await b.db.close();
  deleteAccount(account);
  await removeSqlitePreviewTempRoot(dir);
}
