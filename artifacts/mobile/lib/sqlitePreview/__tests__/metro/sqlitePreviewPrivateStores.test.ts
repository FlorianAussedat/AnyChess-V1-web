/**
 * Metro path: historical store imports resolve to the session store.
 * A preferences write started under the guest must not land in the next account.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { preferencesStore } from '../../../preferences/PreferencesStore.ts';
import { repertoireService } from '../../../repertoire/RepertoireService.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../../constants.ts';
import { writeSyntheticGuestBusiness } from '../../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../../guestAccess.ts';
import { createAccountSpace } from '../../accountSpace.ts';
import { accountDatabaseName } from '../../ownerFiles.ts';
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

function space(owner: string, spaceId: string) {
  return {
    status: 'reopened' as const,
    spaceId,
    owner,
    origin: 'native_blank_v1',
    generation: '1',
    reason: null,
    empty: false,
  };
}

function kv(path: string, key: string): string | null {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare('SELECT value FROM kv_docs WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
}

describe('SQLite preview Metro private session stores', { concurrency: false }, () => {
  it('refuses a guest preferences update after the account session is admitted', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-metro-stores-'));
    const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
    const owner = 'acct-cdcdcdcdcdcd';
    const accountPath = join(root, accountDatabaseName(owner));
    try {
      const deps = {
        fs: createNodeSqlitePreviewFs(join(root, 'markers')),
        databasePresence: async () => ((await exists(guestPath)) ? ('present' as const) : ('absent' as const)),
        openDatabase: async () => NodeOpeningsSqlDatabase.open(guestPath),
        createSpaceId: () => 'guest-space',
      };
      assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
      const guest = NodeOpeningsSqlDatabase.open(guestPath);
      await writeSyntheticGuestBusiness(guest, 'guest-space');
      await guest.run(
        'INSERT INTO kv_docs (key, value) VALUES (?, ?)',
        [StorageKeys.userPreferences.key, JSON.stringify({ language: 'fr', preferencesOrigin: 'manual', manualFields: ['language'], version: 1 })],
      );
      await guest.close();
      const account = NodeOpeningsSqlDatabase.open(accountPath);
      await createAccountSpace(account, owner, 'account-space');
      await account.run(
        'INSERT INTO kv_docs (key, value) VALUES (?, ?)',
        [StorageKeys.userPreferences.key, JSON.stringify({ language: 'en', preferencesOrigin: 'manual', manualFields: ['language'], version: 1 })],
      );
      await account.close();

      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      await preferencesStore.reloadFromStorage();
      assert.equal(preferencesStore.getPreferences().language, 'fr');

      const storage = (preferencesStore as unknown as { storage: { setItem: (key: string, value: string) => Promise<void> } }).storage;
      const originalSet = storage.setItem.bind(storage);
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered = false;
      storage.setItem = async (key, value) => {
        if (key === StorageKeys.userPreferences.key && !entered) {
          entered = true;
          await gate;
        }
        return originalSet(key, value);
      };
      const pending = preferencesStore.update({ coordinatesEnabled: false });
      for (let i = 0; i < 50 && !entered; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(entered, true);

      await closeGuestDatabaseForTests();
      bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space'));
      bindOpeningsSqliteDatabase(await acquireGuestDatabase());
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      installOwnerPrivateStores(requireActiveOwnerSession());
      release();
      await assert.rejects(() => pending, /sqlitepreview_stale_session/);
      assert.match(kv(accountPath, StorageKeys.userPreferences.key) ?? '', /"language":"en"/);
      assert.doesNotMatch(kv(guestPath, StorageKeys.userPreferences.key) ?? '', /"coordinatesEnabled":false/);

      await preferencesStore.reloadFromStorage();
      assert.equal(preferencesStore.getPreferences().language, 'en');
      await repertoireService.ensureLoaded();
      await preferencesStore.update({ language: 'en', coordinatesEnabled: false });
      assert.match(kv(accountPath, StorageKeys.userPreferences.key) ?? '', /"coordinatesEnabled":false/);
      assert.match(kv(guestPath, StorageKeys.userPreferences.key) ?? '', /"language":"fr"/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await removeSqlitePreviewTempRoot(root);
    }
  });
});
