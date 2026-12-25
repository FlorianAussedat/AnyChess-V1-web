/**
 * Pixel profile edits go through the product default storage.
 * The live ProfileStore is bound to the owner session. The choice must appear
 * in that store immediately, without waiting for a restart.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { defaultKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { profileStore } from '../../../profile/ProfileStore.ts';
import { commitAvatarChange } from '../../../profile/avatarRemote.ts';
import { setCloudTransferReadersForTests } from '../../../cloud/syncTransport.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../../constants.ts';
import { openOrCreateGuestSpace } from '../../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../../guestAccess.ts';
import { requireActiveOwnerSession } from '../../ownerSessionContext.ts';
import {
  bindGuestAsyncStorageSession,
  clearGuestAsyncStorageSession,
} from '../../guestAsyncStorage.ts';
import { installOwnerPrivateStores } from '../../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from '../sqlitePreviewTempRoot.ts';

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

afterEach(() => {
  setCloudTransferReadersForTests({ transport: null, wifiOnly: null });
});

describe('Lot 03 avatar refresh on the SQLite owner store', { concurrency: false }, () => {
  it('publishes a mascot chosen through the product storage into the live profile immediately', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-lot03-avatar-'));
    const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
    setCloudTransferReadersForTests({
      transport: async () => 'wifi',
      wifiOnly: async () => false,
    });
    try {
      const deps = {
        fs: createNodeSqlitePreviewFs(join(root, 'markers')),
        databasePresence: async () => ((await exists(guestPath)) ? ('present' as const) : ('absent' as const)),
        openDatabase: async () => NodeOpeningsSqlDatabase.open(guestPath),
        createSpaceId: () => 'guest-space',
      };
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(guestPath));
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-space',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      await profileStore.ensureLoaded();
      assert.equal(profileStore.usesStorage(defaultKeyValueStorage), true);
      const seen: Array<string | null> = [];
      const stop = profileStore.onChange((profile) => {
        seen.push(profile.mascotId ?? null);
      });
      const result = await commitAvatarChange({
        storage: defaultKeyValueStorage,
        userId: 'account-a',
        email: 'ada@example.com',
        accessToken: null,
        dataUrl: null,
        mascotId: 'player-knight-dj',
      });
      stop();
      assert.equal(result === 'stored' || result === 'offline', true);
      assert.equal(profileStore.getProfile().mascotId, 'player-knight-dj');
      assert.equal(profileStore.getProfile().hasAvatar, false);
      assert.equal(seen.includes('player-knight-dj'), true);
      const photoSeen: boolean[] = [];
      const stopPhoto = profileStore.onChange((profile) => {
        photoSeen.push(profile.hasAvatar === true && !profile.mascotId);
      });
      const photo = await commitAvatarChange({
        storage: defaultKeyValueStorage,
        userId: 'account-a',
        email: 'ada@example.com',
        accessToken: null,
        dataUrl: 'data:image/png;base64,AAAA',
      });
      stopPhoto();
      assert.equal(photo === 'stored' || photo === 'offline', true);
      assert.equal(profileStore.getProfile().hasAvatar, true);
      assert.equal(profileStore.getProfile().mascotId, null);
      assert.equal(photoSeen.includes(true), true);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await removeSqlitePreviewTempRoot(root);
    }
  });
});
