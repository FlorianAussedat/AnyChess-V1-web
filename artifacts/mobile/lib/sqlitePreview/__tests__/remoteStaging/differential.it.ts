import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAIN_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { settle, stagingWorld } from './world.ts';

describe('05D.2B differential synchronization', { skip: !groupEnabled('differential') }, () => {
  it('replicates one later folder without republishing the library', async () => {
    await scenario('differential', 'one-folder', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      const a2 = await w.install(session, { slot: 2 });
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      const game = await a1.import(PLAIN_PGN.replace('Rapide', marker('diff')));
      await settle([a1, a2], { initialPublication: 'grant' });
      const before = await a2.entities();
      const idle = await a1.sync({});
      assert.equal(idle.pushed, 0);
      assert.equal((await a1.pending()).length, 0);
      const folder = await a1.store.createFolder(marker('Apres'));
      const pushed = await a1.sync({});
      assert.equal(pushed.pushed, 1);
      await a2.sync({});
      assert.ok(await a2.store.getFolder(folder.id));
      assert.ok(await a2.store.getGame(game.id));
      const afterIdle = await a1.sync({});
      assert.equal(afterIdle.pushed, 0);
      assert.equal((await a1.pending()).length, 0);
      assert.equal((await a2.pending()).length, 0);
      for (const [key, payload] of Object.entries(before)) {
        if (key.startsWith('game/') || key.startsWith('folder/')) assert.equal((await a2.entities())[key] ?? payload, (await a1.entities())[key]);
      }
    }));
  });
});
