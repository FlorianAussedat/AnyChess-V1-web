import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { settle, stagingWorld } from './world.ts';

describe('05D.2B remote concurrency', { skip: !groupEnabled('concurrency') }, () => {
  it('serializes two publications of distinct folders from A1 and A2', async () => {
    await scenario('concurrency', 'parallel-folders', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      const a2 = await w.install(session);
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      await a1.store.createFolder('Parallèle 1');
      await a2.store.createFolder('Parallèle 2');
      await Promise.all([a1.sync({}), a2.sync({})]);
      await settle([a1, a2], {}, 3);
      assert.ok(await a1.store.getFolder((await a2.store.listFolders()).find((f) => f.name === 'Parallèle 2')!.id));
      assert.ok(await a2.store.getFolder((await a1.store.listFolders()).find((f) => f.name === 'Parallèle 1')!.id));
    }));
  });
});
