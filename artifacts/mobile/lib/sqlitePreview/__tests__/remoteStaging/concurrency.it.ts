import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { settle, stagingWorld } from './world.ts';

describe('05D.2B remote concurrency', { skip: !groupEnabled('concurrency') }, () => {
  it('serializes two publications of distinct folders from A1 and A2', async () => {
    await scenario('concurrency', 'parallel-folders', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      const a2 = await w.install(session, { slot: 3 });
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      const left = await a1.store.createFolder(marker('Parallele-1'));
      const right = await a2.store.createFolder(marker('Parallele-2'));
      await Promise.all([a1.sync({}), a2.sync({})]);
      await settle([a1, a2], {}, 3);
      assert.ok(await a1.store.getFolder(right.id));
      assert.ok(await a2.store.getFolder(left.id));
    }));
  });
});
