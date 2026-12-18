import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANDROID_PRODUCT_REHEARSAL,
  __setProductRehearsalRuntimeForTests,
} from '../isolatedRuntime.ts';
import {
  ANDROID_REHEARSAL_APPLICATION_ID,
  assertNoPublicActivationSurface,
  inspectAndroidRehearsalPrep,
} from '../androidRehearsalPrep.ts';
import {
  __resetPhysicalRehearsalForTests,
  armPhysicalBreakpoint,
  buildAnonymizedRehearsalReport,
  clearPhysicalBreakpoint,
  listPhysicalFrontiers,
  maybeForceCloseAt,
} from '../physicalRehearsal.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { gameLibraryStore } from '../../GameLibraryStore.ts';
import { runStorageExclusive, __resetStorageCoordinationForTests } from '../../../storage/storageCoordination.ts';
import { gateStorageWrite } from '../../../storage/storageGates.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../productRehearsalSession.ts';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const { resolveAndroidVariant, REHEARSAL_PACKAGE } = require('../../../app/androidVariants.cjs');

test('pass6: rehearsal Expo variant is isolated beside Lab/Preview', () => {
  const cfg = resolveAndroidVariant('rehearsal');
  assert.equal(cfg.expo.android.package, REHEARSAL_PACKAGE);
  assert.equal(cfg.expo.android.package, ANDROID_REHEARSAL_APPLICATION_ID);
  assert.equal(cfg.expo.scheme, 'anychessstoragerehearsal');
  assert.equal(cfg.expo.android.versionCode, 11);
  assert.equal(cfg.expo.extra.productRehearsal, true);
  assert.equal(cfg.expo.extra.supabaseDisabled, true);
  assert.equal(cfg.expo.extra.cloudSyncDisabled, true);
  assert.equal(cfg.expo.extra.openingsDbName, 'rehearsal-openings.db');
  assert.equal(cfg.expo.extra.storageLab, undefined);
  const plugins = cfg.expo.plugins.map((p: string | [string, unknown]) => (Array.isArray(p) ? p[0] : p));
  assert.equal(plugins.includes('./plugins/withStorageLabEntry.js'), false);
  assert.equal(plugins.includes('./plugins/withReleaseSigning.js'), false);
  const eas = JSON.parse(readFileSync(join(root, 'eas.json'), 'utf8'));
  assert.equal(eas.build.rehearsal.env.ANYCHESS_VARIANT, 'rehearsal');
  assert.equal(eas.build.rehearsal.android.withoutCredentials, true);
  for (const [profile, cfg] of Object.entries(eas.build as Record<string, { env?: Record<string, string> }>)) {
    for (const [key, value] of Object.entries(cfg.env ?? {})) {
      assert.notEqual(value, '', `${profile}.env.${key} must not be empty — EAS CLI rejects empty strings`);
    }
  }
  // Distributed versionCodes unchanged
  assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 31);
  assert.equal(resolveAndroidVariant('storagelab').expo.android.versionCode, 13);
  assert.equal(resolveAndroidVariant('stable').expo.android.versionCode, 8);
});

test('pass6: prep report, physical harness, active store injection and gates', async () => {
  assert.equal(ANDROID_PRODUCT_REHEARSAL, false);
  assert.doesNotThrow(() => assertNoPublicActivationSurface('product'));
  const report = inspectAndroidRehearsalPrep({ expoVariantWired: true });
  assert.equal(report.expoVariantWired, true);
  assert.equal(report.screensInjected, true);
  assert.equal(report.scorePrefsGated, true);
  assert.equal(report.physicalHarnessReady, true);
  assert.equal(report.apkBuilt, false);
  assert.ok(report.blockers.some((b) => /APK/i.test(b)));

  __resetPhysicalRehearsalForTests();
  assert.ok(listPhysicalFrontiers().includes('before_score_commit'));
  __setProductRehearsalRuntimeForTests(false);
  assert.throws(() => armPhysicalBreakpoint('after_publish'), /rehearsal_only/);
  await maybeForceCloseAt('after_publish');
  __setProductRehearsalRuntimeForTests(true);
  armPhysicalBreakpoint('after_publish');
  await assert.rejects(() => maybeForceCloseAt('after_publish'), /physical_force_close/);
  __setProductRehearsalRuntimeForTests(false);
  await maybeForceCloseAt('after_publish');
  clearPhysicalBreakpoint();
  __setProductRehearsalRuntimeForTests(null);
  const anon = buildAnonymizedRehearsalReport();
  assert.equal(anon.kind, 'anychess.product-rehearsal.report.v1');
  assert.equal(anon.hits.length, 1);

  assert.equal(hasInjectedGameLibraryStore(), false);
  assert.equal(getActiveGameLibraryStore(), gameLibraryStore);

  __resetStorageCoordinationForTests();
  await runStorageExclusive('workspace-restore', 'guest', async () => {
    assert.throws(() => gateStorageWrite('test'), /storage_busy/);
  });

  const d = await lab(2);
  try {
    await d.run();
    const bundle = await createPublishedStorageBundle(d, 'rehearsal');
    assert.equal(hasInjectedGameLibraryStore(), true);
    assert.equal(getActiveGameLibraryStore(), bundle.library);
    const page = await getActiveGameLibraryStore().browse('child', null);
    assert.ok(page.games.length > 0);
    bundle.invalidate();
    assert.equal(hasInjectedGameLibraryStore(), false);
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }

  // Boot session: only attaches when product rehearsal runtime is active.
  clearProductRehearsalSession();
  __setProductRehearsalRuntimeForTests(false);
  const skipped = await ensureProductRehearsalSession();
  assert.equal(skipped.attached, false);
  assert.equal(skipped.skippedReason, 'not_product_rehearsal_runtime');

  __setProductRehearsalRuntimeForTests(true);
  const seeded = await lab(0, { text: null });
  seeded.kv.locked = false; // allow seeding the synthetic historical source
  try {
    const report = await ensureProductRehearsalSession({
      kv: seeded.kv,
      openDb: async () => seeded.db,
      reopen: () => seeded.reopen(),
      gameCount: 4,
    });
    assert.equal(report.attached, true);
    assert.equal(report.migrated, true);
    assert.ok(report.generation);
    assert.equal(report.gameCountHint, 4);
    assert.equal(hasInjectedGameLibraryStore(), true);
    const page = await getActiveGameLibraryStore().browse('child', null);
    assert.equal(page.games.length, 4);

    // Second attach on an already-published library must not re-bootstrap schema.
    clearProductRehearsalSession();
    const again = await ensureProductRehearsalSession({
      kv: seeded.kv,
      openDb: async () => seeded.db,
      reopen: () => seeded.reopen(),
    });
    assert.equal(again.attached, true);
    assert.equal(again.migrated, false);
    assert.equal(again.generation, report.generation);
  } finally {
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    __setProductRehearsalRuntimeForTests(null);
    await seeded.db.close();
  }
});
