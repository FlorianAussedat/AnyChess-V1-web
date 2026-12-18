/**
 * Preview migration stays OFF by default; with explicit test activation it
 * migrates a real Preview-shaped library (no fixture.02c, no Rehearsal runtime).
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { maybeMigratePreviewLibrary } from '../maybeMigratePreviewLibrary.ts';
import {
  PREVIEW_LIBRARY_SQLITE_MIGRATE,
  __resetPreviewLibrarySqliteRuntimeForTests,
  __setPreviewLibrarySqliteMigrateForTests,
  isPreviewLibrarySqliteMigrateEnabled,
} from '../previewLibrarySqliteActivation.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { clearPreviewPublishedSession } from '../previewPublishedSession.ts';
import { fixtureSealPresent } from '../publishedAdmission.ts';
import { lab } from './lab02c.ts';
import { enterPreviewTestRuntime, restorePreviewTestRuntime } from './previewTestEnv.ts';
import { isProductRehearsalRuntime } from '../isolatedRuntime.ts';

afterEach(() => {
  __setPreviewLibrarySqliteMigrateForTests(null);
  __resetPreviewLibrarySqliteRuntimeForTests();
  clearPreviewPublishedSession();
  setActiveGameLibraryStore(null);
  restorePreviewTestRuntime();
});

const PGN = `[Event "PreviewMig"]
[White "W"]
[Black "B"]
[Result "1-0"]

1. e4 e5 1-0
`;

test('Preview migrate flag is compile-time OFF', () => {
  assert.equal(PREVIEW_LIBRARY_SQLITE_MIGRATE, false);
});

test('maybeMigratePreviewLibrary is a no-op when the flag is off', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(null);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  const d = await lab(0, { text: null, fixture: false });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN, 'preview.pgn');
    d.kv.locked = true;
    const outcome = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.deepEqual(outcome, { status: 'skipped', reason: 'flag_off' });
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'async_v1');
    assert.equal(await d.db.withTransaction((tx) => fixtureSealPresent(tx)), false);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('maybeMigratePreviewLibrary migrates a real Preview install when the flag is explicitly enabled', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(true);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), true);
  const d = await lab(0, { text: null, fixture: false });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN, 'preview-on.pgn');
    const before = await store.getSnapshot();
    d.kv.locked = true;
    const outcome = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.equal(outcome.status, 'migrated');
    if (outcome.status !== 'migrated') throw new Error('expected migrated');
    assert.equal(outcome.backend, 'sqlite_v1');
    assert.equal(await d.db.withTransaction((tx) => fixtureSealPresent(tx)), false);
    const published = await GameLibraryStore.forPublishedPreview({
      db: d.db,
      owner: d.owner,
      kv: d.kv,
      reopen: () => d.reopen(),
    });
    assert.equal((await published.libraryCounts()).games, before.games.length);
    assert.ok(await d.kv.getItem('anychess.gameLibrary.v1'));
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Preview client is not Rehearsal even if ANYCHESS_VARIANT leaked from CI', () => {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  process.env.ANYCHESS_VARIANT = 'rehearsal';
  process.env.EXPO_PUBLIC_ANYCHESS_VARIANT = 'rehearsal';
  assert.equal(isProductRehearsalRuntime(), false);
});

test('Preview migrate refuses a sealed synthetic DB and refuses Stable client', async () => {
  enterPreviewTestRuntime();
  __setPreviewLibrarySqliteMigrateForTests(true);
  const sealed = await lab(0, { text: null, fixture: true });
  try {
    sealed.kv.locked = false;
    await new GameLibraryStore(sealed.kv).importPgnText(PGN, 'sealed.pgn');
    sealed.kv.locked = true;
    await assert.rejects(
      () =>
        maybeMigratePreviewLibrary({
          db: sealed.db,
          kv: sealed.kv,
          owner: sealed.owner,
          reopen: () => sealed.reopen(),
        }),
      /synthetic_only/,
    );
  } finally {
    if (sealed.db.usable) await sealed.db.close();
  }

  process.env.EXPO_PUBLIC_APP_CLIENT = 'app';
  process.env.ANYCHESS_VARIANT = 'preview';
  __setPreviewLibrarySqliteMigrateForTests(true);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
});
