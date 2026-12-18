/**
 * Rehearsal vc3 — Pixel vc2 marker_missing reproduction and recovery.
 *
 * The Pixel diagnostic (2026-12-14) had five product preference keys + an empty
 * rehearsal-openings.db, no marker, no owner, no publication. vc2 classified
 * that state as unknown because REHEARSAL_KNOWN_KEYS omitted preferences.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import {
  ANDROID_REHEARSAL_APPLICATION_ID,
  __setProductRehearsalRuntimeForTests,
} from '../isolatedRuntime.ts';
import {
  bootstrapProductRehearsalWorkspace,
  buildRehearsalBlockedDiagnostic,
  getLastRehearsalBootReport,
} from '../productRehearsalBootstrap.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import {
  pixelVc2PreferenceFixtures,
  REHEARSAL_PRODUCT_PREFERENCE_KEYS,
} from '../rehearsalPreferenceKeys.ts';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { runStorageMigrations, StartupBlocked } from '../../../storage/runStorageMigrations.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../../../cloud/syncableKeys.ts';
import { DEVICE_PREFERENCES_KEY } from '../../../cloud/syncableKeys.ts';
import { PERSONAL_RESTORE_JOURNAL_KEY } from '../../../personalBackup/restoreJournal.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { ensureOpeningsSchema } from '../../../openingsSqlite/openingsCorpus.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { PreferencesStore } from '../../../preferences/PreferencesStore.ts';
import { MemoryOpeningsSqlDatabase } from '../../../openingsSqlite/MemoryOpeningsSqlDatabase.ts';

const require = createRequire(import.meta.url);
const { resolveAndroidVariant } = require('../../../app/androidVariants.cjs');

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  delete process.env.EXPO_PUBLIC_APP_CLIENT;
  delete process.env.EXPO_PUBLIC_ANYCHESS_VARIANT;
  delete process.env.ANYCHESS_VARIANT;
});

/** Exact Pixel vc2 residue: 5 prefs, no marker, openings file without owner/publish/seal. */
async function pixelVc2Residue(opts?: { prefs?: Partial<Record<string, string>> }) {
  const path = mkdtempSync(tmpdir() + '/rehearsal-vc3-') + '/rehearsal-openings.db';
  const metrics = { sql: 0 };
  async function open() {
    const handle = new DatabaseSync(path);
    return ExpoOpeningsSqlDatabase.connect({
      async execAsync(q) {
        metrics.sql++;
        handle.exec(q);
      },
      async getFirstAsync<T>(q: string, p = []) {
        metrics.sql++;
        return (handle.prepare(q).get(...p) ?? null) as T;
      },
      async getAllAsync<T>(q: string, p = []) {
        metrics.sql++;
        return handle.prepare(q).all(...p) as T[];
      },
      async runAsync(q, p = []) {
        metrics.sql++;
        handle.prepare(q).run(...(Array.isArray(p) ? p : Object.values(p)));
      },
      async closeAsync() {
        handle.close();
      },
    });
  }
  let db = await open();
  await ensureOpeningsSchema(db);
  await createSqliteGameLibraryRepository(db);
  // No fixture.02c seal, no workspace.control, no published generation.

  const kv = new MemoryKeyValueStorage();
  const fixtures = { ...pixelVc2PreferenceFixtures(), ...opts?.prefs };
  for (const [key, value] of Object.entries(fixtures)) {
    await kv.setItem(key, value);
  }
  assert.equal(await kv.getItem(StorageKeys.schemaVersion.key), null);
  assert.equal(await kv.getItem(CLOUD_ACTIVE_USER_KEY), null);

  return {
    path,
    kv,
    get db() {
      return db;
    },
    async reopen() {
      if (db.usable) await db.close();
      db = await open();
      return db;
    },
  };
}

test('vc3: Pixel vc2 diagnostic state recovers without wipe (exact 5 keys)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  const keysBefore = [...(await d.kv.getAllKeys!())].sort();
  assert.deepEqual(keysBefore, [...REHEARSAL_PRODUCT_PREFERENCE_KEYS].sort());

  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.stage, 'ready');
  assert.ok(
    report.classification === 'blocked_vc2_preferences' ||
      report.classification === 'blocked_vc1_synthetic',
  );
  assert.equal(report.recoveredFromVc2Preferences, true);
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  assert.equal(await d.kv.getItem(CLOUD_ACTIVE_USER_KEY), 'guest');
  // Preferences preserved.
  for (const key of REHEARSAL_PRODUCT_PREFERENCE_KEYS) {
    assert.ok(await d.kv.getItem(key));
  }
  assert.equal(hasInjectedGameLibraryStore(), true);
  const snap = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(snap.games.length, 100);
  const route = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route.backend, 'sqlite_v1');
  await d.db.close();
});

test('vc3: each preference key alone is recoverable', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const all = pixelVc2PreferenceFixtures();
  for (const key of REHEARSAL_PRODUCT_PREFERENCE_KEYS) {
    const d = await pixelVc2Residue();
    for (const other of REHEARSAL_PRODUCT_PREFERENCE_KEYS) {
      await d.kv.removeItem(other);
    }
    await d.kv.setItem(key, all[key]);
    const report = await bootstrapProductRehearsalWorkspace({
      kv: d.kv,
      openDb: async () => d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(report.stage, 'ready', key);
    assert.equal(await d.kv.getItem(key), all[key], key);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('vc3: corrupted preference stays blocked with diagnostic reasons', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue({
    prefs: { [StorageKeys.userPreferences.key]: '{"not":"a-prefs-doc",' },
  });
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
  const diag = JSON.parse(
    await buildRehearsalBlockedDiagnostic({ kv: d.kv, reason: 'marker_missing' }),
  );
  assert.ok(Array.isArray(diag.rejectedKeys));
  assert.ok(diag.rejectedKeys.some((row: { key: string }) => row.key === StorageKeys.userPreferences.key));
  assert.ok(diag.preferenceAssessments?.length >= 1);
  assert.doesNotMatch(JSON.stringify(diag), /accessToken|eyJ|1\.\s*e4/);
  await d.db.close();
});

test('vc3: unknown business key stays blocked', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  await d.kv.setItem('anychess.mystery.payload.v1', '{"games":1}');
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: d.kv,
        openDb: async () => d.db,
        reopen: () => d.reopen(),
      }),
    (error: unknown) => error instanceof StartupBlocked && error.reason === 'marker_missing',
  );
  const last = getLastRehearsalBootReport();
  assert.equal(last?.classification, 'unknown');
  assert.ok(last?.rejectedKeys?.some((r) => r.key === 'anychess.mystery.payload.v1'));
  await d.db.close();
});

test('vc3: interrupted restore journal blocks recovery', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  await d.kv.setItem(PERSONAL_RESTORE_JOURNAL_KEY, '{"phase":"copy"}');
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: d.kv,
        openDb: async () => d.db,
        reopen: () => d.reopen(),
      }),
    (error: unknown) => error instanceof StartupBlocked && error.reason === 'marker_missing',
  );
  await d.db.close();
});

test('vc3: real cloud session blocks preference-only recovery', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  await d.kv.setItem(
    CLOUD_SESSION_KEY,
    JSON.stringify({ user: { id: 'u-real', email: 'user@example.com' }, accessToken: 'x' }),
  );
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
  await d.db.close();
});

test('vc3: second boot after Pixel recovery does not remigrate', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const route1 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  const store = getActiveGameLibraryStore();
  const before = await store.getSnapshot();
  await store.renameGame(before.games[0]!.id, 'Kept After Vc3');
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const second = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(second.classification, 'stamped');
  assert.equal(second.stage, 'ready');
  const route2 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route2.generation, route1.generation);
  const after = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(after.games.find((g) => g.id === before.games[0]!.id)?.displayName, 'Kept After Vc3');
  await d.db.close();
});

test('vc3: PreferencesStore does not invent keys before rehearsal marker', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const kv = new MemoryKeyValueStorage();
  const store = new PreferencesStore(kv, { deviceLanguage: () => 'fr' });
  await store.ensureLoaded();
  assert.equal(await kv.getItem(StorageKeys.userPreferences.key), null);
  assert.equal(await kv.getItem(StorageKeys.voiceEnabled.key), null);
  assert.equal(await kv.getItem(DEVICE_PREFERENCES_KEY), null);
  // After marker, persistence is allowed.
  await kv.setItem(StorageKeys.schemaVersion.key, '2');
  await store.update({ voiceEnabled: false });
  assert.equal(await kv.getItem(StorageKeys.voiceEnabled.key), '0');
  assert.ok(await kv.getItem(StorageKeys.userPreferences.key));
});

test('vc3: versionCode keeps package; Stable/Preview/Lab untouched', () => {
  const cfg = resolveAndroidVariant('rehearsal');
  assert.equal(cfg.expo.android.package, ANDROID_REHEARSAL_APPLICATION_ID);
  assert.equal(cfg.expo.android.versionCode, 11);
  assert.equal(cfg.expo.version, '0.0.9');
  assert.equal(resolveAndroidVariant('preview').expo.android.versionCode, 31);
  assert.equal(resolveAndroidVariant('storagelab').expo.android.versionCode, 13);
  assert.equal(resolveAndroidVariant('stable').expo.android.versionCode, 8);
});

test('vc3: Preview and Stable still refuse marker_missing with preference residue', async () => {
  __setProductRehearsalRuntimeForTests(false);
  for (const client of ['preview', 'app']) {
    process.env.EXPO_PUBLIC_APP_CLIENT = client;
    const kv = new MemoryKeyValueStorage();
    const fixtures = pixelVc2PreferenceFixtures();
    for (const [key, value] of Object.entries(fixtures)) {
      await kv.setItem(key, value);
    }
    const db = new MemoryOpeningsSqlDatabase();
    await ensureOpeningsSchema(db);
    await assert.rejects(() => runStorageMigrations(kv, async () => db), {
      reason: 'marker_missing',
    });
    await db.close();
  }
});

test('vc3: truly virgin rehearsal stamps and publishes 100 games', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  for (const key of REHEARSAL_PRODUCT_PREFERENCE_KEYS) {
    await d.kv.removeItem(key);
  }
  assert.equal([...(await d.kv.getAllKeys!())].length, 0);
  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.stage, 'ready');
  assert.ok(report.classification === 'virgin' || report.classification === 'blocked_vc1_synthetic');
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  const snap = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(snap.games.length, 100);
  await d.db.close();
});

test('vc3: unexpected game rows without seal stay blocked', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  await d.db.run(
    `INSERT INTO games (
      workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
      annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result,
      white, black, game_date, imported_at, updated_at, revision
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'guest',
      1,
      'unexpected',
      null,
      'Stray',
      'm',
      'c',
      'a',
      '{}',
      'start',
      '[]',
      0,
      null,
      null,
      null,
      null,
      1,
      1,
      1,
    ],
  );
  await assert.rejects(
    () =>
      bootstrapProductRehearsalWorkspace({
        kv: d.kv,
        openDb: async () => d.db,
        reopen: () => d.reopen(),
      }),
    (error: unknown) => error instanceof StartupBlocked && error.reason === 'marker_missing',
  );
  assert.equal(getLastRehearsalBootReport()?.classification, 'unknown');
  await d.db.close();
});

test('vc3: interruption before marker leaves storage recoverable', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await pixelVc2Residue();
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), null);
  // Simulate crash after preference writes, before stamp — still recoverable.
  const first = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(first.stage, 'ready');
  // Simulate interruption after stamp by clearing session only.
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const again = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(again.stage, 'ready');
  assert.equal(again.classification, 'stamped');
  await d.db.close();
});
