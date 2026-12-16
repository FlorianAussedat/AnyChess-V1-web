import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lab, library } from './lab02c.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { runStorageMigrations, StartupBlocked } from '../../../storage/runStorageMigrations.ts';
import { sourceKey } from '../migrationSource.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { PERSONAL_RESTORE_JOURNAL_KEY } from '../../../personalBackup/restoreJournal.ts';

type Lab = Awaited<ReturnType<typeof lab>>;
const open = (d: Lab) => GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
const legacy = (d: Lab) => new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
const originals = async (d: Lab) =>
  Promise.all((await d.kv.getAllKeys()).map(async (k) => [k, await d.kv.getItem(k)]));

for (const owner of ['guest', 'A'])
  test(
    'store: saturated compressed library, offline reads and durable rename ' + owner,
    async () => {
      const d = await lab(103, { owner, shared: true });
      try {
        const before = await originals(d);
        await assert.rejects(open(d), /consumer_suspended/);
        await d.run();
        d.kv.unreadable = true;
        const store = await open(d);
        const expected = library(103);
        const game = await store.getGame('g0');
        assert.equal(game?.source.rawPgn, expected.games[0].source.rawPgn);
        assert.deepEqual(game?.moves, JSON.parse(JSON.stringify(expected.games[0].moves)));
        assert.deepEqual(game?.analysis, expected.games[0].analysis);
        assert.equal((await store.listGames('child')).length, 103);
        assert.equal((await store.getFolder('child'))?.parentId, 'root');
        assert.equal((await store.listFolders('root'))[0].id, 'child');
        const view = await store.readFolderView('child');
        assert.equal(view.games.length, 103);
        assert.equal(view.allFolders.length, 2);
        const snapshot = await store.getSnapshot();
        assert.deepEqual(snapshot.syncDeletedIds?.sort(), expected.syncDeletedIds.sort());
        const page = await store.searchPage({ query: 'White' }, { limit: 3 });
        assert.equal(page.items.length, 3);
        const next = await store.searchPage(
          { query: 'White' },
          { limit: 3, cursor: page.nextCursor },
        );
        assert.equal(new Set([...page.items, ...next.items].map((g) => g.id)).size, 6);
        await assert.rejects(store.importPgnText('1. e4 *'), /consumer_suspended/);
        await assert.rejects(store.deleteGame('g0'), /consumer_suspended/);
        await store.renameGame('g0', 'Renamed');
        await d.db.close();
        await d.run();
        const reopened = await open(d);
        const changed = await reopened.getGame('g0');
        assert.deepEqual(changed, {
          ...game,
          displayName: 'Renamed',
          updatedAt: changed?.updatedAt,
          revision: 2,
        });
        await assert.rejects(legacy(d).getItem(sourceKey), /consumer_suspended/);
        d.kv.unreadable = false;
        assert.equal(d.kv.writes, 0);
        assert.deepEqual(await originals(d), before);
      } finally {
        await d.db.close();
      }
    },
  );

test('store: fail closed on a pending restore, changed owner, ABA and late UI result', async () => {
  const d = await lab(2, { owner: 'A' });
  try {
    await d.run();
    const store = await open(d);
    const present = store.capturePresentation();
    const old = await store.getGame('g0');
    assert.ok(old);
    await d.kv.inject(CLOUD_ACTIVE_USER_KEY, 'B');
    await assert.rejects(store.renameGame('g0', 'wrong'), /owner_changed/);
    await d.kv.inject(CLOUD_ACTIVE_USER_KEY, 'A');
    for (const name of ['B', 'A']) await recordWorkspace(d.db, await readControl(d.db), name, null);
    await assert.rejects(
      present(() => assert.fail()),
      /stale_library/,
    );
    await assert.rejects(store.renameGame('g0', 'late'), /stale_library/);
    const fresh = await open(d);
    assert.deepEqual(await fresh.getGame('g0'), old);
    fresh.discardCachedSnapshot();
    await assert.rejects(fresh.getGame('g0'), /stale_library/);
    await d.kv.inject(PERSONAL_RESTORE_JOURNAL_KEY, '{}');
    await assert.rejects(open(d), /restore_pending/);
  } finally {
    await d.db.close();
  }
});

for (const interrupted of [false, true])
  test(
    'legacy consumers and startup suspend without lab marker, interrupted=' + interrupted,
    async () => {
      const d = await lab(105);
      try {
        const before = await originals(d);
        if (interrupted)
          await assert.rejects(
            d.run(async (stage) => {
              if (stage === 'after_commit') throw Error('stop');
            }),
          );
        else await d.run();
        await d.db.run("DELETE FROM meta WHERE key='fixture.02c'");
        const kv = legacy(d);
        await assert.rejects(open(d), /synthetic_only/);
        await assert.rejects(kv.getItem(sourceKey), /consumer_suspended/);
        await assert.rejects(kv.setItem(sourceKey, 'bad', 'cloud'), /consumer_suspended/);
        await assert.rejects(
          kv.updateItem(sourceKey, () => assert.fail()),
          /consumer_suspended/,
        );
        await assert.rejects(kv.compactItem(sourceKey), /consumer_suspended/);
        await assert.rejects(
          kv.multiRemove([CLOUD_ACTIVE_USER_KEY, sourceKey]),
          /consumer_suspended/,
        );
        await assert.rejects(
          runStorageMigrations(d.kv, async () => d.db),
          (e) => e instanceof StartupBlocked && e.reason === 'interrupted',
        );
        assert.deepEqual(await originals(d), before);
        assert.equal(d.kv.writes, 0);
      } finally {
        await d.db.close();
      }
    },
  );

test('store: oversized compatibility view requires pages and PGN corruption rolls back rename', async () => {
  const d = await lab(1001);
  try {
    await d.run();
    const store = await open(d);
    await assert.rejects(store.getSnapshot(), /library_page_required/);
    assert.equal((await store.searchPage({}, { limit: 10 })).items.length, 10);
    await d.db.run("UPDATE game_sources SET raw_pgn='bad' WHERE game_id='g0'");
    await assert.rejects(store.getGame('g0'), /source_digest_mismatch/);
    await assert.rejects(store.renameGame('g0', 'rollback'), /source_digest_mismatch/);
    assert.equal((await d.db.getFirst("SELECT revision FROM games WHERE id='g0'"))?.revision, 1);
  } finally {
    await d.db.close();
  }
});

test('legacy: discard while reading cannot recreate an unfiled folder or display a stale view', async () => {
  let writes = 0;
  const store = new GameLibraryStore({
    async getItem() {
      return null;
    },
    async setItem() {
      writes++;
    },
    async removeItem() {
      assert.fail();
    },
  });
  const present = store.capturePresentation();
  const pending = store.readFolderView(null);
  store.discardCachedSnapshot();
  await assert.rejects(pending, /stale_library/);
  await assert.rejects(
    present(() => assert.fail()),
    /stale_library/,
  );
  assert.equal(writes, 0);
});

test('reject changed workspace generation, damaged proof and incomplete SQL schema without KV fallback', async () => {
  const d = await lab(3);
  try {
    await d.run();
    const store = await open(d);
    await d.kv.inject(
      'anychess.cloud.workspaceGeneration.v1',
      JSON.stringify({ ownerId: d.owner, generation: 2 }),
    );
    await assert.rejects(store.getGame('g0'), /stale_library/);
    await d.db.run("UPDATE game_library_meta SET value='bad' WHERE key='publication_proof'");
    await assert.rejects(open(d), /backend_invalid/);
    await d.db.run("DELETE FROM meta WHERE key='library.schema'");
    await assert.rejects(legacy(d).getItem(sourceKey), /library_schema_invalid/);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});
