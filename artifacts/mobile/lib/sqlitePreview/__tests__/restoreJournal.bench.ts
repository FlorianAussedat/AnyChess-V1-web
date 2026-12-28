/**
 * Memory and time of the restore reconciliation journal with large conflicts.
 * Each phase runs in its own process.
 * node ... restoreJournal.bench.ts <conflicts> [heapMiB...]
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal } from '../sync/restore.ts';
import { seedConflicts, treeSize } from './restoreJournalFixture.ts';
import { OWNER, paths } from './syncRestoreFixture.ts';

const self = fileURLToPath(import.meta.url);
const loader = fileURLToPath(new URL('../../../scripts/register-tsx-loader.mjs', import.meta.url));
const mib = (n: number) => +(n / 2 ** 20).toFixed(1);

async function measure<T>(work: (runtime: ReturnType<typeof createNodeGenerationBackupRuntime>) => Promise<T>) {
  const runtime = createNodeGenerationBackupRuntime();
  let tx = 0;
  const open = runtime.openDatabase!;
  runtime.openDatabase = async (path) => {
    const db = await open(path);
    const original = db.withTransaction.bind(db);
    let depth = 0;
    db.withTransaction = async <R>(fn: (t: OpeningsSqlDatabase) => Promise<R>) => {
      if (depth) return original(fn);
      depth++;
      const t0 = performance.now();
      try { return await original(fn); } finally { depth--; tx = Math.max(tx, performance.now() - t0); }
    };
    return db;
  };
  const idle = process.memoryUsage().rss;
  let heap = 0, external = 0, rss = 0;
  const sample = () => { const u = process.memoryUsage(); heap = Math.max(heap, u.heapUsed); external = Math.max(external, u.external); rss = Math.max(rss, u.rss); };
  const timer = setInterval(sample, 5);
  const t0 = performance.now();
  const result = await work(runtime);
  const ms = Math.round(performance.now() - t0);
  clearInterval(timer);
  sample();
  return { result, stats: { ms, rssStartMiB: mib(idle), rssPeakMiB: mib(Math.max(rss, process.resourceUsage().maxRSS * 1024)), heapPeakMiB: mib(heap), externalPeakMiB: mib(external), txMaxMs: Math.round(tx) } };
}

async function phase(name: string, dir: string) {
  const { activeDb, root } = paths(dir);
  if (name === 'capture') {
    const runtime = createNodeGenerationBackupRuntime();
    const target = await runtime.sha256(await runtime.fs.readBytes(join(dir, 'backup.db')));
    const m = await measure((rt) => beginSyncReconcile(rt, { root, activeDb, owner: OWNER, kind: 'local', targetSha256: target }));
    const journal = readdirSync(root).filter((f) => f.startsWith('sync-reconcile')).reduce((n, f) => n + treeSize(join(root, f)), 0);
    return { ...m.stats, journal, temporary: treeSize(root) + treeSize(`${activeDb}.sync-required`) };
  }
  const m = await measure((rt) => resumeSyncReconcileJournal(rt, root, activeDb, OWNER));
  assert.equal(m.result, 'reconciled');
  return m.stats;
}

function child(args: string[], heap?: number) {
  const r = spawnSync(process.execPath, ['--no-warnings', ...(heap ? [`--max-old-space-size=${heap}`] : []), '--experimental-strip-types', '--import', loader, self, ...args], { encoding: 'utf8', maxBuffer: 1 << 24 });
  return r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').pop()!) : { failed: true, status: r.status, signal: r.signal, error: (r.stderr.match(/FATAL ERROR[^\n]*|Error[^\n]*/) ?? [''])[0] };
}

const [, , first, ...rest] = process.argv;
if (first === '--phase') {
  console.log(JSON.stringify(await phase(rest[0]!, rest[1]!)));
} else if (first === '--seed') {
  await seedConflicts(rest[0]!, Number(rest[1]));
  console.log('{}');
} else if (first) {
  const n = Number(first);
  const heaps = rest.length ? rest.map(Number) : [0, 256, 128];
  const dir = await mkdtemp(join(tmpdir(), 'rjournal-'));
  try {
    assert.deepEqual(child(['--seed', dir, String(n)]), {});
    const { activeDb, root } = paths(dir);
    const active = statSync(activeDb).size;
    const capture128 = child(['--phase', 'capture', dir], 128);
    await rm(root, { recursive: true, force: true });
    await rm(`${activeDb}.sync-required`, { force: true });
    const capture = child(['--phase', 'capture', dir]);
    const resume: Record<string, unknown> = {};
    if (!capture.failed) {
      const saved = join(dir, 'saved');
      spawnSync('cp', ['-a', root, saved]);
      copyFileSync(`${activeDb}.sync-required`, join(dir, 'obligation'));
      for (const heap of heaps) {
        await rm(root, { recursive: true, force: true });
        spawnSync('cp', ['-a', saved, root]);
        copyFileSync(join(dir, 'obligation'), `${activeDb}.sync-required`);
        copyFileSync(join(dir, 'backup.db'), activeDb);
        const out = child(['--phase', 'resume', dir], heap || undefined);
        if (!out.failed) {
          const db = NodeOpeningsSqlDatabase.open(activeDb);
          out.versions = Number((await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_conflicts'))!.n);
          await db.close();
          assert.equal(out.versions, 2 * n);
        }
        resume[heap ? `heap${heap}` : 'default'] = out;
      }
    }
    console.log(JSON.stringify({ conflicts: n, active, capture, captureHeap128: capture128, resume }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
