import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { createRequire } from 'node:module';
import { isStorageLabRuntime, assertStorageLabBuildIdentity } from '../environment.ts';
import { syntheticLibrary } from '../syntheticLibrary.ts';
import { reportToText, buildReport } from '../report.ts';
import { createLabMetrics } from '../metrics.ts';
import { emptyResults } from '../scenarios.ts';
import { FORCED_CLOSE_GUIDE, distinguishFailureKinds } from '../interruptGuide.ts';
import { STORAGE_LAB_PACKAGE } from '../constants.ts';

const require = createRequire(import.meta.url);
const { resolveAndroidVariant, STORAGE_LAB_PACKAGE: PKG } = require('../../app/androidVariants.cjs');

describe('AnyChess Storage Lab isolation', () => {
  it('registers a distinct Android package and does not touch preview/app versionCodes', () => {
    const lab = resolveAndroidVariant('storagelab');
    const preview = resolveAndroidVariant('preview');
    const stable = resolveAndroidVariant('stable');
    const dev = resolveAndroidVariant('development');
    assert.equal(lab.expo.android.package, 'com.anychess.storagelab');
    assert.equal(PKG, STORAGE_LAB_PACKAGE);
    assert.equal(lab.expo.name, 'AnyChess Storage Lab');
    assert.equal(lab.expo.android.versionCode, 13);
    assert.equal(preview.expo.android.versionCode, 30);
    assert.equal(stable.expo.android.versionCode, 8);
    assert.equal(dev.expo.android.versionCode, 1);
    assert.equal(lab.expo.extra.storageLab, true);
    assert.equal(lab.expo.extra.supabaseDisabled, true);
    assert.equal(lab.expo.extra.cloudSyncDisabled, true);
    assert.equal(lab.expo.updates?.enabled, false);
    assert.ok(lab.expo.plugins.some((p: unknown) => String(p).includes('withStorageLabSigning')));
    assert.ok(lab.expo.plugins.some((p: unknown) => String(p).includes('withStorageLabGitSha')));
    assert.ok(!lab.expo.plugins.some((p: unknown) => String(p).includes('withReleaseSigning')));
    assert.ok(!lab.expo.plugins.some((p: unknown) => String(p).includes('withPreviewSigning')));
  });

  it('refuses the lab runtime unless EXPO_PUBLIC_APP_CLIENT=storagelab', () => {
    const prev = process.env.EXPO_PUBLIC_APP_CLIENT;
    delete process.env.EXPO_PUBLIC_APP_CLIENT;
    assert.equal(isStorageLabRuntime(), false);
    process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
    assert.equal(isStorageLabRuntime(), false);
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
    assert.equal(isStorageLabRuntime(), true);
    assert.doesNotThrow(() => assertStorageLabBuildIdentity());
    if (prev === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prev;
  });

  it('builds synthetic libraries for the documented sizes', () => {
    for (const n of [0, 100, 1000]) {
      assert.equal(syntheticLibrary(n).games.length, n);
    }
  });

  it('exports text reports with metric availability warnings', () => {
    const text = reportToText(
      buildReport({ scenarios: emptyResults(), metrics: createLabMetrics() }),
    );
    assert.match(text, /AnyChess Storage Lab/);
    assert.match(text, /PSS Android: unavailable/);
    assert.match(text, /recette mémoire validée: false/);
  });

  it('documents simulated vs physical interrupt kinds', () => {
    const kinds = distinguishFailureKinds();
    assert.ok(kinds.simulated.length >= 3);
    assert.ok(kinds.physical.length >= 1);
    assert.equal(FORCED_CLOSE_GUIDE.length, 5);
  });
});

describe('Storage Lab Node harness (android_storage_lab seal)', () => {
  let prevClient: string | undefined;
  before(() => {
    prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;
    process.env.EXPO_PUBLIC_APP_CLIENT = 'storagelab';
  });
  after(() => {
    if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
    else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
  });

  it('runs the automated matrix without weakening node-only migrateSynthetic defaults', async () => {
    const { runAutomatedScenarios } = await import('../harnessNode.ts');
    const { results } = await runAutomatedScenarios({ sizes: [0, 20] });
    const of = (id: string) => results.filter((r) => r.id === id);
    assert.equal(of('generate_library')[0]?.status, 'passed');
    assert.ok(of('migrate_happy').every((r) => r.status === 'passed'));
    assert.equal(of('migrate_happy').length, 2);
    assert.ok(of('integrity_after_reopen').every((r) => r.status === 'passed'));
    assert.equal(of('corrupt_source')[0]?.status, 'passed');
    assert.equal(of('incomplete_source')[0]?.status, 'passed');
    assert.equal(of('disk_full_preflight')[0]?.status, 'passed');
    assert.equal(of('owner_switch_aba')[0]?.status, 'passed');
    assert.equal(of('consumer_suspended_under_lock')[0]?.status, 'passed');
    assert.equal(of('synthetic_backup_roundtrip')[0]?.status, 'passed');
    assert.equal(of('resume_after_forced_close')[0]?.status, 'needs_manual');
    assert.equal(of('automated_matrix')[0]?.status, 'passed');
  });

  it('keeps the classic node labKind closed without MemoryKV+Node', async () => {
    const { migrateSynthetic } = await import(
      '../../gameLibrary/sqlite/migrationCoordinator.ts'
    );
    const { createNodeStorageLabHarness } = await import('../harnessNode.ts');
    const h = await createNodeStorageLabHarness(1);
    await assert.rejects(
      migrateSynthetic({
        owner: h.owner,
        kv: h.kv,
        db: h.db,
        labKind: 'node',
        reopen: async () => h.db,
      }),
      /synthetic_only/,
    );
    // StorageLabKeyValue is not MemoryKeyValueStorage — node kind must refuse.
    await h.close();
  });
});
