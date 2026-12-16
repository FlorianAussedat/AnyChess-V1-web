import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lab, library } from './lab02c.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { readControl, recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { sourceKey } from '../migrationSource.ts';
import { CloudSyncEngine } from '../../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../../cloud/MemoryCloud.ts';
import { createPersonalBackup } from '../../../personalBackup/createBackup.ts';
import { restorePersonalBackup } from '../../../personalBackup/restoreBackup.ts';

type Lab = Awaited<ReturnType<typeof lab>>;
const legacy = (d: Lab) => new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
const snapshot = async (d: Lab) =>
  Promise.all((await d.kv.getAllKeys()).map(async (k) => [k, await d.kv.getItem(k)]));

test('published guest: page through every PGN beyond snapshot cap, picker search and ABA', async () => {
  const fixture = library(1001);
  for (let i = 0; i < 53; i++) fixture.folders.push({ ...fixture.folders[1], id: 'folder' + i });
  const d = await lab(0, { owner: 'guest', shared: true, text: JSON.stringify(fixture) });
  try {
    await d.run();
    d.kv.unreadable = true;
    const store = await GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await store.browse('child', cursor);
      assert.ok(page.games.length <= 25);
      for (const game of page.games) {
        ids.push(game.id);
        const expected = fixture.games[Number(game.id.slice(1))];
        assert.equal(game.source.rawPgn, expected.source.rawPgn);
        assert.deepEqual(game.analysis, expected.analysis);
      }
      cursor = page.nextCursor;
    } while (cursor && ids.length <= 1001);
    assert.deepEqual(ids, fixture.games.map((g) => g.id).reverse());
    const folders: string[] = [];
    do {
      const page = await store.browse(null, cursor);
      assert.ok(page.folders.length <= 25);
      folders.push(...page.folders.map((f) => f.id));
      cursor = page.nextCursor;
    } while (cursor && folders.length <= 54);
    assert.deepEqual(
      folders.sort(),
      fixture.folders
        .filter((f) => !f.parentId)
        .map((f) => f.id)
        .sort(),
    );
    const pick = await store.browse(undefined, null, 'sYnTh 0');
    assert.deepEqual(
      pick.games.map((g) => g.id),
      ['g1', 'g0'],
    );
    assert.equal((await store.browse(undefined, null, '%')).games.length, 0);
    const first = await store.browse('child', null);
    for (const owner of ['A', 'guest'])
      await recordWorkspace(d.db, await readControl(d.db), owner, null);
    await assert.rejects(store.browse('child', first.nextCursor), /stale_library|owner_changed/);
    assert.equal(d.kv.writes, 0);
  } finally {
    await d.db.close();
  }
});

test('legacy write already inside the fallback finishes before reservation, stale proof rejected', async () => {
  const d = await lab(3);
  const storage = legacy(d);
  const edited = JSON.stringify(library(4));
  const original = d.kv.updateItem.bind(d.kv);
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>((resolve) => (entered = resolve));
  const paused = new Promise<void>((resolve) => (release = resolve));
  d.kv.locked = false;
  d.kv.updateItem = async (k, fn) => {
    entered();
    await paused;
    await original(k, fn);
  };
  try {
    let write: Promise<void> | undefined;
    const migration = d.run(async (stage) => {
      if (stage === 'before_prepare') {
        write = storage.setItem(sourceKey, edited);
        await started;
      }
    });
    await started;
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await write;
    await assert.rejects(migration, /modified_during_copy/);
    assert.equal(await storage.getItem(sourceKey), edited);
    assert.equal(await d.db.getFirst('SELECT 1 FROM migration_operations'), null);
    await d.run();
    const store = await GameLibraryStore.forPublishedFixture(d.db, d.owner, d.kv);
    assert.equal((await store.browse('child', null)).games.length, 4);
  } finally {
    release();
    await d.db.close();
  }
});

test('multi-document admission releases on failure and prevents reservation', async () => {
  const d = await lab(3);
  try {
    await assert.rejects(
      legacy(d).withLibraryDocuments(async () => {
        await assert.rejects(d.run(), /consumer_suspended/);
        assert.equal(await d.db.getFirst('SELECT 1 FROM migration_operations'), null);
        throw Error('cancelled');
      }),
      /cancelled/,
    );
    assert.equal((await d.run()).backend, 'sqlite_v1');
  } finally {
    await d.db.close();
  }
});

for (const interrupted of [true, false])
  test(
    'backup, restore and account replacement refused before side effects, interrupted=' +
      interrupted,
    async () => {
      const d = await lab(102, { owner: 'A', shared: true });
      try {
        const before = await snapshot(d);
        if (interrupted)
          await assert.rejects(
            d.run(async (stage) => {
              if (stage === 'after_commit') throw Error('stop');
            }),
          );
        else await d.run();
        const storage = legacy(d);
        const control = await readControl(d.db);
        const engine = new CloudSyncEngine(
          storage,
          new MemoryCloudAuth(),
          new MemoryCloudRemote(),
          async () => d.db,
        );
        try {
          // Published library refuses legacy admission; without a rehearsal RecoveryPort
          // create/restore surface library_published_backup_requires_workspace_port
          // (wrapped from consumer_suspended).
          await assert.rejects(
            createPersonalBackup({ storage }),
            /consumer_suspended|library_published_backup_requires_workspace_port/,
          );
          await assert.rejects(
            restorePersonalBackup({ storage, raw: '{}' }),
            /consumer_suspended|library_published_backup_requires_workspace_port/,
          );
          await assert.rejects(engine.parkWorkspace('A'), /consumer_suspended/);
          await assert.rejects(engine.restoreWorkspace('B'), /consumer_suspended/);
          assert.equal((await engine.signOut()).ok, false);
          assert.equal((await engine.signIn('other@example.invalid', 'synthetic')).ok, false);
          assert.equal((await engine.sync()).status, 'error');
          assert.deepEqual(await readControl(d.db), control);
          assert.deepEqual(await snapshot(d), before);
          assert.equal(d.kv.writes, 0);
        } finally {
          engine.dispose();
        }
      } finally {
        await d.db.close();
      }
    },
  );

test('document path before reservation: pages, picker and return to the first page', async () => {
  const d = await lab(51);
  try {
    d.kv.locked = false;
    const store = new GameLibraryStore(legacy(d));
    const first = await store.browse('child', null);
    const second = await store.browse('child', first.nextCursor);
    const last = await store.browse('child', second.nextCursor);
    assert.deepEqual([first.games.length, second.games.length, last.games.length], [25, 25, 1]);
    assert.equal(last.nextCursor, null);
    const ids = [...first.games, ...second.games, ...last.games].map((g) => g.id);
    assert.deepEqual(
      ids.sort(),
      library(51)
        .games.map((g) => g.id)
        .sort(),
    );
    assert.deepEqual((await store.browse('child', null)).games, first.games);
    const pick = await store.browse(undefined, null, 'synth 0');
    assert.deepEqual(
      pick.games.map((g) => g.id),
      ['g0', 'g1'],
    );
  } finally {
    await d.db.close();
  }
});
