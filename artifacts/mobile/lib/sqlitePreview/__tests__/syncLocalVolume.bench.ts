/**
 * Local volume measurements of the 05D.1 prototype. Not part of the test suite.
 * node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/sqlitePreview/__tests__/syncLocalVolume.bench.ts 100 1000 5000
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import { importPgnGames } from '../../gameLibrary/importPgnGames.ts';
import type { ImportedChessGame } from '../../gameLibrary/types.ts';
import { armLocalSyncFoundation } from '../sync/outbox.ts';
import type { SyncTransport } from '../sync/remote/contract.ts';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

function template(i: number): ImportedChessGame {
  const chess = new Chess();
  const plies = 50 + Math.floor(rand() * 60);
  for (let p = 0; p < plies && !chess.isGameOver(); p++) {
    const moves = chess.moves();
    chess.move(moves[Math.floor(rand() * moves.length)]);
  }
  chess.setHeader('Event', `Tournoi ${i}`);
  chess.setHeader('White', `Blanc ${i}`);
  chess.setHeader('Black', `Noir ${i}`);
  chess.setHeader('Date', '2026.12.01');
  let pgn = chess.pgn();
  if (i % 4 === 0) pgn = pgn.replace(/^1\. (\S+)/m, '1. $1 { Ouverture }');
  return importPgnGames(pgn, { fileName: 'mesure.pgn', importedAt: 1_800_000_000_000 + i }).imported[0]!;
}

const templates = Array.from({ length: 40 }, (_, i) => template(i));

function game(i: number, folderId: string): ImportedChessGame {
  const t = templates[i % templates.length]!;
  const white = `Joueur ${i}`;
  const headers = { ...t.headers, white };
  return {
    ...t,
    id: `game_bench_${i}`,
    headers,
    fingerprint: [white, headers.black ?? '', headers.result ?? '', headers.date ?? '', headers.event ?? '', t.initialFen, t.moves.map((m) => m.san).join(' ')].join('|'),
    folderId,
    displayName: `Partie ${i}`,
    source: { ...t.source, importedAt: 1_800_000_000_000 + i, rawPgn: t.source.rawPgn!.replace(/\[White "[^"]*"\]/, `[White "${white}"]`) },
  };
}

type Meter = { requests: number; up: number; down: number };
function metered(base: SyncTransport, meter: Meter): SyncTransport {
  const wrap = <K extends keyof SyncTransport>(k: K) =>
    (async (req: Parameters<SyncTransport[K]>[0]) => {
      meter.requests++;
      meter.up += Buffer.byteLength(JSON.stringify(req));
      const res = await (base[k] as (r: typeof req) => Promise<unknown>)(req);
      meter.down += Buffer.byteLength(JSON.stringify(res));
      return res;
    }) as SyncTransport[K];
  return { open: wrap('open'), push: wrap('push'), lookup: wrap('lookup'), pull: wrap('pull'), snapshot: wrap('snapshot'), completeReconcile: wrap('completeReconcile') };
}

async function outbox(d: Device) {
  const rows = await d.db.getAll<{ status: string; n: number; bytes: number }>(
    'SELECT status, COUNT(*) AS n, SUM(length(CAST(payload AS BLOB))) AS bytes FROM sync_outbox GROUP BY status',
  );
  return Object.fromEntries(rows.map((r) => [r.status, { rows: Number(r.n), bytes: Number(r.bytes) }]));
}

async function phase<T>(meter: Meter, work: () => Promise<T>) {
  meter.requests = meter.up = meter.down = 0;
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
  return { result, ms, ...meter, heapPeakMiB: +(peakHeap / 2 ** 20).toFixed(1), heapDeltaMiB: +((peakHeap - start.heapUsed) / 2 ** 20).toFixed(1), rssPeakMiB: +(peakRss / 2 ** 20).toFixed(1) };
}

const sizes = process.argv.slice(2).map(Number).filter(Boolean);
for (const n of sizes.length ? sizes : [100, 1000, 5000]) {
  const dir = await mkdtemp(join(tmpdir(), 'lot05d1-bench-'));
  const server = new MemorySyncServer();
  const ma: Meter = { requests: 0, up: 0, down: 0 };
  const mb: Meter = { requests: 0, up: 0, down: 0 };
  const a = await new Device(join(dir, 'a.db'), USER_A, 'sa', metered(server.transport(USER_A), ma)).open(false);
  const b = await new Device(join(dir, 'b.db'), USER_A, 'sb', metered(server.transport(USER_A), mb)).open();
  const folders: string[] = [];
  for (let i = 0; i < 10; i++) folders.push((await a.store.createFolder(`Dossier ${i}`)).id);
  for (let i = 0; i < n; i += 500) {
    await a.store.addGames(Array.from({ length: Math.min(500, n - i) }, (_, j) => game(i + j, folders[(i + j) % 10]!)));
  }
  const before = (await stat(a.path)).size;
  await armLocalSyncFoundation(a.db);
  let peakOutbox = 0;
  const pushA = a.transport.push;
  a.use({
    ...a.transport,
    push: async (r) => {
      if (!peakOutbox) peakOutbox = Number((await a.db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_outbox'))!.n);
      return pushA(r);
    },
  });
  const publish = await phase(ma, () => a.sync({ initialPublication: 'grant' }));
  const fetch = await phase(mb, () => b.sync({ initialPublication: 'grant' }));
  assert.equal(publish.result.conflicts + fetch.result.conflicts + publish.result.rejected, 0);
  assert.equal(fetch.result.pushed, 0);
  const outboxAfterPublish = await outbox(a);
  const sizeA = (await stat(a.path)).size;
  const sizeB = (await stat(b.path)).size;

  await a.store.renameGame('game_bench_0', 'Isolée');
  const outboxOne = await outbox(a);
  const oneUp = await phase(ma, () => a.sync());
  const oneDown = await phase(mb, () => b.sync());
  assert.equal(oneUp.result.pushed, 1);
  assert.equal(oneDown.result.pulled, 1);

  for (let i = 1; i <= 20; i++) await b.store.renameGame(`game_bench_${i}`, `Delta ${i}`);
  const deltaUp = await phase(mb, () => b.sync());
  const deltaDown = await phase(ma, () => a.sync());
  assert.equal(deltaUp.result.pushed, 20);
  assert.equal(deltaDown.result.pulled, 20);
  const idle = await phase(ma, () => a.sync());
  assert.equal(idle.requests, 1);

  const entities = server.entities(USER_A, 'preview').length;
  const serverPayloadBytes = server.space(USER_A, 'preview')!.bytes;
  const heap = () => {
    globalThis.gc?.();
    return process.memoryUsage().heapUsed / 2 ** 20;
  };
  const bytesOf = (list: Array<{ payload: string }>) => list.reduce((n, e) => n + Buffer.byteLength(e.payload), 0) / 2 ** 20;
  const listMiB = bytesOf(await a.client.adapter.list(a.db));
  let batchMiB = 0;
  for await (const batch of a.client.adapter.batches(a.db)) batchMiB = Math.max(batchMiB, bytesOf(batch));
  const h2 = heap();
  server.restore(new Map());
  const serverMiB = h2 - heap();
  const strip = ({ result: _r, ...rest }: Awaited<ReturnType<typeof phase>>) => rest;
  console.log(JSON.stringify({
    games: n,
    entities,
    retainedMiB: { fullList: +listMiB.toFixed(1), oneBatch: +batchMiB.toFixed(1), simulatedServer: +serverMiB.toFixed(1) },
    publish: strip(publish),
    fetch: strip(fetch),
    isolated: { up: strip(oneUp), down: strip(oneDown) },
    delta20: { up: strip(deltaUp), down: strip(deltaDown) },
    idle: strip(idle),
    sqlite: { beforeSync: before, a: sizeA, b: sizeB },
    serverPayloadBytes,
    outbox: { peakRows: peakOutbox, afterPublish: outboxAfterPublish, afterOneEdit: outboxOne, end: await outbox(a), receiver: await outbox(b) },
  }));
  await a.db.close();
  await b.db.close();
  await removeSqlitePreviewTempRoot(dir);
}
