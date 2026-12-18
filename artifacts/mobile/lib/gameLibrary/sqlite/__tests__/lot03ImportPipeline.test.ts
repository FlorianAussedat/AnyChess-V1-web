/**
 * Lot 03: product import pipeline (PGN / Chess.com / Lichess shape) persists
 * into published SQLite via importPgnText → addGames. No Preview activation.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { lab } from './lab02c.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { persistPgnImportVerified } from '../../importPipeline.ts';
import { openPgnInAnalyzer } from '../../openPgnInAnalyzer.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../unfiledFolder.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

const SAMPLE = `[Event "Lot03"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[Date "2024.01.15"]
[Site "https://lichess.org/abcdefgh"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
`;

const SAMPLE2 = `[Event "Lot03-B"]
[White "Alice"]
[Black "Carol"]
[Result "0-1"]
[Date "2024.02.01"]
[Site "https://www.chess.com/game/live/1"]

1. d4 d5 2. c4 e6 0-1
`;

async function published(n = 8) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const port = {
    owner: 'guest' as const,
    kv: d.kv,
    get db() {
      return d.db;
    },
    reopen: () => d.reopen(),
  };
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  const store = await GameLibraryStore.forWorkspaceRehearsal(port);
  setActiveGameLibraryStore(store);
  return { d, port, bundle, store };
}

async function closePublished(ctx: Awaited<ReturnType<typeof published>>) {
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  clearProductRehearsalSession();
  if (ctx.d.db.usable) await ctx.d.db.close();
}

test('Lot 03: persistPgnImportVerified saves one PGN into published SQLite', async () => {
  const ctx = await published(4);
  try {
    const before = await ctx.store.libraryCounts();
    const outcome = await persistPgnImportVerified({
      store: ctx.store,
      pgnText: SAMPLE,
      fileName: 'lichess-sample.pgn',
      source: 'lichess',
      receivedCount: 1,
    });
    assert.equal(outcome.verifiedIds.length, 1);
    assert.equal(outcome.report.saved, 1);
    assert.equal(outcome.report.rereadOk, true);
    assert.match(outcome.report.storageBackend ?? '', /sqlite_v1/);
    const id = outcome.verifiedIds[0]!;
    const game = await ctx.store.getGame(id);
    assert.ok(game);
    assert.equal(game.folderId, UNFILED_GAME_FOLDER_ID);
    assert.equal((await ctx.store.libraryCounts()).games, before.games + 1);
  } finally {
    await closePublished(ctx);
  }
});

test('Lot 03: Chess.com-shaped multi-PGN batch journals through addGames', async () => {
  const ctx = await published(4);
  try {
    const games = Array.from({ length: 9 }, (_, i) =>
      SAMPLE.replace('Lot03', `G${i}`).replace('Bob', `Opp${i}`).replace('abcdefgh', `id${i}`),
    );
    const before = await ctx.store.libraryCounts();
    const outcome = await persistPgnImportVerified({
      store: ctx.store,
      pgnText: games.join('\n\n'),
      fileName: 'chesscom-batch.pgn',
      source: 'chesscom',
      receivedCount: 9,
    });
    assert.equal(outcome.verifiedIds.length, 9);
    assert.equal(outcome.report.source, 'chesscom');
    assert.equal(outcome.report.rereadOk, true);
    for (const id of outcome.verifiedIds) {
      assert.ok(await ctx.store.getGame(id));
    }
    assert.equal((await ctx.store.libraryCounts()).games, before.games + 9);
  } finally {
    await closePublished(ctx);
  }
});

test('Lot 03: duplicate PGN is skipped and existing fingerprint stays openable', async () => {
  const ctx = await published(4);
  try {
    const first = await persistPgnImportVerified({
      store: ctx.store,
      pgnText: SAMPLE,
      fileName: 'a.pgn',
      source: 'pgn-paste',
    });
    const second = await persistPgnImportVerified({
      store: ctx.store,
      pgnText: SAMPLE,
      fileName: 'a-again.pgn',
      source: 'pgn-paste',
    });
    assert.equal(second.verifiedIds.length, 0);
    assert.equal(second.result.skippedDuplicates, 1);
    assert.ok(second.existingByFingerprint.has(first.result.imported[0]!.fingerprint));
  } finally {
    await closePublished(ctx);
  }
});

test('Lot 03: importPgnText still refuses published store without workspace port', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(2);
  try {
    await d.run();
    const store = await GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
    await assert.rejects(() => store.importPgnText(SAMPLE, 'x.pgn'), /consumer_suspended/);
  } finally {
    if (d.db.usable) await d.db.close();
    __setProductRehearsalRuntimeForTests(null);
  }
});

test('Lot 03: openPgnInAnalyzer imports via published SQLite and returns href', async () => {
  const ctx = await published(4);
  try {
    const opened = await openPgnInAnalyzer({
      store: ctx.store,
      pgnText: SAMPLE2,
      fileName: 'analyzer.pgn',
      source: 'pgn-file',
    });
    assert.ok(opened);
    assert.equal(opened.href.pathname, '/parties/analyzer');
    assert.ok(await ctx.store.getGame(opened.gameId));
  } finally {
    await closePublished(ctx);
  }
});
