/**
 * Third counter-audit replay: owner-bound stores, Metro modules, cold identity,
 * and the Expo adapter contracts. Node proofs do not qualify a Pixel APK.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  admitGuestAccessForTests,
  backupAdmittedOwnerDatabase,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
} from '../guestAccess.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import { bindOwnerKeyValueStorage, captureOwnerKeyValueStorage } from '../guestKeyValueStorage.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import guestAsyncStorage, {
  bindGuestAsyncStorageSession,
  clearGuestAsyncStorageSession,
  waitForGuestAsyncStorageSession,
} from '../guestAsyncStorage.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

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

async function guestWorld() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-final-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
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
  return { root, guestPath };
}

async function switchTo(path: string, owner: string, spaceId: string) {
  await closeGuestDatabaseForTests();
  setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space(owner, spaceId));
}

describe('SQLite preview owner finalization', { concurrency: false }, () => {
  it('refuses an old guestLibraryStore and an unknown witness store after the owner changes', async () => {
    const world = await guestWorld();
    const owner = 'acct-111111111111';
    const accountPath = join(world.root, accountDatabaseName(owner));
    const account = NodeOpeningsSqlDatabase.open(accountPath);
    await createAccountSpace(account, owner, 'account-space');
    await account.close();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const library = createGuestGameLibraryStore();
      const before = await library.getSnapshot();
      assert.equal(before.games.length > 0, true);
      const witness = captureOwnerKeyValueStorage();
      await witness.setItem('witness', 'guest-only');
      const metro = bindOwnerKeyValueStorage(requireActiveOwnerSession());
      await metro.setItem('metro-witness', 'guest-only');

      await switchTo(accountPath, owner, 'account-space');
      await assert.rejects(() => library.getSnapshot(), /sqlitepreview_stale_session/);
      await assert.rejects(() => witness.getItem('witness'), /sqlitepreview_stale_session/);
      await assert.rejects(() => metro.setItem('metro-witness', 'late'), /sqlitepreview_stale_session/);
      const accountDb = NodeOpeningsSqlDatabase.open(accountPath);
      const leaked = await accountDb.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', ['metro-witness']);
      await accountDb.close();
      assert.equal(leaked, null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await rm(world.root, { recursive: true, force: true });
    }
  });

  it('keeps concurrent Metro storage calls on the session captured by each facade', async () => {
    const world = await guestWorld();
    const owner = 'acct-222222222222';
    const accountPath = join(world.root, accountDatabaseName(owner));
    const account = NodeOpeningsSqlDatabase.open(accountPath);
    await createAccountSpace(account, owner, 'account-space-b');
    await account.close();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      await waitForGuestAsyncStorageSession();
      const guestSession = requireActiveOwnerSession();
      const writes = Promise.all([
        guestAsyncStorage.setItem('concurrent-a', 'guest'),
        guestAsyncStorage.setItem('concurrent-b', 'guest'),
      ]);
      await writes;
      assert.equal(await guestAsyncStorage.getItem('concurrent-a'), 'guest');

      await switchTo(accountPath, owner, 'account-space-b');
      await assert.rejects(() => guestAsyncStorage.getItem('concurrent-a'), /sqlitepreview_stale_session/);
      bindGuestAsyncStorageSession(requireActiveOwnerSession());
      await waitForGuestAsyncStorageSession();
      await guestAsyncStorage.setItem('concurrent-a', 'account');
      assert.equal(await guestAsyncStorage.getItem('concurrent-a'), 'account');
      const stale = bindOwnerKeyValueStorage(guestSession);
      await assert.rejects(() => stale.getItem('concurrent-a'), /sqlitepreview_stale_session/);

      const metro = readFileSync(join(mobileRoot, 'metro.config.js'), 'utf8');
      const shim = readFileSync(join(mobileRoot, 'lib/sqlitePreview/asyncHooksShim.ts'), 'utf8');
      const context = readFileSync(join(mobileRoot, 'lib/sqlitePreview/ownerSessionContext.ts'), 'utf8');
      assert.doesNotMatch(metro, /asyncHooksShim|node:async_hooks/);
      assert.match(shim, /sqlitepreview_async_context_forbidden/);
      assert.doesNotMatch(context, /async_hooks|AsyncLocalStorage/);
      const asyncStorage = readFileSync(join(mobileRoot, 'lib/sqlitePreview/guestAsyncStorage.ts'), 'utf8');
      assert.match(asyncStorage, /bindOwnerKeyValueStorage/);
      assert.doesNotMatch(asyncStorage, /AsyncLocalStorage/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      clearGuestAsyncStorageSession();
      await rm(world.root, { recursive: true, force: true });
    }
  });

  it('validates a legitimate account copy and refuses a foreign copy before admission', async () => {
    const world = await guestWorld();
    const owner = 'acct-333333333333';
    const accountPath = join(world.root, accountDatabaseName(owner));
    const account = NodeOpeningsSqlDatabase.open(accountPath);
    await createAccountSpace(account, owner, 'account-space-c');
    await account.close();
    const runtime = createNodeGenerationBackupRuntime();
    try {
      admitGuestAccessForTests(null);
      const identity = await runtime.validateSnapshot(accountPath, 'account-space-c', '1', owner);
      assert.equal(identity.owner, owner);
      assert.equal(identity.spaceId, 'account-space-c');
      await assert.rejects(
        () => runtime.validateSnapshot(accountPath, 'account-space-c', '1', 'guest'),
        /sqlitepreview_backup_identity_mismatch/,
      );
      await assert.rejects(
        () => runtime.validateSnapshot(world.guestPath, 'guest-space', '1', owner),
        /sqlitepreview_backup_identity_mismatch/,
      );
      const guest = await runtime.validateSnapshot(world.guestPath, 'guest-space', '1', 'guest');
      assert.equal(guest.owner, 'guest');
    } finally {
      await rm(world.root, { recursive: true, force: true });
    }
  });

  it('keeps Expo backup, coordinator opens, and the canonical SQLite path on the product adapters', async () => {
    const nativeBackup = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeBackupRuntime.ts'), 'utf8');
    const nativeRuntime = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeRuntime.ts'), 'utf8');
    const nativeSession = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeAccountSession.ts'), 'utf8');
    const access = readFileSync(join(mobileRoot, 'lib/sqlitePreview/guestAccess.ts'), 'utf8');
    const boot = readFileSync(join(mobileRoot, 'lib/sqlitePreview/boot.ts'), 'utf8');
    assert.match(nativeBackup, /backupAdmittedOwnerDatabase/);
    assert.doesNotMatch(nativeBackup, /instanceof ExpoSqlDatabase/);
    assert.doesNotMatch(nativeBackup, /admittedGuestSpace\(\)\?\.owner \?\? 'guest'/);
    assert.match(access, /export async function backupAdmittedOwnerDatabase/);
    assert.match(access, /backup\.call\(raw, dest\)/);
    assert.match(nativeRuntime, /openNativeSqlitePreviewCoordinatorDatabase/);
    const cleanup = nativeRuntime.slice(nativeRuntime.indexOf('export async function removeIncompleteAccountDatabase'));
    assert.match(cleanup, /canonicalDatabaseUri/);
    assert.doesNotMatch(cleanup.slice(0, cleanup.indexOf('async function openNamedDatabase')), /documentDirectory/);
    assert.match(nativeSession, /openNativeSqlitePreviewCoordinatorDatabase/);
    assert.match(nativeSession, /openNativeSqlitePreviewNamedDatabase/);
    assert.match(boot, /session\.spaceId/);
    assert.match(boot, /session\.generation/);
    assert.doesNotMatch(boot, /\?\? 'guest'/);

    const world = await guestWorld();
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await assert.rejects(() => backupAdmittedOwnerDatabase({}), /sqlitepreview_backup_online_unavailable/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await rm(world.root, { recursive: true, force: true });
    }
  });
});
