/**
 * A flags-OFF Preview binary can later arm SQLite from a device-local record.
 * Compile-time constants stay false. No public env toggle. No Stable arming.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { isSyncableStorageKey } from '../../../cloud/syncableKeys.ts';
import { isExcludedBackupKey } from '../../../personalBackup/excluded.ts';
import { maybeMigratePreviewLibrary } from '../maybeMigratePreviewLibrary.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { fixtureSealPresent } from '../publishedAdmission.ts';
import {
  PREVIEW_LIBRARY_SQLITE_MIGRATE,
  PREVIEW_LIBRARY_SQLITE_SYNC,
  PREVIEW_SQLITE_ACTIVATION_KEY,
  __resetPreviewLibrarySqliteRuntimeForTests,
  __setPreviewLibrarySqliteMigrateForTests,
  isPreviewLibrarySqliteMigrateEnabled,
  isPreviewLibrarySqliteSyncEnabled,
  loadPreviewLibrarySqliteActivation,
  setPreviewLibrarySqliteActivation,
} from '../previewLibrarySqliteActivation.ts';
import { isPreviewPublishedLibraryRuntime } from '../publishedAdmission.ts';
import { lab } from './lab02c.ts';
import { enterPreviewTestRuntime, restorePreviewTestRuntime } from './previewTestEnv.ts';

afterEach(() => {
  __setPreviewLibrarySqliteMigrateForTests(null);
  __resetPreviewLibrarySqliteRuntimeForTests();
  restorePreviewTestRuntime();
});

const PGN = `[Event "PostInstall"]
[White "W"]
[Black "B"]
[Result "1-0"]

1. e4 e5 1-0
`;

test('compile-time SQLite flags stay OFF and the activation key is device-local', () => {
  assert.equal(PREVIEW_LIBRARY_SQLITE_MIGRATE, false);
  assert.equal(PREVIEW_LIBRARY_SQLITE_SYNC, false);
  assert.equal(isSyncableStorageKey(PREVIEW_SQLITE_ACTIVATION_KEY), false);
  assert.equal(isExcludedBackupKey(PREVIEW_SQLITE_ACTIVATION_KEY), true);
});

test('empty, corrupt, or public-env records leave Preview SQLite disarmed', async () => {
  enterPreviewTestRuntime();
  const kv = new MemoryKeyValueStorage();
  await loadPreviewLibrarySqliteActivation(kv);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  assert.equal(isPreviewLibrarySqliteSyncEnabled(), false);
  assert.equal(isPreviewPublishedLibraryRuntime(), false);

  await kv.setItem(PREVIEW_SQLITE_ACTIVATION_KEY, '{not-json');
  await loadPreviewLibrarySqliteActivation(kv);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);

  process.env.EXPO_PUBLIC_PREVIEW_LIBRARY_SQLITE_MIGRATE = 'true';
  await loadPreviewLibrarySqliteActivation(kv);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  delete process.env.EXPO_PUBLIC_PREVIEW_LIBRARY_SQLITE_MIGRATE;
});

test('runtime arming is refused while compile-time SQLite flags stay OFF', async () => {
  enterPreviewTestRuntime();
  const kv = new MemoryKeyValueStorage();
  await assert.rejects(
    () => setPreviewLibrarySqliteActivation(kv, { migrate: true, sync: false }),
    /preview_sqlite_activation_refused/,
  );
  await kv.setItem(
    PREVIEW_SQLITE_ACTIVATION_KEY,
    JSON.stringify({ migrate: true, sync: true, armedAt: '2026-01-01T00:00:00.000Z' }),
  );
  await loadPreviewLibrarySqliteActivation(kv);
  assert.equal(PREVIEW_LIBRARY_SQLITE_MIGRATE, false);
  assert.equal(PREVIEW_LIBRARY_SQLITE_SYNC, false);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  assert.equal(isPreviewLibrarySqliteSyncEnabled(), false);
  assert.equal(isPreviewPublishedLibraryRuntime(), false);
});

test('a reviewed test override can still exercise the SQLite migrate path without arming the device record', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(true);
  assert.equal(PREVIEW_LIBRARY_SQLITE_MIGRATE, false);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), true);

  const d = await lab(0, { text: null, fixture: false });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN, 'post-install.pgn');
    d.kv.locked = true;
    const outcome = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.equal(outcome.status, 'migrated');
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'sqlite_v1');
    assert.equal(await d.db.withTransaction((tx) => fixtureSealPresent(tx)), false);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Stable client cannot arm or honor a Preview SQLite activation record', async () => {
  enterPreviewTestRuntime();
  const kv = new MemoryKeyValueStorage();
  await kv.setItem(
    PREVIEW_SQLITE_ACTIVATION_KEY,
    JSON.stringify({ migrate: true, sync: true, armedAt: '2026-01-01T00:00:00.000Z' }),
  );

  process.env.EXPO_PUBLIC_APP_CLIENT = 'app';
  await assert.rejects(
    () => setPreviewLibrarySqliteActivation(kv, { migrate: true, sync: false }),
    /preview_sqlite_activation_refused/,
  );
  await loadPreviewLibrarySqliteActivation(kv);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  assert.equal(isPreviewLibrarySqliteSyncEnabled(), false);
  assert.equal(isPreviewPublishedLibraryRuntime(), false);
});
