/**
 * Preview migration stays OFF by default; with explicit test activation it
 * migrates a product-shaped library under android_preview_isolated.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { maybeMigratePreviewLibrary } from '../maybeMigratePreviewLibrary.ts';
import {
  PREVIEW_LIBRARY_SQLITE_MIGRATE,
  __setPreviewLibrarySqliteMigrateForTests,
  isPreviewLibrarySqliteMigrateEnabled,
} from '../previewLibrarySqliteActivation.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { lab } from './lab02c.ts';

const prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;

afterEach(() => {
  __setPreviewLibrarySqliteMigrateForTests(null);
  if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
  else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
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
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  __setPreviewLibrarySqliteMigrateForTests(null);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
  const d = await lab(0, { text: null });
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
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('maybeMigratePreviewLibrary migrates when Preview flag is explicitly enabled', async () => {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  __setPreviewLibrarySqliteMigrateForTests(true);
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), true);
  const d = await lab(0, { text: null });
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
    const published = await GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
    assert.equal((await published.libraryCounts()).games, before.games.length);
    // Source KV preserved (rollback posture).
    assert.ok(await d.kv.getItem('anychess.gameLibrary.v1'));
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Preview migrate refuses Stable client even with test override of migrate constant path', async () => {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'app';
  __setPreviewLibrarySqliteMigrateForTests(true);
  // Override alone is not enough — client must be preview.
  assert.equal(isPreviewLibrarySqliteMigrateEnabled(), false);
});
