/**
 * Real migration proofs: product-shaped libraries built via GameLibraryStore
 * (not lab synth `library(n)`), then copied with migrateExistingLibrary.
 * Preview/Dev/Stable gates stay closed.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { writeSharedDocument } from '../../../storage/sharedDocuments.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { migrateExistingLibrary, probeExistingLibrary } from '../migrateExistingLibrary.ts';
import { sourceKey } from '../migrationSource.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { probeLibrarySyncReadiness } from '../publishedLibrarySync.ts';
import { lab } from './lab02c.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
});

const PGN_A = `[Event "RealMig-A"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[Date "2024.06.01"]
[Site "https://lichess.org/realmig01"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
`;

const PGN_B = `[Event "RealMig-B"]
[White "Alice"]
[Black "Carol"]
[Result "0-1"]
[Date "2024.06.02"]
[Site "https://www.chess.com/game/live/99"]

1. d4 d5 2. c4 e6 0-1
`;

test('real migration: GameLibraryStore KV library publishes and keeps the source', async () => {
  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN_A, 'lichess-a.pgn');
    await store.importPgnText(PGN_B, 'chesscom-b.pgn');
    const before = await store.getSnapshot();
    assert.equal(before.games.length, 2);
    d.kv.locked = true;

    const probe = await probeExistingLibrary({ kv: d.kv });
    assert.equal(probe.gameCount, 2);
    assert.ok(probe.sourceUtf8Bytes > 0);

    const route = await migrateExistingLibrary({
      owner: d.owner,
      kv: d.kv,
      db: d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(route.backend, 'sqlite_v1');

    const sourceAfter = await d.kv.getItem(sourceKey);
    assert.ok(sourceAfter);
    assert.equal(JSON.parse(sourceAfter!).games.length, 2);

    const published = await GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
    assert.equal((await published.libraryCounts()).games, 2);
    for (const game of before.games) {
      const row = await published.getGame(game.id);
      assert.ok(row);
      assert.equal(row.fingerprint, game.fingerprint);
    }

    const sync = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(sync.ready, false);
    assert.equal(sync.reason, 'library_sync_not_ready');
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('real migration: shared-document encoding migrates without wiping KV', async () => {
  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN_A, 'shared-a.pgn');
    const snap = await store.getSnapshot();
    const text = JSON.stringify(snap);
    await d.kv.removeItem(sourceKey);
    await writeSharedDocument(d.kv, sourceKey, text);
    d.kv.locked = true;

    await migrateExistingLibrary({
      owner: d.owner,
      kv: d.kv,
      db: d.db,
      reopen: () => d.reopen(),
    });
    assert.ok(await d.kv.getItem(sourceKey));
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'sqlite_v1');
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('real migration: Preview-like runtime without fixture still refuses synthetic_only', async () => {
  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN_A, 'blocked.pgn');
    d.kv.locked = true;
    await d.db.run("DELETE FROM meta WHERE key='fixture.02c'");
    await assert.rejects(
      () =>
        migrateExistingLibrary({
          owner: d.owner,
          kv: d.kv,
          db: d.db,
          reopen: () => d.reopen(),
        }),
      /synthetic_only/,
    );
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('rollback posture: async_v1 stays when migration never publishes', async () => {
  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(d.kv);
    await store.importPgnText(PGN_A, 'stay-kv.pgn');
    d.kv.locked = true;
    const route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'async_v1');
    const legacy = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    assert.ok(await legacy.getItem(sourceKey));
    const sync = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(sync.ready, true);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});
