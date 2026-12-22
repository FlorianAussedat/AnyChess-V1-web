/**
 * Metro storage-boundary matrix.
 * Historical AsyncStorage resolves to the session-bound facade.
 * Deferred facade work must not inherit a later owner.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { serializedUpdate } from '../../../storage/serializedUpdate.ts';
import { privateCacheMatches, privateDataScope } from '../../../privateDataScope.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../../constants.ts';
import { writeSyntheticGuestBusiness } from '../../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  beginGuestDatabaseRestore,
  beginSqlitePreviewOwnerTransition,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  endGuestDatabaseRestore,
  endSqlitePreviewOwnerTransition,
  setGuestDatabaseOpenerForTests,
} from '../../guestAccess.ts';
import { createAccountSpace } from '../../accountSpace.ts';
import { accountDatabaseName } from '../../ownerFiles.ts';
import { closeOwnerSession, requireActiveOwnerSession } from '../../ownerSessionContext.ts';
import guestAsyncStorage, {
  bindGuestAsyncStorageSession,
  clearGuestAsyncStorageSession,
  waitForGuestAsyncStorageSession,
} from '../../guestAsyncStorage.ts';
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

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-metro-boundary-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  const owner = 'acct-cdcdcdcdcdcd';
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

describe('SQLite preview Metro owner storage boundary matrix', { concurrency: false }, () => {
  it('refuses facade work without a bound session and keeps deferred writes off the next owner', async () => {
    const files = await world();
    try {
      admitGuestAccessForTests(null);
      clearGuestAsyncStorageSession();
      await assert.rejects(() => AsyncStorage.setItem('matrix-none', 'no'), /sqlitepreview_stale_session/);
      await assert.rejects(
        async () => serializedUpdate(AsyncStorage, 'matrix-none', async (storage) => storage.setItem('matrix-none', 'no')),
        /sqlitepreview_stale_session/,
      );
      await assert.rejects(() => rawAsyncKeyValueStorage.setItem('matrix-raw-none', 'no'), /sqlitepreview_stale_session/);

      let releaseEarly: () => void = () => {};
      const earlyGate = new Promise<void>((resolve) => {
        releaseEarly = resolve;
      });
      const early = (async () => {
        await earlyGate;
        await AsyncStorage.setItem('matrix-early', 'inherited');
      })();

      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(files.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      releaseEarly();
      await assert.rejects(() => early, /sqlitepreview_stale_session/);
      assert.equal(kv(files.guestPath, 'matrix-early'), null);
      await waitForGuestAsyncStorageSession();

      assert.equal(AsyncStorage, guestAsyncStorage);
      await AsyncStorage.setItem('matrix', 'guest');
      assert.equal(await AsyncStorage.getItem('matrix'), 'guest');
      await rawAsyncKeyValueStorage.setItem('matrix-raw', 'guest');
      assert.equal(await rawAsyncKeyValueStorage.getItem('matrix-raw'), 'guest');
      const guestScope = privateDataScope();
      assert.equal(privateCacheMatches(guestScope), true);
      assert.equal((await acquireGuestDatabase()).usable, true);

      clearGuestAsyncStorageSession();
      await assert.rejects(() => AsyncStorage.setItem('matrix-cleared', 'no'), /sqlitepreview_stale_session/);
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      await waitForGuestAsyncStorageSession();

      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const block = serializedUpdate(AsyncStorage, 'matrix-deferred', async (storage) => {
        await storage.getItem('matrix-deferred');
        await gate;
      });
      const deferred = serializedUpdate(AsyncStorage, 'matrix-deferred', async (storage) => {
        await storage.setItem('matrix-deferred', 'guest');
      });
      const ignored = serializedUpdate(AsyncStorage, 'matrix-ignored', async (_storage) => {
        await AsyncStorage.setItem('matrix-ignored', 'guest');
      });

      await closeGuestDatabaseForTests();
      bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(files.accountPath));
      admitGuestAccessForTests(space(files.owner, 'account-space'));
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      release();
      await assert.rejects(() => deferred, /sqlitepreview_stale_session/);
      await assert.rejects(() => ignored, /sqlitepreview_stale_session/);
      await block.then(() => undefined, () => undefined);
      await waitForGuestAsyncStorageSession();
      assert.equal(kv(files.guestPath, 'matrix-deferred'), null);
      assert.equal(kv(files.accountPath, 'matrix-deferred'), null);
      assert.equal(kv(files.guestPath, 'matrix-ignored'), null);
      assert.equal(kv(files.accountPath, 'matrix-ignored'), null);
      assert.equal(privateCacheMatches(guestScope), false);

      await AsyncStorage.setItem('matrix', 'account');
      assert.equal(await AsyncStorage.getItem('matrix'), 'account');
      assert.equal(kv(files.guestPath, 'matrix'), 'guest');
      await rawAsyncKeyValueStorage.setItem('matrix-raw', 'account');
      assert.equal(kv(files.accountPath, 'matrix-raw'), 'account');

      await beginSqlitePreviewOwnerTransition();
      await assert.rejects(() => AsyncStorage.getItem('matrix'), /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/);
      endSqlitePreviewOwnerTransition();
      await switchToAccount(files.accountPath, files.owner);

      closeOwnerSession('closed');
      await assert.rejects(() => AsyncStorage.setItem('matrix-closed', 'no'), /sqlitepreview_stale_session/);
      assert.equal(kv(files.accountPath, 'matrix-closed'), null);

      admitGuestAccessForTests({
        status: 'protected',
        spaceId: null,
        owner: null,
        origin: null,
        generation: null,
        reason: 'sqlitepreview_protected',
        empty: false,
      });
      await assert.rejects(() => AsyncStorage.getItem('matrix'), /sqlitepreview_stale_session/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_stale_session|sqlitepreview_protected/);

      await admitGuest(files.guestPath);
      await beginGuestDatabaseRestore();
      await assert.rejects(() => AsyncStorage.getItem('matrix'), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
      endGuestDatabaseRestore();
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      await waitForGuestAsyncStorageSession();
      await AsyncStorage.setItem('matrix-restored', 'guest');
      assert.equal(await AsyncStorage.getItem('matrix-restored'), 'guest');

      await switchToAccount(files.accountPath, files.owner);
      await AsyncStorage.setItem('matrix-next', 'account');
      assert.equal(kv(files.accountPath, 'matrix-next'), 'account');
      assert.equal(kv(files.guestPath, 'matrix-next'), null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      endSqlitePreviewOwnerTransition();
      await removeSqlitePreviewTempRoot(files.root);
    }
  });
});
