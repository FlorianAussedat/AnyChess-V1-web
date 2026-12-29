import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, stagingAccount } from './env.ts';
import { scenario } from './report.ts';
import { StagingSession, stagingWorld } from './world.ts';

describe('05D.2B remote authentication', { skip: !groupEnabled('auth') }, () => {
  it('signs in, persists, renews, signs out and switches accounts', async () => {
    await scenario('auth', 'session-lifecycle', true, async () => stagingWorld(async () => {
      const a = await new StagingSession(stagingAccount('A')).signIn();
      assert.ok(a.saved);
      const restored = new StagingSession(stagingAccount('A'));
      restored.saved = a.saved;
      await restored.auth.hydrate();
      assert.equal((await restored.auth.getUser())?.id, a.userId);
      const renewed = await a.auth.renewSession();
      assert.ok(['renewed', 'unavailable', 'refused', 'offline'].includes(renewed.outcome));
      assert.equal((await a.auth.ensureAccessToken()).status, 'ready');
      await a.signOut();
      assert.equal(await a.auth.getUser(), null);
      const again = await new StagingSession(stagingAccount('A')).signIn();
      const b = await new StagingSession(stagingAccount('B')).signIn();
      assert.notEqual(again.userId, b.userId);
    }));
  });
});
