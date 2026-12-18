/**
 * Rehearsal vc2 — boot order and Lab-regression coverage.
 * Exercises the real _layout sequence: detect → bootstrap → session → product UI gate.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  ANDROID_REHEARSAL_APPLICATION_ID,
  __setProductRehearsalRuntimeForTests,
  isProductRehearsalRuntime,
} from '../isolatedRuntime.ts';
import {
  bootstrapProductRehearsalWorkspace,
  buildRehearsalBlockedDiagnostic,
  getLastRehearsalBootReport,
} from '../productRehearsalBootstrap.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { lab } from './lab02c.ts';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { runStorageMigrations, StartupBlocked } from '../../../storage/runStorageMigrations.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { MemoryOpeningsSqlDatabase } from '../../../openingsSqlite/MemoryOpeningsSqlDatabase.ts';
import { ensureOpeningsSchema } from '../../../openingsSqlite/openingsCorpus.ts';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const { resolveAndroidVariant } = require('../../../app/androidVariants.cjs');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  delete process.env.EXPO_PUBLIC_APP_CLIENT;
  delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
  delete process.env.ANYCHESS_VARIANT;
});

/** lab() seeds marker+fixture; strip marker (+ optional keys) for vc1 crash windows. */
async function blockedVc1Harness(extra?: { keepGuest?: boolean; keepFixtureOnly?: boolean }) {
  const d = await lab(0, { text: null });
  d.kv.locked = false;
  await d.kv.removeItem(StorageKeys.schemaVersion.key);
  if (!extra?.keepGuest) await d.kv.removeItem(CLOUD_ACTIVE_USER_KEY);
  // lab() already wrote fixture.02c + guest control — synthetic evidence for recovery.
  return d;
}

test('vc2: layout boots rehearsal before product runStorageMigrations', () => {
  const layout = readFileSync(join(root, 'app/_layout.tsx'), 'utf8');
  assert.match(layout, /bootstrapProductRehearsalWorkspace/);
  assert.match(layout, /rehearsal-blocked-diagnostic-copy/);
  assert.match(layout, /RehearsalBootScreen/);
  // Call site: rehearsal branch returns before startLocalWorkspace(...)
  const effect = layout.slice(layout.indexOf('useEffect(() => {\n    if (STORAGE_LAB) return;'));
  const bootCall = effect.indexOf('await bootstrapProductRehearsalWorkspace()');
  const productCall = effect.indexOf('await startLocalWorkspace(');
  assert.ok(bootCall >= 0 && productCall > bootCall);
  assert.match(layout, /RootLayoutNav/);
});

test('vc2: detection uses APP_CLIENT inline (Lab vc2 lesson) without Constants', () => {
  __setProductRehearsalRuntimeForTests(null);
  process.env.EXPO_PUBLIC_APP_CLIENT = 'rehearsal';
  assert.equal(isProductRehearsalRuntime(), true);
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  assert.equal(isProductRehearsalRuntime(), false);
  process.env.EXPO_PUBLIC_APP_CLIENT = 'app';
  assert.equal(isProductRehearsalRuntime(), false);
});

test('vc2: versionCode keeps package and does not bump distributed codes', () => {
  const cfg = resolveAndroidVariant('rehearsal');
  assert.equal(cfg.expo.android.package, ANDROID_REHEARSAL_APPLICATION_ID);
  assert.equal(cfg.expo.android.versionCode, 11);
  assert.equal(cfg.expo.version, '0.0.9');
  assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 31);
  assert.equal(resolveAndroidVariant('storagelab').expo.android.versionCode, 13);
  assert.equal(resolveAndroidVariant('stable').expo.android.versionCode, 8);
});

test('vc2: virgin-like synthetic sandbox stamps via recovery then publishes 100 games', async () => {
  __setProductRehearsalRuntimeForTests(true);
  // Closest Node stand-in for Android virgin+empty openings: fixture seal present, no marker.
  const d = await blockedVc1Harness({ keepGuest: false });
  const first = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(first.stage, 'ready');
  assert.ok(
    first.classification === 'blocked_vc1_synthetic' || first.classification === 'virgin',
  );
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  assert.equal(hasInjectedGameLibraryStore(), true);
  const snap = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(snap.games.length, 100);
  const route1 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route1.backend, 'sqlite_v1');
  const gen1 = route1.generation;

  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const second = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(second.stage, 'ready');
  assert.equal(second.classification, 'stamped');
  const route2 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route2.generation, gen1);
  await d.db.close();
});

test('vc2: premature known key without marker recovers as blocked_vc1_synthetic', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await blockedVc1Harness({ keepGuest: true });
  await d.kv.setItem('anychess.rehearsal.fixtureSize.v1', '100');
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), null);
  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.classification, 'blocked_vc1_synthetic');
  assert.equal(report.recoveredFromVc1, true);
  assert.equal(report.stage, 'ready');
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  await d.db.close();
});

test('vc2: unknown keys without marker stay blocked (no blind stamp)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await blockedVc1Harness();
  await d.kv.setItem('some.foreign.user.data', '{"secret":true}');
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: d.kv,
        openDb: async () => d.db,
        reopen: () => d.reopen(),
      }),
    (error: unknown) => error instanceof StartupBlocked && error.reason === 'marker_missing',
  );
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), null);
  assert.equal(getLastRehearsalBootReport()?.classification, 'unknown');
  const diag = await buildRehearsalBlockedDiagnostic({ kv: d.kv, reason: 'marker_missing' });
  assert.match(diag, /product-rehearsal.blocked-diagnostic/);
  assert.match(diag, /some\.foreign\.user\.data/);
  assert.doesNotMatch(diag, /secret/);
  await d.db.close();
});

test('vc2: two consecutive boots preserve edits after publish', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await blockedVc1Harness({ keepGuest: true });
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const store = getActiveGameLibraryStore();
  const before = await store.getSnapshot();
  const target = before.games[0];
  assert.ok(target);
  await store.renameGame(target.id, 'Edited Rehearsal Title');
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const after = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(after.games.find((g) => g.id === target.id)?.displayName, 'Edited Rehearsal Title');
  await d.db.close();
});

test('vc2: published sqlite accepted by product migrations without legacy reactivation', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await blockedVc1Harness({ keepGuest: true });
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const result = await runStorageMigrations(d.kv, async () => d.db);
  assert.equal(result.to, 2);
  assert.equal(result.restoring, false);
  await d.db.close();
});

test('vc2: Preview and Stable marker_missing protections stay strict', async () => {
  __setProductRehearsalRuntimeForTests(false);
  for (const client of ['preview', 'app']) {
    process.env.EXPO_PUBLIC_APP_CLIENT = client;
    const kv = new MemoryKeyValueStorage();
    await kv.setItem('anychess.orphan', '1');
    const db = new MemoryOpeningsSqlDatabase();
    await ensureOpeningsSchema(db);
    await assert.rejects(() => runStorageMigrations(kv, async () => db), {
      reason: 'marker_missing',
    });
    await db.close();
  }
});

test('vc2: bootstrap refused when not rehearsal runtime', async () => {
  __setProductRehearsalRuntimeForTests(false);
  const d = await lab(0, { text: null });
  d.kv.locked = false;
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: d.kv,
        openDb: async () => d.db,
        reopen: () => d.reopen(),
      }),
    (error: unknown) => error instanceof StartupBlocked && error.reason === 'interrupted',
  );
  await d.db.close();
});
