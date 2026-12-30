import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { groupEnabled, stagingAccount } from './env.ts';
import { marker } from './registry.ts';
import { scenario } from './report.ts';
import { StagingSession, stagingWorld } from './world.ts';

function expireAccessToken(token: string) {
  const [header, payload, signature] = token.split('.');
  const parsed = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as { exp?: number };
  parsed.exp = 1;
  return `${header}.${Buffer.from(JSON.stringify(parsed)).toString('base64url')}.${signature}`;
}

describe('05D.2B remote authentication', { skip: !groupEnabled('auth') }, () => {
  it('renews the session and keeps the same identity', async () => {
    await scenario('auth', 'session-lifecycle', true, async () => stagingWorld(async (w) => {
      const a = await new StagingSession(stagingAccount('A')).signIn();
      assert.ok(a.saved?.accessToken);
      const before = a.userId;
      const tokenBefore = a.saved!.accessToken;
      const restored = new StagingSession(stagingAccount('A'));
      restored.saved = a.saved;
      restored.auth = restored.client();
      await restored.auth.hydrate();
      assert.equal((await restored.auth.getUser())?.id, before);

      const renewed = await a.auth.renewSession();
      assert.equal(renewed.outcome, 'renewed');
      assert.equal((await a.auth.getUser())?.id, before);
      const ready = await a.auth.ensureAccessToken();
      assert.equal(ready.status, 'ready');
      if (ready.status === 'ready') assert.equal(ready.userId, before);
      assert.ok(a.saved?.accessToken);
      assert.notEqual(a.saved!.accessToken, '');
      void tokenBefore;

      const expired = new StagingSession(stagingAccount('A'));
      expired.saved = { accessToken: expireAccessToken(a.saved!.accessToken), user: a.saved!.user };
      expired.auth = expired.client();
      await expired.auth.hydrate();
      assert.notEqual((await expired.auth.ensureAccessToken()).status, 'ready');

      await a.signOut();
      assert.equal(await a.auth.getUser(), null);
      assert.equal((await a.auth.ensureAccessToken()).status, 'absent');

      const again = await new StagingSession(stagingAccount('A')).signIn();
      const b = await new StagingSession(stagingAccount('B')).signIn();
      assert.equal(again.userId, before);
      assert.notEqual(again.userId, b.userId);

      const a1 = await w.install(again, { slot: 1 });
      await a1.sync({ initialPublication: 'grant' });
      const folder = await a1.store.createFolder(marker('Compte-A'));
      await again.signOut();
      a1.session = b;
      a1.connect();
      await assert.rejects(a1.sync({}));
      assert.ok((await a1.pending()).length >= 1);
      const b1 = await w.install(b, { slot: 1 });
      await b1.sync({ initialPublication: 'grant' });
      assert.equal(await b1.store.getFolder(folder.id), null);
      await again.signIn();
      a1.session = again;
      a1.connect();
      await a1.sync({});
      assert.equal((await a1.pending()).length, 0);
    }));
  });
});
