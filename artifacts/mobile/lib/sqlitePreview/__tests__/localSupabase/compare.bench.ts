/** Comparison benchmark for 05D.2A bis. Runs on one size: node ... compare.bench.ts 1000 */
import assert from 'node:assert/strict';
import { mkdtemp, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { armLocalSyncFoundation } from '../../sync/outbox.ts';
import { SyncTransportError, type SyncTransport } from '../../sync/remote/contract.ts';
import type { SupabaseSyncExchange } from '../../sync/remote/supabaseTransport.ts';
import { Device } from '../lot05d1Fixture.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';
import { game } from '../syncVolumeGames.ts';
import { createAccount, deleteAccount, rows, signIn, space, sql } from './stack.ts';

type Meter = { calls: SupabaseSyncExchange[]; tx: number[]; heap: number; rss: number; depth: number };
const mib = (n: number) => +(n / 2 ** 20).toFixed(1);

function sample(m: Meter) {
  const u = process.memoryUsage();
  m.heap = Math.max(m.heap, u.heapUsed);
  m.rss = Math.max(m.rss, u.rss);
}

async function device(dir: string, name: string, account: Awaited<ReturnType<typeof createAccount>>, armed: boolean) {
  const meter: Meter = { calls: [], tx: [], heap: 0, rss: 0, depth: 0 };
  const session = await signIn(account);
  const transport = session.transport({ observe: (e) => { meter.calls.push(e); sample(meter); } });
  const d = await new Device(join(dir, `${name}.db`), account.id, `s-${name}`, transport).open(armed);
  const original = d.db.withTransaction.bind(d.db);
  d.db.withTransaction = async <T>(fn: (tx: OpeningsSqlDatabase) => Promise<T>) => {
    if (meter.depth > 0) return original(fn);
    const t0 = performance.now();
    meter.depth++;
    try { return await original(fn); } finally { meter.depth--; meter.tx.push(performance.now() - t0); sample(meter); }
  };
  return { d, meter };
}

/** A local write requested every 50 ms on the shared connection, as the interface would. */
function writer(m: Meter, d: Device) {
  let max = 0, n = 0, stopped = false;
  let due = performance.now() + 50;
  const loop = (async () => {
    while (!stopped) {
      await new Promise((r) => setTimeout(r, 50));
      while (m.depth > 0) await new Promise((r) => setImmediate(r));
      await d.db.withTransaction((tx) => tx.run("UPDATE sync_meta SET value = value WHERE key = 'armed'"));
      max = Math.max(max, performance.now() - due); n++;
      due = performance.now() + 50;
    }
  })();
  return async () => { stopped = true; await loop; return { max, n }; };
}

async function phase<T>(m: Meter, work: () => Promise<T>, dev?: Device) {
  m.calls.length = 0; m.tx.length = 0;
  await new Promise((r) => setImmediate(r));
  globalThis.gc?.();
  const s = process.memoryUsage();
  m.heap = s.heapUsed; m.rss = s.rss;
  const timer = setInterval(() => sample(m), 10);
  const stop = dev ? writer(m, dev) : null;
  const t0 = performance.now();
  const result = await work();
  const ms = Math.round(performance.now() - t0);
  const wait = stop ? await stop() : null;
  clearInterval(timer);
  sample(m);
  await new Promise((r) => setImmediate(r));
  globalThis.gc?.();
  const sum = (f: (c: SupabaseSyncExchange) => number) => m.calls.reduce((n, c) => n + f(c), 0);
  return { result, stats: {
    ms, requests: m.calls.length, up: sum((c) => c.requestBytes), down: sum((c) => c.responseBytes),
    maxResponse: Math.max(0, ...m.calls.map((c) => c.responseBytes)),
    txCount: m.tx.length, txMaxMs: Math.round(Math.max(0, ...m.tx)),
    concurrentWaitMs: wait ? Math.round(wait.max) : undefined,
    heapPeakMiB: mib(m.heap), rssPeakMiB: mib(m.rss), heapRetainedMiB: mib(process.memoryUsage().heapUsed),
  } };
}

async function backupSize(d: Device, dir: string) {
  const out = join(dir, 'snap.db');
  await d.db.exec(`VACUUM INTO '${out}'`);
  const size = (await stat(out)).size;
  await rm(out);
  return size;
}

const n = Number(process.argv[2]);
sql('truncate anychess_sync.spaces cascade;');
const dir = await mkdtemp(join(tmpdir(), 'cmp-'));
const account = await createAccount();
const { d: a, meter: ma } = await device(dir, 'a', account, false);
const { d: b, meter: mb } = await device(dir, 'b', account, true);
const folders: string[] = [];
for (let i = 0; i < 10; i++) folders.push((await a.store.createFolder(`Dossier ${i}`)).id);
const add = async (d: Device, from: number, count: number) => {
  for (let i = 0; i < count; i += 500) await d.store.addGames(Array.from({ length: Math.min(500, count - i) }, (_, j) => game(from + i + j, folders[(from + i + j) % 10]!)));
};
await add(a, 0, n);
const before = (await stat(a.path)).size;
const backupBefore = await backupSize(a, dir);
await armLocalSyncFoundation(a.db);
const publish = await phase(ma, () => a.sync({ initialPublication: 'grant' }), a);
const fetched = await phase(mb, () => b.sync({ initialPublication: 'grant' }), b);
assert.equal(publish.result.conflicts + fetched.result.conflicts + publish.result.rejected + publish.result.deferred, 0);
const sqliteA = (await stat(a.path)).size;
const sqliteB = (await stat(b.path)).size;
const backupA = await backupSize(a, dir);
const acks = await a.db.getFirst<{ n: number; bytes: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(payload AS BLOB))),0) AS bytes FROM sync_outbox WHERE status = 'acked'");
sql('vacuum analyze anychess_sync.entities; vacuum analyze anychess_sync.receipts; vacuum analyze anychess_sync.anchors;');
const pg = rows<{ total: number; indexes: number }>(`select sum(pg_total_relation_size(oid))::bigint as total, sum(pg_indexes_size(oid))::bigint as indexes from pg_class where relnamespace = 'anychess_sync'::regnamespace and relkind = 'r'`)[0];
const idle = await phase(ma, () => a.sync({}));
let retained = 0;
for (let i = 0; i < 5; i++) retained = (await phase(ma, () => a.sync({}))).stats.heapRetainedMiB;
const mass = Math.max(20, Math.floor(n / 10));
await add(a, n, mass);
const cut = (d: Device, method: 'push' | 'pull'): SyncTransport => {
  const base = d.transport;
  return { ...base, [method]: async (r: never) => { await (base[method] as (q: never) => Promise<unknown>)(r); throw new SyncTransportError('unavailable'); } };
};
const ta = a.transport; a.use(cut(a, 'push')); await assert.rejects(a.sync({})); a.use(ta);
const resumeUp = await phase(ma, () => a.sync({}));
const tb = b.transport; b.use(cut(b, 'pull')); await assert.rejects(b.sync({ pageSize: 10 })); b.use(tb);
const resumeDown = await phase(mb, () => b.sync({}));
assert.equal(resumeUp.result.conflicts + resumeDown.result.conflicts, 0);
const k = Math.min(50, n);
for (let i = 0; i < k; i++) { await a.store.renameGame(`game_bench_${i}`, `A${i}`); await b.store.renameGame(`game_bench_${i}`, `B${i}`); }
await a.sync({});
const conflict = await phase(mb, () => b.sync({}));
const cv = await b.db.getFirst<{ n: number; bytes: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(payload AS BLOB))),0) AS bytes FROM sync_conflicts');
console.log(JSON.stringify({ games: n, publish: publish.stats, fetch: fetched.stats, idle: idle.stats, retainedAfterCyclesMiB: retained,
  resumeUp: resumeUp.stats, resumeDown: resumeDown.stats, conflict: conflict.stats,
  sqlite: { before, a: sqliteA, b: sqliteB }, backup: { before: backupBefore, a: backupA },
  acks: { rows: Number(acks!.n), bytes: Number(acks!.bytes) }, postgres: { ...pg, receipts: space(account.id)!.receipts },
  conflicts: { rows: Number(cv!.n), bytes: Number(cv!.bytes) } }));
await a.db.close(); await b.db.close();
deleteAccount(account);
await removeSqlitePreviewTempRoot(dir);
