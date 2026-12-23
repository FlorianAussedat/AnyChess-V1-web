/**
 * Private stores belong to one owner session.
 * A deferred store operation keeps that session until it finishes.
 * Fictional accounts and temporary databases only.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { bindOpeningsSqliteDatabase } from '../../openingsSqlite/openingsDbSingleton.ts';
import { preferencesStore } from '../../preferences/PreferencesStore.ts';
import { openingFolderSheetStore } from '../../repertoire/OpeningFolderSheetStore.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { installOwnerPrivateStores } from '../ownerPrivateStores.ts';
import { removeSqlitePreviewTempRoot } from './sqlitePreviewTempRoot.ts';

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

function prefs(language: string, coordinatesEnabled: boolean): string {
  return JSON.stringify({
    language,
    coordinatesEnabled,
    preferencesOrigin: 'manual',
    manualFields: ['language', 'coordinatesEnabled'],
    version: 1,
  });
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-stores-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-abababababab';
  const accountPath = join(root, accountDatabaseName(owner));
  const deps = {
    fs: createNodeSqlitePreviewFs(join(root, 'markers')),
    databasePresence: async () => ((await exists(guestPath)) ? ('present' as const) : ('absent' as const)),
    openDatabase: async () => NodeOpeningsSqlDatabase.open(guestPath),
    createSpaceId: () => 'guest-space',
  };
  assert.equal((await openOrCreateGuestSpace(deps)).status, 'created');
  const guest = NodeOpeningsSqlDatabase.open(guestPath);
  await writeSyntheticGuestBusiness(guest, 'guest-space');
  await guest.run('INSERT INTO kv_docs (key, value) VALUES (?, ?)', [
    StorageKeys.userPreferences.key,
    prefs('fr', true),
  ]);
  await guest.close();
  const account = NodeOpeningsSqlDatabase.open(accountPath);
  await createAccountSpace(account, owner, 'account-space');
  await account.run('INSERT INTO kv_docs (key, value) VALUES (?, ?)', [
    StorageKeys.userPreferences.key,
    prefs('en', true),
  ]);
  await account.close();
  return { root, guestPath, accountPath, owner };
}

async function admit(path: string, owner: string, spaceId: string) {
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space(owner, spaceId));
  bindOpeningsSqliteDatabase(await acquireGuestDatabase());
  installOwnerPrivateStores(requireActiveOwnerSession());
}

describe('SQLite preview private session stores', { concurrency: false }, () => {
  it('keeps each owner preferences and refuses a store operation started by the previous session', async () => {
    const files = await world();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      await admit(files.guestPath, 'guest', 'guest-space');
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
      for (let i = 0; i < 50 && !entered; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(entered, true);

      await closeGuestDatabaseForTests();
      await admit(files.accountPath, files.owner, 'account-space');
      release();
      await assert.rejects(() => pending, /sqlitepreview_stale_session/);
      storage.setItem = originalSet;

      assert.match(kv(files.guestPath, StorageKeys.userPreferences.key) ?? '', /"language":"fr"/);
      assert.match(kv(files.guestPath, StorageKeys.userPreferences.key) ?? '', /"coordinatesEnabled":true/);
      assert.match(kv(files.accountPath, StorageKeys.userPreferences.key) ?? '', /"language":"en"/);
      assert.doesNotMatch(kv(files.accountPath, StorageKeys.userPreferences.key) ?? '', /"language":"fr"/);

      await preferencesStore.reloadFromStorage();
      assert.equal(preferencesStore.getPreferences().language, 'en');
      assert.equal(preferencesStore.getPreferences().coordinatesEnabled, true);
      await preferencesStore.update({ coordinatesEnabled: false });
      assert.match(kv(files.accountPath, StorageKeys.userPreferences.key) ?? '', /"language":"en"/);
      assert.match(kv(files.accountPath, StorageKeys.userPreferences.key) ?? '', /"coordinatesEnabled":false/);
      assert.match(kv(files.guestPath, StorageKeys.userPreferences.key) ?? '', /"coordinatesEnabled":true/);

      await openingFolderSheetStore.ensureLoaded();
      await closeGuestDatabaseForTests();
      admitGuestAccessForTests(null);
      await assert.rejects(async () => preferencesStore.ensureLoaded(), /sqlitepreview_stale_session/);
      await assert.rejects(async () => openingFolderSheetStore.ensureLoaded(), /sqlitepreview_stale_session/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
