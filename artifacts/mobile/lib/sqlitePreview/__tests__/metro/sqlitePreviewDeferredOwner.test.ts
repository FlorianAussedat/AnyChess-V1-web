/**
 * Metro execution path: historical modules import AsyncStorage, which SQLite Essai
 * resolves to guestAsyncStorage. Deferred writes must stay on the starting owner.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { saveOpeningTreeUiPrefs } from '../../../openingTree/treeUiPrefs.ts';
import { savePlatformUsername } from '../../../gameRepertoireAnalysis/platformUsernamePrefs.ts';
import { serializedUpdate } from '../../../storage/serializedUpdate.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../../constants.ts';
import { writeSyntheticGuestBusiness } from '../../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../../nodeFs.ts';
import {
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../../guestAccess.ts';
import { createAccountSpace } from '../../accountSpace.ts';
import { accountDatabaseName } from '../../ownerFiles.ts';
import { requireActiveOwnerSession } from '../../ownerSessionContext.ts';
import guestAsyncStorage, {
  bindGuestAsyncStorageSession,
  clearGuestAsyncStorageSession,
  waitForGuestAsyncStorageSession,
} from '../../guestAsyncStorage.ts';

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

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-metro-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-eeeeeeeeeeee';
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
  await guest.close();
  const account = NodeOpeningsSqlDatabase.open(accountPath);
  await createAccountSpace(account, owner, 'account-space');
  await account.close();
  return { root, guestPath, accountPath, owner };
}

async function admitGuest(guestPath: string) {
  setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(guestPath));
  admitGuestAccessForTests(space('guest', 'guest-space'));
  bindGuestAsyncStorageSession(requireActiveOwnerSession());
  await waitForGuestAsyncStorageSession();
}

async function switchToAccount(accountPath: string, owner: string) {
  await closeGuestDatabaseForTests();
  setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(accountPath));
  admitGuestAccessForTests(space(owner, 'account-space'));
  bindGuestAsyncStorageSession(requireActiveOwnerSession());
  await waitForGuestAsyncStorageSession();
}

describe('SQLite preview Metro deferred owner binding', { concurrency: false }, () => {
  it('resolves historical AsyncStorage imports to the guest facade', () => {
    assert.equal(AsyncStorage, guestAsyncStorage);
  });

  it('keeps a queued tree preference and a queued username on the starting owner', async () => {
    const files = await world();
    try {
      await admitGuest(files.guestPath);
      let releaseTree: () => void = () => {};
      let releaseUser: () => void = () => {};
      const treeGate = new Promise<void>((resolve) => {
        releaseTree = resolve;
      });
      const userGate = new Promise<void>((resolve) => {
        releaseUser = resolve;
      });
      const treeBlock = serializedUpdate(AsyncStorage, StorageKeys.openingsTreeUiPrefs.key, async (_storage) => treeGate);
      const userBlock = serializedUpdate(AsyncStorage, StorageKeys.platformUsernames.key, async (_storage) => userGate);
      const treeSave = saveOpeningTreeUiPrefs({ side: 'black' });
      const userSave = savePlatformUsername('lichess', 'guest-handle');

      await switchToAccount(files.accountPath, files.owner);
      releaseTree();
      releaseUser();
      await assert.rejects(() => treeSave, /sqlitepreview_stale_session/);
      await assert.rejects(() => userSave, /sqlitepreview_stale_session/);
      await treeBlock;
      await userBlock;

      assert.equal(kv(files.guestPath, StorageKeys.openingsTreeUiPrefs.key), null);
      assert.equal(kv(files.accountPath, StorageKeys.openingsTreeUiPrefs.key), null);
      assert.equal(kv(files.guestPath, StorageKeys.platformUsernames.key), null);
      assert.equal(kv(files.accountPath, StorageKeys.platformUsernames.key), null);

      await saveOpeningTreeUiPrefs({ side: 'black' });
      await savePlatformUsername('chesscom', 'account-handle');
      assert.equal(kv(files.guestPath, StorageKeys.openingsTreeUiPrefs.key), null);
      assert.match(kv(files.accountPath, StorageKeys.openingsTreeUiPrefs.key) ?? '', /"side":"black"/);
      assert.equal(kv(files.guestPath, StorageKeys.platformUsernames.key), null);
      assert.match(kv(files.accountPath, StorageKeys.platformUsernames.key) ?? '', /account-handle/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await rm(files.root, { recursive: true, force: true });
    }
  });

  it('keeps a deferred default storage write on the starting owner and accepts the new owner', async () => {
    const files = await world();
    try {
      await admitGuest(files.guestPath);
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const key = 'anychess.metro.deferred.v1';
      const block = serializedUpdate(rawAsyncKeyValueStorage, key, () => gate);
      const write = rawAsyncKeyValueStorage.setItem(key, 'guest-doc');
      const writeRejected = assert.rejects(() => write, /sqlitepreview_stale_session/);
      await switchToAccount(files.accountPath, files.owner);
      release();
      await writeRejected;
      await block;
      assert.equal(kv(files.guestPath, key), null);
      assert.equal(kv(files.accountPath, key), null);

      await rawAsyncKeyValueStorage.setItem(key, 'account-doc');
      assert.equal(kv(files.guestPath, key), null);
      assert.equal(kv(files.accountPath, key), 'account-doc');
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await rm(files.root, { recursive: true, force: true });
    }
  });

  it('refuses a future unbound facade write before it can persist', async () => {
    const files = await world();
    try {
      await admitGuest(files.guestPath);
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const block = serializedUpdate(AsyncStorage, 'future-store', async (_storage) => gate);
      const leaked = serializedUpdate(AsyncStorage, 'future-store', async () => {
        await AsyncStorage.setItem('future-store', 'from-guest');
      });
      await switchToAccount(files.accountPath, files.owner);
      release();
      await assert.rejects(() => leaked, /sqlitepreview_storage_operation_unbound|sqlitepreview_stale_session/);
      await block;
      assert.equal(kv(files.guestPath, 'future-store'), null);
      assert.equal(kv(files.accountPath, 'future-store'), null);

      await serializedUpdate(AsyncStorage, 'future-store', async (storage) => {
        await storage.setItem('future-store', 'account-ok');
      });
      assert.equal(kv(files.accountPath, 'future-store'), 'account-ok');
      assert.equal(kv(files.guestPath, 'future-store'), null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await rm(files.root, { recursive: true, force: true });
    }
  });
});
