import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { scenario } from './report.ts';
import { converged, stagingWorld } from './world.ts';

describe('05D.2B remote incidents', { skip: !groupEnabled('incidents') }, () => {
  it('replays an in-flight publication after a lost response', async () => {
    await scenario('incidents', 'lost-push-response', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      const a2 = await w.install(session);
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      await a1.store.createFolder('Après coupure');
      a1.proxy.inject('anychess_sync_v1_push', { kind: 'drop-after' });
      await assert.rejects(a1.sync({}));
      await a1.restart();
      a1.connect();
      await a1.sync({});
      await a2.sync({});
      await converged([a1, a2]);
      assert.ok((await a2.store.listFolders()).some((f) => f.name === 'Après coupure'));
    }));
  });

  it('keeps local work when the session ends during a cycle', async () => {
    await scenario('incidents', 'sign-out-during-cycle', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session);
      await a1.sync({ initialPublication: 'grant' });
      await a1.store.createFolder('Locale');
      await session.signOut();
      await assert.rejects(a1.sync({}));
      assert.ok((await a1.pending()).length >= 1);
      await session.signIn();
      a1.connect();
      await a1.sync({});
      assert.equal((await a1.pending()).length, 0);
    }));
  });
});
