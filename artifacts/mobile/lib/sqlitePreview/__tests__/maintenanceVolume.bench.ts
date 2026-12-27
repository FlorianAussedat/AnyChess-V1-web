/**
 * Logical and physical space of acknowledgements before and after maintenance.
 * node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/sqlitePreview/__tests__/maintenanceVolume.bench.ts 1000
 */
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSyncMaintenance } from '../sync/maintenance.ts';
import { DAY_MS } from '../sync/remote/contract.ts';
import { Device, USER_A } from './lot05d1Fixture.ts';
import { MemorySyncServer } from './memorySyncServer.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';
import { game } from './syncVolumeGames.ts';

const n = Number(process.argv[2]);
const dir = await mkdtemp(join(tmpdir(), 'maint-'));
const server = new MemorySyncServer();
const a = await new Device(join(dir, 'a.db'), USER_A, 'a', server.transport(USER_A)).open();
const f = await a.store.createFolder('F');
for (let i = 0; i < n; i += 500) await a.store.addGames(Array.from({ length: Math.min(500, n - i) }, (_, j) => game(i + j, f.id)));
await a.sync({ initialPublication: 'grant', maintenance: false });

async function measure() {
  const pragma = async (p: string) => Number(Object.values((await a.db.getFirst<Record<string, number>>(`PRAGMA ${p}`))!)[0]);
  const out = join(dir, 'c.db');
  await a.db.exec(`VACUUM INTO '${out}'`);
  const compact = (await stat(out)).size;
  await rm(out);
  const acks = (await a.db.getFirst<{ n: number; b: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(length(CAST(payload AS BLOB))), 0) AS b FROM sync_outbox WHERE status = 'acked'"))!;
  return { file: (await stat(a.path)).size, free: (await pragma('freelist_count')) * (await pragma('page_size')), compact, acks: Number(acks.n), ackBytes: Number(acks.b) };
}

const before = await measure();
let t = performance.now();
let slices = 0;
let max = 0;
const archived = await runSyncMaintenance(a.db, a.owner, { between: async () => { const now = performance.now(); max = Math.max(max, now - t); t = now; slices++; } });
const afterArchive = await measure();
const expired = await runSyncMaintenance(a.db, a.owner, { now: Date.now() + 181 * DAY_MS });
const afterExpiry = await measure();
console.log(JSON.stringify({ games: n, before, afterArchive, afterExpiry, archivedBytes: archived.archivedBytes, expired: expired.expired, slices, maxSliceMs: Math.round(max) }));
await a.db.close();
await removeSqlitePreviewTempRoot(dir);
