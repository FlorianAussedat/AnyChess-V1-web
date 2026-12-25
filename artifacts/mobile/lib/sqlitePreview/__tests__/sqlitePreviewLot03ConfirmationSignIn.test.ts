/**
 * After the confirmation link, a confirmed address must sign in.
 * A still-unconfirmed address stays refused. Restart keeps the session.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { onCloudAppState } from '../../cloud/lifecycle.ts';
import { setCloudEngineForTests } from '../../cloud/cloudStore.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';

describe('Lot 03 confirmation then sign-in', () => {
  it('refuses sign-in until confirmation, then keeps the session across resume and restart', async () => {
    const storage = new MemoryKeyValueStorage();
    const auth = new MemoryCloudAuth();
    auth.confirmEmails = true;
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    setCloudEngineForTests(engine);
    try {
      const created = await engine.signUp('confirmed@example.com', 'secret1');
      assert.equal(created.ok, false);
      if (!created.ok) assert.equal(created.error, 'confirm_email');

      const early = await engine.signIn('confirmed@example.com', 'secret1');
      assert.equal(early.ok, false);
      if (!early.ok) assert.equal(early.error, 'email_not_confirmed');
      assert.equal(engine.getState().pendingConfirmationEmail, 'confirmed@example.com');
      assert.equal(engine.getState().user, null);

      auth.confirmEmail('confirmed@example.com');
      onCloudAppState('active');
      assert.equal(engine.getState().pendingConfirmationEmail, null);

      const signed = await engine.signIn('confirmed@example.com', 'secret1');
      assert.equal(signed.ok, true, signed.ok ? '' : signed.error);
      if (signed.ok) assert.equal(signed.user.email, 'confirmed@example.com');
      assert.equal(engine.getState().user?.email, 'confirmed@example.com');
      assert.equal(engine.getState().pendingConfirmationEmail, null);

      const other = new MemoryCloudAuth();
      other.confirmEmails = true;
      await other.signUp('waiting@example.com', 'secret1');
      const refused = await other.signIn('waiting@example.com', 'secret1');
      assert.equal(refused.ok, false);
      if (!refused.ok) assert.equal(refused.error, 'email_not_confirmed');

      const restarted = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
      await restarted.hydrate();
      assert.equal(restarted.getState().user?.email, 'confirmed@example.com');
      assert.equal(restarted.getState().pendingConfirmationEmail, null);
    } finally {
      setCloudEngineForTests(null);
    }
  });
});
