/**
 * A successful sign-in must stay signed in while the profile loads,
 * and again after the app returns to the foreground.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { onCloudAppState } from '../../cloud/lifecycle.ts';
import { setCloudEngineForTests } from '../../cloud/cloudStore.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';

const here = dirname(fileURLToPath(import.meta.url));

describe('Lot 03 session hold and local save status', () => {
  it('keeps the signed-in session after profile hydration and a foreground return', async () => {
    const storage = new MemoryKeyValueStorage();
    const auth = new MemoryCloudAuth();
    auth.seed('hold@example.com', 'secret1', 'hold-user');
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    setCloudEngineForTests(engine);
    try {
      const signed = await engine.signIn('hold@example.com', 'secret1');
      assert.equal(signed.ok, true, signed.ok ? '' : signed.error);
      assert.equal(engine.getState().user?.email, 'hold@example.com');
      assert.equal(engine.getState().localSave, 'saved');
      assert.equal(engine.getState().profileHydrating, false);

      await engine.hydrateSharedProfile();
      assert.equal(engine.getState().user?.email, 'hold@example.com');
      assert.equal(engine.getState().profileHydrating, false);

      onCloudAppState('active');
      await engine.revalidateAuth();
      assert.equal(engine.getState().user?.email, 'hold@example.com');
      assert.equal(engine.getState().localSave, 'saved');
    } finally {
      setCloudEngineForTests(null);
      engine.dispose();
    }
  });

  it('records a local save failure without treating remote sync as the cause', async () => {
    const storage = new MemoryKeyValueStorage();
    const auth = new MemoryCloudAuth();
    auth.seed('hold@example.com', 'secret1', 'hold-user');
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await engine.signIn('hold@example.com', 'secret1');
    engine.noteLocalSaveFailure(StorageKeys.userProfile.key);
    assert.equal(engine.getState().user?.email, 'hold@example.com');
    assert.equal(engine.getState().lastError, 'local_save_failed');
    assert.equal(engine.getState().localSave, 'failed');
    engine.dispose();
  });

  it('keeps profile loading, local save, and disabled remote sync as separate labels', () => {
    const account = readFileSync(join(here, '../../../components/cloud/CloudAccountSection.tsx'), 'utf8');
    const profile = readFileSync(join(here, '../../../app/utilisateur.tsx'), 'utf8');
    assert.match(account, /cloud\.profileLoading/);
    assert.match(account, /cloud\.localSaveSaving/);
    assert.match(account, /cloud\.localSaveSaved/);
    assert.match(account, /cloud\.localSaveFailedStatus/);
    assert.match(account, /cloud\.remoteSyncDisabled/);
    assert.match(account, /isCloudSyncDisabled\(\)/);
    assert.match(profile, /cloud\.profileLoading/);
    assert.match(profile, /profile\.mascotId/);
    assert.doesNotMatch(account, /sync\(\{ automatic: true \}\).*remoteSyncDisabled/);
  });
});
