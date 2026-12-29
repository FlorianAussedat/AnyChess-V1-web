import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLAIN_PGN } from '../lot05d1Fixture.ts';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { converged, settle, stagingWorld } from './world.ts';

describe('05D.2B differential synchronization', { skip: !groupEnabled('differential') }, () => {
  it('replicates one later folder without republishing the library', async () => {
    await scenario('differential', 'one-folder', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      const a2 = await w.install(session);
      await a1.import(PLAIN_PGN);
      await settle([a1, a2]);
      const idle = await a1.sync({});
      assert.equal(idle.pushed, 0);
      await a1.store.createFolder('Après');
      const pushed = await a1.sync({});
      assert.equal(pushed.pushed, 1);
      await a2.sync({});
      await converged([a1, a2]);
    }));
  });
});
