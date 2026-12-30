import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, stagingAccount } from './env.ts';
import { scenario } from './report.ts';
import { StagingSession, stagingWorld } from './world.ts';

describe('05D.2B remote authentication', { skip: !groupEnabled('auth') }, () => {
  it('renews the session and keeps the same identity', async () => {
    await scenario('auth', 'session-lifecycle', true, async () => stagingWorld(async () => {
      const a = await new StagingSession(stagingAccount('A')).signIn();
      assert.ok(a.saved);
      const before = a.userId;
      const restored = new StagingSession(stagingAccount('A'));
      restored.saved = a.saved;
      restored.auth = restored.client();
      await restored.auth.hydrate();
      assert.equal((await restored.auth.getUser())?.id, before);
      const renewed = await a.auth.renewSession();
      assert.equal(renewed.outcome, 'renewed');
      assert.equal((await a.auth.getUser())?.id, before);
      assert.equal((await a.auth.ensureAccessToken()).status, 'ready');
      await a.signOut();
      assert.equal(await a.auth.getUser(), null);
      assert.equal((await a.auth.ensureAccessToken()).status, 'absent');
      const again = await new StagingSession(stagingAccount('A')).signIn();
      const b = await new StagingSession(stagingAccount('B')).signIn();
      assert.equal(again.userId, before);
      assert.notEqual(again.userId, b.userId);
    }));
  });
});
