/**
 * Storage-boundary matrix for SQLite Essai owner sessions.
 * Fictional accounts and temporary databases only.
 * Each state checks refusals and, where the session is active, a legitimate operation.
 */
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { privateCacheMatches, privateDataScope } from '../../privateDataScope.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  beginGuestDatabaseRestore,
  beginSqlitePreviewOwnerTransition,
  bindSqlitePreviewDatabaseOpener,
  closeGuestDatabaseForTests,
  endGuestDatabaseRestore,
  endSqlitePreviewOwnerTransition,
  readGuestDocument,
  setGuestDatabaseOpenerForTests,
  writeGuestDocument,
} from '../guestAccess.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import {
  captureOwnerKeyValueStorage,
  GuestKeyValueStorage,
  guestKeyValueStorage,
} from '../guestKeyValueStorage.ts';
import {
  closeOwnerSession,
  requireActiveOwnerSession,
} from '../ownerSessionContext.ts';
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

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-boundary-'));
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
  await guest.close();
  const account = NodeOpeningsSqlDatabase.open(accountPath);
  await createAccountSpace(account, owner, 'account-space');
  await account.close();
  return { root, guestPath, accountPath, owner };
}

async function admit(path: string, owner: string, spaceId: string) {
  await closeGuestDatabaseForTests();
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space(owner, spaceId));
}

async function cleanup(root: string) {
  admitGuestAccessForTests(null);
  setGuestDatabaseOpenerForTests(null);
  await closeGuestDatabaseForTests();
  endSqlitePreviewOwnerTransition();
  await removeSqlitePreviewTempRoot(root);
}

describe('SQLite preview owner storage boundary matrix', { concurrency: false }, () => {
  it('allows guest and account sessions and refuses every unowned state', async () => {
    const files = await world();
    try {
      await admit(files.guestPath, 'guest', 'guest-space');
      const guestStorage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      const guestScope = privateDataScope();
      await guestStorage.setItem('matrix', 'guest');
      assert.equal(await guestStorage.getItem('matrix'), 'guest');
      assert.equal(await readGuestDocument('matrix'), 'guest');
      assert.equal(privateCacheMatches(guestScope), true);
      const guestHandle = await acquireGuestDatabase();
      assert.equal(guestHandle.usable, true);

      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const deferred = (async () => {
        const storage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
        await gate;
        await storage.setItem('matrix-deferred', 'guest');
      })();

      await admit(files.accountPath, files.owner, 'account-space');
      release();
      await assert.rejects(() => deferred, /sqlitepreview_stale_session/);
      await assert.rejects(() => guestStorage.getItem('matrix'), /sqlitepreview_stale_session/);
      await assert.rejects(() => guestHandle.getFirst('SELECT value FROM kv_docs WHERE key = ?', ['matrix']), /sqlitepreview_stale_session/);
      assert.equal(privateCacheMatches(guestScope), false);
      assert.equal(kv(files.guestPath, 'matrix-deferred'), null);
      assert.equal(kv(files.accountPath, 'matrix-deferred'), null);

      const accountStorage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      await accountStorage.setItem('matrix', 'account');
      assert.equal(await accountStorage.getItem('matrix'), 'account');
      assert.equal(kv(files.guestPath, 'matrix'), 'guest');
      assert.equal(kv(files.accountPath, 'matrix'), 'account');
      assert.equal((await acquireGuestDatabase()).usable, true);

      await beginSqlitePreviewOwnerTransition();
      await assert.rejects(() => accountStorage.getItem('matrix'), /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/);
      await assert.rejects(() => writeGuestDocument('matrix-transition', 'no'), /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/);
      endSqlitePreviewOwnerTransition();

      await admit(files.accountPath, files.owner, 'account-space');
      const live = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      closeOwnerSession('closed');
      await assert.rejects(() => live.setItem('matrix-closed', 'no'), /sqlitepreview_stale_session/);
      await assert.rejects(() => readGuestDocument('matrix'), /sqlitepreview_stale_session/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_stale_session/);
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
      await assert.rejects(async () => captureOwnerKeyValueStorage(), /sqlitepreview_stale_session/);
      await assert.rejects(() => writeGuestDocument('matrix-protected', 'no'), /sqlitepreview_stale_session|sqlitepreview_protected/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_stale_session|sqlitepreview_protected/);
      assert.equal(privateCacheMatches(privateDataScope()), false);

      await admit(files.guestPath, 'guest', 'guest-space');
      const beforeRestore = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      await beginGuestDatabaseRestore();
      await assert.rejects(() => beforeRestore.getItem('matrix'), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
      await assert.rejects(() => readGuestDocument('matrix'), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
      await assert.rejects(() => acquireGuestDatabase(), /sqlitepreview_restore_in_progress|sqlitepreview_stale_session/);
      endGuestDatabaseRestore();

      await admit(files.accountPath, files.owner, 'account-space');
      const next = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      await next.setItem('matrix-next', 'account');
      assert.equal(await next.getItem('matrix-next'), 'account');
      assert.equal(kv(files.guestPath, 'matrix-next'), null);
      assert.equal(kv(files.accountPath, 'matrix'), 'account');

      const unbound = new GuestKeyValueStorage(null);
      await assert.rejects(() => unbound.setItem('matrix-unbound', 'no'), /sqlitepreview_stale_session/);
      await assert.rejects(() => guestKeyValueStorage.getItem('matrix'), /sqlitepreview_stale_session/);
      assert.equal(kv(files.accountPath, 'matrix-unbound'), null);
    } finally {
      await cleanup(files.root);
    }
  });

  it('refuses a storage reference constructed before any owner session, even after admission', async () => {
    const files = await world();
    try {
      admitGuestAccessForTests(null);
      const early = new GuestKeyValueStorage();
      await admit(files.guestPath, 'guest', 'guest-space');
      await assert.rejects(() => early.setItem('early', 'guest'), /sqlitepreview_stale_session/);
      assert.equal(kv(files.guestPath, 'early'), null);
      const bound = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      await bound.setItem('early', 'guest');
      assert.equal(await bound.getItem('early'), 'guest');
    } finally {
      await cleanup(files.root);
    }
  });
});
