import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lab } from './lab02c.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { sourceKey } from '../migrationSource.ts';

async function bench(n: number) {
  const d = await lab(n);
  const marks: Record<string, number> = {};
  const mark = async (name: string, fn: () => Promise<void>) => {
    const t0 = performance.now();
    await fn();
    marks[name] = Math.round(performance.now() - t0);
  };
  try {
    await mark('migrate', async () => {
      await d.run();
    });
    const store = await GameLibraryStore.forWorkspaceRehearsal(d);
    await mark('firstPage', async () => {
      const page = await store.browse('child', null);
      assert.ok(page.games.length > 0);
    });
    await mark('search', async () => {
      await store.searchPage({ query: 'White' }, { limit: 25 });
    });
    await mark('openGame', async () => {
      assert.ok(await store.getGame('g0'));
    });
    const genBefore = (
      await d.db.getFirst<{ value: string }>(
        "SELECT value FROM game_library_meta WHERE key='active_generation' AND workspace_id=?",
        [d.owner],
      )
    )?.value;
    await mark('createFolder', async () => {
      await store.createFolder('Scale');
    });
    await mark('rename', async () => {
      await store.renameGame('g0', 'Scaled');
    });
    let scaleId = '';
    await mark('move', async () => {
      // Avoid full-snapshot folder lists on large corpora (page budget).
      const page = await store.browse(null, null);
      const target = page.folders.find((f) => f.name === 'Scale') ?? page.allFolders?.find((f) => f.name === 'Scale');
      assert.ok(target);
      scaleId = target.id;
      await store.moveGame('g1', target.id);
    });
    assert.ok(scaleId);
    const genAfter = (
      await d.db.getFirst<{ value: string }>(
        "SELECT value FROM game_library_meta WHERE key='active_generation' AND workspace_id=?",
        [d.owner],
      )
    )?.value;
    assert.equal(genAfter, genBefore);
    const mutations = await d.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM game_library_meta
       WHERE workspace_id=? AND generation=0 AND key GLOB 'mutation.*'`,
      [d.owner],
    );
    const size = d.metrics.peakFile;
    return {
      n,
      marks,
      sql: d.metrics.sql,
      peakFile: size,
      mutations: mutations?.n ?? 0,
      sourceIntact: (await d.kv.getItem(sourceKey)) != null,
    };
  } finally {
    await d.db.close();
  }
}

for (const n of [100, 1000, 5000]) {
  test(`pass5 scale bench n=${n}`, async () => {
    const result = await bench(n);
    assert.equal(result.sourceIntact, true);
    assert.ok(result.mutations >= 2);
    // Ordinary edits must not explode with n (no full generation copy).
    assert.ok(
      result.marks.createFolder! < 2000,
      `createFolder ${result.marks.createFolder}ms for n=${n}`,
    );
    assert.ok(result.marks.rename! < 2000, `rename ${result.marks.rename}ms for n=${n}`);
    assert.ok(result.marks.move! < 2000, `move ${result.marks.move}ms for n=${n}`);
    console.log(JSON.stringify(result));
  });
}
