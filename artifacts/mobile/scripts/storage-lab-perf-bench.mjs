#!/usr/bin/env node
/**
 * Node Storage Lab perf benchmark (vc12).
 * Volumes: 100, 1000, 5000, 10000 — 3 runs each, with and without instrumentation.
 * Digests / fixtures identical across instrumented vs baseline.
 * Node timings are NOT Pixel-representative.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(mobileRoot, '../../docs/0.0.9');

const { createNodeStorageLabHarness } = await import('../lib/storageLab/harnessNode.ts');
const { syntheticLibrary } = await import('../lib/storageLab/syntheticLibrary.ts');
const { sha256Hex } = await import('../lib/gameLibrary/sqlite/fingerprints.ts');
const {
  PerfProbe,
  withPerfProbe,
  summarizePerf,
} = await import('../lib/storageLab/perfProbe.ts');
const { libraryRoute } = await import('../lib/gameLibrary/sqlite/migrationCoordinator.ts');

const VOLUMES = [100, 1000, 5000, 10000];
const RUNS = 3;

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function dispersion(xs) {
  const med = median(xs);
  const sorted = [...xs].sort((a, b) => a - b);
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    median: med,
    spread: sorted[sorted.length - 1] - sorted[0],
  };
}

async function runOnce(n, instrumented, fixtureText, expectedDigest) {
  const harness = await createNodeStorageLabHarness(n, { text: fixtureText });
  const probe = instrumented ? new PerfProbe() : null;
  const t0 = performance.now();
  try {
    await withPerfProbe(probe, async () => {
      await harness.run();
    });
    const route = await libraryRoute(harness.db, harness.owner);
    if (route.backend !== 'sqlite_v1') throw new Error('not_published');
  } finally {
    await harness.close();
  }
  const ms = performance.now() - t0;
  const snap = probe?.finish() ?? null;
  const independent = await sha256Hex(fixtureText);
  if (independent !== expectedDigest) {
    throw new Error(`fixture_digest_drift n=${n}`);
  }
  return { ms, snap, digest: independent };
}

const fixtures = new Map();
for (const n of VOLUMES) {
  const text = JSON.stringify(syntheticLibrary(n));
  const digest = await sha256Hex(text);
  fixtures.set(n, { text, digest });
}

const rows = [];
for (const instrumented of [false, true]) {
  for (const n of VOLUMES) {
    const fx = fixtures.get(n);
    const times = [];
    let lastSnap = null;
    for (let i = 0; i < RUNS; i++) {
      const r = await runOnce(n, instrumented, fx.text, fx.digest);
      times.push(r.ms);
      lastSnap = r.snap;
      console.error(
        `n=${n} instr=${instrumented} run=${i + 1}/${RUNS} ms=${r.ms.toFixed(1)} digest=${r.digest.slice(0, 12)}`,
      );
    }
    const d = dispersion(times);
    const sum = lastSnap ? summarizePerf(lastSnap) : null;
    rows.push({
      n,
      instrumented,
      runs: times,
      ...d,
      digest: fx.digest,
      perf: lastSnap
        ? {
            instrumentationMs: lastSnap.instrumentationMs,
            instrumentationCalls: lastSnap.instrumentationCalls,
            top: sum.top.slice(0, 8),
            sha256Calls: sum.sha256Calls,
            sqliteInsertCalls: sum.sqliteInsertCalls,
            sqliteSelectCalls: sum.sqliteSelectCalls,
            copyExclusiveMs: sum.copyExclusiveMs,
            verifyExclusiveMs: sum.verifyExclusiveMs,
          }
        : null,
    });
  }
}

const report = {
  kind: 'anychess.storage_lab.node_perf_bench.v1',
  generatedAt: new Date().toISOString(),
  note: 'Node timings are NOT representative of Pixel / Expo SQLite bridge.',
  volumes: VOLUMES,
  runsPerVolume: RUNS,
  rows,
};

const md = [];
md.push('# Storage Lab vc12 — Benchmark Node (instrumentation)');
md.push('');
md.push('**Avertissement** : ces durées Node **ne sont pas** représentatives du Pixel (pont Expo SQLite, PSS, GC Hermes).');
md.push('');
md.push(`Généré : ${report.generatedAt}`);
md.push('');
md.push('| n | instrumenté | médiane (ms) | min | max | dispersion | SHA calls | INSERT | SELECT | copy excl | verify excl | instr ms |');
md.push('| ---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of rows) {
  md.push(
    `| ${r.n} | ${r.instrumented} | ${r.median.toFixed(1)} | ${r.min.toFixed(1)} | ${r.max.toFixed(1)} | ${r.spread.toFixed(1)} | ${r.perf?.sha256Calls ?? '—'} | ${r.perf?.sqliteInsertCalls ?? '—'} | ${r.perf?.sqliteSelectCalls ?? '—'} | ${r.perf ? r.perf.copyExclusiveMs.toFixed(1) : '—'} | ${r.perf ? r.perf.verifyExclusiveMs.toFixed(1) : '—'} | ${r.perf ? r.perf.instrumentationMs.toFixed(2) : '—'} |`,
  );
}
md.push('');
md.push('## Digests fixtures (identiques ± instrumentation)');
md.push('');
for (const n of VOLUMES) {
  md.push(`- n=${n} · sha256=${fixtures.get(n).digest}`);
}
md.push('');
md.push('## Impact instrumentation (médiane instrumentée − baseline)');
md.push('');
for (const n of VOLUMES) {
  const base = rows.find((r) => r.n === n && !r.instrumented);
  const instr = rows.find((r) => r.n === n && r.instrumented);
  const delta = instr.median - base.median;
  const pct = base.median ? (100 * delta) / base.median : 0;
  md.push(`- n=${n} : Δ=${delta.toFixed(1)} ms (${pct.toFixed(2)} %)`);
}
md.push('');

mkdirSync(outDir, { recursive: true });
const mdPath = join(outDir, 'lot02c-storage-lab-vc12-node-bench.md');
const jsonPath = join(outDir, 'lot02c-storage-lab-vc12-node-bench.json');
writeFileSync(mdPath, md.join('\n'));
writeFileSync(jsonPath, JSON.stringify(report, null, 2));
console.log(md.join('\n'));
console.error(`wrote ${mdPath}`);
console.error(`wrote ${jsonPath}`);
console.error(`report sha256=${createHash('sha256').update(JSON.stringify(report)).digest('hex')}`);
