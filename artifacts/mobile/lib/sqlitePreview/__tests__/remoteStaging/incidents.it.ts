import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { stagingWorld } from './world.ts';

describe('05D.2B remote incidents', { skip: !groupEnabled('incidents') }, () => {
  it('replays an in-flight publication after a lost response', async () => {
    await scenario('incidents', 'lost-push-response', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      const a2 = await w.install(session, { slot: 3 });
      await a1.sync({ initialPublication: 'grant' });
      await a2.sync({ initialPublication: 'grant' });
      const folder = await a1.store.createFolder(marker('Apres-coupure'));
      a1.proxy.inject('anychess_sync_v1_push', { kind: 'drop-after' });
      await assert.rejects(a1.sync({}));
      await a1.restart();
      a1.connect();
      await a1.sync({});
      await a2.sync({});
      assert.ok(await a2.store.getFolder(folder.id));
      assert.equal((await a1.pending()).length, 0);
    }));
  });

  it('keeps local work when the session ends before a cycle', async () => {
    await scenario('incidents', 'sign-out-before-cycle', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      await a1.sync({ initialPublication: 'grant' });
      const folder = await a1.store.createFolder(marker('Locale'));
      await session.signOut();
      await assert.rejects(a1.sync({}));
      assert.ok((await a1.pending()).length >= 1);
      assert.ok(await a1.store.getFolder(folder.id));
      await session.signIn();
      a1.connect();
      await a1.sync({});
      assert.equal((await a1.pending()).length, 0);
    }));
  });

  it('stops an in-flight exchange after the session is signed out', async () => {
    await scenario('incidents', 'sign-out-during-network', true, async () => stagingWorld(async (w) => {
      const session = await w.session('A');
      const a1 = await w.install(session, { slot: 1 });
      await a1.sync({ initialPublication: 'grant' });
      await a1.store.createFolder(marker('Pendant-reseau'));
      a1.proxy.inject('anychess_sync_v1_push', { kind: 'hang-before' });
      const pending = a1.sync({});
      await a1.proxy.waitFor('anychess_sync_v1_push');
      await session.signOut();
      a1.proxy.abortPending();
      await assert.rejects(pending);
      assert.ok((await a1.pending()).length >= 1);
      assert.ok(a1.proxy.requests > 0);
      await session.signIn();
      a1.connect();
      await a1.sync({});
    }));
  });
});
