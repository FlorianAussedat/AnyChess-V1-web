import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  PerfProbe,
  mergePerfSnapshots,
  summarizePerf,
  withPerfProbe,
  getActivePerfProbe,
} from '../perfProbe.ts';
import {
  buildSyntheticSummaryText,
  buildProofsExportPayload,
} from '../exportFiles.ts';
import { buildConsolidatedReport } from '../report.ts';
import { LIBRARY_SIZES, VC12_PIXEL_RECIPE_SIZES } from '../constants.ts';
import { VOLUME_BUDGETS } from '../budgets.ts';
import type { ForcedCloseProof } from '../forcedClose.ts';

const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../app/androidVariants.cjs');

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('Storage Lab vc12 perfProbe + export prep', () => {
  it('attributes exclusive time without double-counting nested spans', async () => {
    const probe = new PerfProbe();
    await withPerfProbe(probe, async () => {
      assert.equal(getActivePerfProbe(), probe);
      await probe.span('copy', async () => {
        await probe.span('sqlite_insert', async () => {
          await new Promise((r) => setTimeout(r, 5));
        });
        await probe.span('sha256', async () => {
          await new Promise((r) => setTimeout(r, 5));
        });
      });
    });
    const snap = probe.finish();
    const copy = snap.buckets.find((b) => b.category === 'copy')!;
    const ins = snap.buckets.find((b) => b.category === 'sqlite_insert')!;
    const sha = snap.buckets.find((b) => b.category === 'sha256')!;
    assert.ok(copy.inclusiveMs >= copy.exclusiveMs);
    assert.ok(copy.exclusiveMs + ins.inclusiveMs + sha.inclusiveMs <= copy.inclusiveMs + 2);
    assert.equal(ins.calls, 1);
    assert.equal(sha.calls, 1);
    assert.ok(snap.instrumentationCalls >= 6);
    assert.ok(snap.instrumentationMs >= 0);
    const sum = summarizePerf(snap);
    assert.equal(sum.sqliteInsertCalls, 1);
    assert.equal(sum.sha256Calls, 1);
  });

  it('merges snapshots across volumes', () => {
    const a = new PerfProbe();
    a.enter('copy');
    a.leave('copy');
    const s1 = a.finish();
    const b = new PerfProbe();
    b.enter('verify_projections');
    b.leave('verify_projections');
    const s2 = b.finish();
    const m = mergePerfSnapshots(s1, s2);
    assert.equal(m.buckets.length, 2);
    assert.ok(m.instrumentationCalls >= s1.instrumentationCalls);
  });

  it('builds synthetic TXT and proofs export without inviting force-stop when disarmed', () => {
    const consolidated = buildConsolidatedReport({
      gitSha: 'deadbeef',
      versionCode: 12,
      environment: null,
      matrix: null,
      forcedClose: null,
    });
    const txt = buildSyntheticSummaryText({
      versionCode: 12,
      gitSha: 'deadbeef',
      consolidated,
    });
    assert.match(txt, /vc12/);
    assert.match(txt, /Node ≠ Pixel|timings Node/);
    const sampleProof: ForcedCloseProof = {
      interruptIndex: 1,
      cursor: 100,
      operationId: 'op1',
      postCommitVerified: true,
      capturedAt: new Date().toISOString(),
      games: 100,
      stage: 'after_commit',
      counters: null,
      digests: { source: null, target: null },
    };
    const proofs = buildProofsExportPayload({
      proofs: [sampleProof],
      forcedClose: null,
      holdProof: sampleProof,
      armed: false,
    }) as {
      activeHoldProof: unknown;
      historicalHoldProof: unknown;
    };
    assert.equal(proofs.activeHoldProof, null);
    assert.ok(proofs.historicalHoldProof);
  });

  it('exposes 5000 volume + vc12 recipe sizes and versionCode 13', () => {
    assert.ok((LIBRARY_SIZES as readonly number[]).includes(5000));
    assert.deepEqual([...VC12_PIXEL_RECIPE_SIZES], [1000, 5000]);
    assert.ok(VOLUME_BUDGETS[5000]);
    assert.equal(resolveAndroidVariant('storagelab').expo.android.versionCode, 13);
    assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 30);
    assert.equal(resolveAndroidVariant('stable').expo.android.versionCode, 8);
  });

  it('UI never invites force-stop when armed=false', () => {
    const screen = readFileSync(
      join(mobileRoot, 'components/storageLab/StorageLabScreen.tsx'),
      'utf8',
    );
    assert.match(screen, /forced\?\.armed === true/);
    assert.match(screen, /Ne pas forcer l’arrêt|Do not force-stop/);
    assert.match(screen, /exportLabFiles/);
    assert.match(screen, /VC12_PIXEL_RECIPE_SIZES/);
    assert.match(screen, /storage-lab-perf/);
    assert.doesNotMatch(screen, /Share\.share\(\s*\{\s*message/);
  });

  it('wires perfProbe into shared migration path without changing batchSize', () => {
    const rows = readFileSync(
      join(mobileRoot, 'lib/gameLibrary/sqlite/migrationRows.ts'),
      'utf8',
    );
    const fp = readFileSync(
      join(mobileRoot, 'lib/gameLibrary/sqlite/fingerprints.ts'),
      'utf8',
    );
    const coord = readFileSync(
      join(mobileRoot, 'lib/gameLibrary/sqlite/migrationCoordinator.ts'),
      'utf8',
    );
    assert.match(rows, /getActivePerfProbe/);
    assert.match(rows, /export const batchSize = 100/);
    assert.match(fp, /probe\.span\('sha256'/);
    assert.match(coord, /close_reopen/);
    assert.match(coord, /getActivePerfProbe/);
  });

  it('declares expo-sharing dependency for Android file share', () => {
    const pkg = JSON.parse(readFileSync(join(mobileRoot, 'package.json'), 'utf8'));
    assert.ok(pkg.dependencies['expo-sharing']);
  });
});
