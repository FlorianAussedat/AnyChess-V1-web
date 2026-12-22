/**
 * SQLite Essai account isolation.
 * Fictional local accounts only. No Supabase, sync, or AsyncStorage fallback.
 */
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_OWNER } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  createSqlitePreviewAccount,
  readActiveOwnerSession,
  resumeSqlitePreviewOwnerTransition,
  signInSqlitePreviewAccount,
  signOutSqlitePreviewAccount,
  switchSqlitePreviewOwner,
  type AccountSessionDeps,
} from '../accountSession.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { publishGenerationBackup, restoreGenerationToActive } from '../generationBackup.ts';
import { admitGuestAccessForTests } from '../guestAccess.ts';
import { readNativeIdentity } from '../schemaGuard.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import {
  restoreGuestGenerationBackup,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function guestWorld() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-accounts-'));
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

  const sessionDb = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
  let openDb: NodeOpeningsSqlDatabase | null = null;
  const session: AccountSessionDeps = {
    sessionDb,
    async openOwnerDatabase(owner) {
      if (openDb) await openDb.close();
      const path = owner === SQLITE_PREVIEW_OWNER ? guestPath : join(root, accountDatabaseName(owner));
      openDb = NodeOpeningsSqlDatabase.open(path);
      return openDb;
    },
    async closeOwnerDatabase() {
      if (!openDb) return;
      await openDb.close();
      openDb = null;
    },
    async databaseExists(owner) {
      return exists(join(root, accountDatabaseName(owner)));
    },
    async removeIncompleteAccountFile(owner) {
      await rm(join(root, accountDatabaseName(owner)), { force: true });
    },
    async copyGuestFileToAccount(owner) {
      const live = NodeOpeningsSqlDatabase.open(guestPath);
      await live.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      await live.close();
      await copyFile(guestPath, join(root, accountDatabaseName(owner)));
    },
    async createSpaceId() {
      return `space-${ownerSafe()}`;
    },
  };
  return { root, guestPath, sessionDb, session, close: async () => {
    await session.closeOwnerDatabase();
    await sessionDb.close();
    await rm(root, { recursive: true, force: true });
  } };
}

function ownerSafe(): string {
  return Math.random().toString(16).slice(2, 10);
}

async function folderName(deps: AccountSessionDeps, owner: string): Promise<string | null> {
  const db = await deps.openOwnerDatabase(owner);
  const row = await db.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-essai'");
  await deps.closeOwnerDatabase();
  return row?.name ?? null;
}

describe('SQLite preview account isolation', { concurrency: false }, () => {
  it('creates an account, keeps guest data, and isolates a second account across restart', async () => {
    const world = await guestWorld();
    try {
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'alice@example.test',
        password: 'password-a',
        adoptGuest: false,
      });
      assert.match(created.account.ownerId, /^acct-/);
      assert.equal(await folderName(world.session, created.account.ownerId), null);
      assert.equal(await folderName(world.session, SQLITE_PREVIEW_OWNER), 'Dossier Essai');

      const opened = await world.session.openOwnerDatabase(created.account.ownerId);
      const identity = await readNativeIdentity(opened, created.account.ownerId);
      await opened.run(
        'INSERT INTO folders (id, name, side, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        ['folder-alice', 'Alice', 'white', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
      );
      await world.session.closeOwnerDatabase();

      await signOutSqlitePreviewAccount(world.session);
      const second = await createSqlitePreviewAccount(world.session, {
        email: 'bob@example.test',
        password: 'password-b',
        adoptGuest: false,
      });
      assert.notEqual(second.account.ownerId, created.account.ownerId);
      assert.equal(await folderName(world.session, second.account.ownerId), null);

      await signOutSqlitePreviewAccount(world.session);
      await signInSqlitePreviewAccount(world.session, 'alice@example.test', 'password-a');
      const session = await readActiveOwnerSession(world.session);
      assert.equal(session?.owner, created.account.ownerId);
      const alice = await world.session.openOwnerDatabase(created.account.ownerId);
      const aliceFolder = await alice.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-alice'");
      await world.session.closeOwnerDatabase();
      assert.equal(aliceFolder?.name, 'Alice');
      const bob = await world.session.openOwnerDatabase(second.account.ownerId);
      const leaked = await bob.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-alice'");
      await world.session.closeOwnerDatabase();
      assert.equal(leaked, null);

      await world.session.closeOwnerDatabase();
      const reopened = await world.session.openOwnerDatabase(created.account.ownerId);
      const again = await readNativeIdentity(reopened, created.account.ownerId);
      assert.equal(again.owner, created.account.ownerId);
      assert.equal(identity.spaceId, again.spaceId);
      await world.session.closeOwnerDatabase();

      assert.equal(await folderName(world.session, SQLITE_PREVIEW_OWNER), 'Dossier Essai');
    } finally {
      await world.close();
    }
  });

  it('adopts guest data only when the new account asks for it', async () => {
    const world = await guestWorld();
    try {
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'cara@example.test',
        password: 'password-c',
        adoptGuest: true,
      });
      assert.equal(await folderName(world.session, created.account.ownerId), 'Dossier Essai');
      const guest = NodeOpeningsSqlDatabase.open(world.guestPath);
      const row = await guest.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-essai'");
      const owner = await readNativeIdentity(guest, SQLITE_PREVIEW_OWNER);
      await guest.close();
      assert.equal(row?.name, 'Dossier Essai');
      assert.equal(owner.owner, SQLITE_PREVIEW_OWNER);
    } finally {
      await world.close();
    }
  });

  it('refuses a restore whose owner differs from the active owner', async () => {
    const world = await guestWorld();
    const backupRoot = join(world.root, 'backups');
    try {
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-space',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: world.guestPath,
        spaceId: 'guest-space',
        generation: '1',
        owner: 'guest',
        id: 'gen-guest',
      });
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'dana@example.test',
        password: 'password-d',
        adoptGuest: false,
      });
      const accountDb = await world.session.openOwnerDatabase(created.account.ownerId);
      const identity = await readNativeIdentity(accountDb, created.account.ownerId);
      await world.session.closeOwnerDatabase();
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: identity.spaceId,
        owner: created.account.ownerId,
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: true,
      });
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: backupRoot,
            backupId: 'gen-guest',
            activeDb: join(world.root, accountDatabaseName(created.account.ownerId)),
            expectedSpaceId: identity.spaceId,
            expectedGeneration: '1',
            expectedOwner: created.account.ownerId,
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_unexpected_owner|identity/,
      );
      const guest = NodeOpeningsSqlDatabase.open(world.guestPath);
      assert.equal((await readNativeIdentity(guest, 'guest')).owner, 'guest');
      await guest.close();
    } finally {
      admitGuestAccessForTests(null);
      setGuestBackupRuntimeForTests(null);
      await world.close();
    }
  });

  it('refuses a guest restore onto an adopted account that kept the guest space id', async () => {
    const world = await guestWorld();
    const backupRoot = join(world.root, 'backups');
    try {
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: 'guest-space',
        owner: 'guest',
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: world.guestPath,
        spaceId: 'guest-space',
        generation: '1',
        owner: 'guest',
        id: 'gen-guest',
      });
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'iris@example.test',
        password: 'password-i',
        adoptGuest: true,
      });
      const accountPath = join(world.root, accountDatabaseName(created.account.ownerId));
      const accountDb = await world.session.openOwnerDatabase(created.account.ownerId);
      const identity = await readNativeIdentity(accountDb, created.account.ownerId);
      await world.session.closeOwnerDatabase();
      assert.equal(identity.spaceId, 'guest-space');
      admitGuestAccessForTests({
        status: 'reopened',
        spaceId: identity.spaceId,
        owner: created.account.ownerId,
        origin: 'native_blank_v1',
        generation: '1',
        reason: null,
        empty: false,
      });
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: backupRoot,
            backupId: 'gen-guest',
            activeDb: accountPath,
            expectedSpaceId: identity.spaceId,
            expectedGeneration: '1',
            expectedOwner: created.account.ownerId,
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_restore_identity_mismatch/,
      );
      setGuestBackupRuntimeForTests({
        runtime: createNodeGenerationBackupRuntime(),
        root: backupRoot,
        activeDb: accountPath,
      });
      await assert.rejects(
        () => restoreGuestGenerationBackup('gen-guest'),
        /sqlitepreview_restore_owner_mismatch|sqlitepreview_backup_identity_mismatch/,
      );
      const account = NodeOpeningsSqlDatabase.open(accountPath);
      assert.equal((await readNativeIdentity(account, created.account.ownerId)).owner, created.account.ownerId);
      await account.close();
      const guest = NodeOpeningsSqlDatabase.open(world.guestPath);
      assert.equal((await readNativeIdentity(guest, 'guest')).owner, 'guest');
      await guest.close();
    } finally {
      admitGuestAccessForTests(null);
      setGuestBackupRuntimeForTests(null);
      await world.close();
    }
  });

  it('resumes an interrupted sign-in without deleting either owner file', async () => {
    const world = await guestWorld();
    try {
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'erin@example.test',
        password: 'password-e',
        adoptGuest: false,
      });
      await signOutSqlitePreviewAccount(world.session);
      await assert.rejects(
        () =>
          signInSqlitePreviewAccount(world.session, 'erin@example.test', 'password-e', {
            afterClose: () => {
              throw new Error('interrupted');
            },
          }),
        /interrupted/,
      );
      const resumed = await resumeSqlitePreviewOwnerTransition(world.session);
      assert.equal(resumed?.owner, created.account.ownerId);
      assert.equal(await exists(world.guestPath), true);
      assert.equal(await exists(join(world.root, accountDatabaseName(created.account.ownerId))), true);
      assert.equal(await folderName(world.session, SQLITE_PREVIEW_OWNER), 'Dossier Essai');
    } finally {
      await world.close();
    }
  });

  it('resumes an interrupted sign-out and an interrupted switch without deleting owner files', async () => {
    const world = await guestWorld();
    try {
      const alice = await createSqlitePreviewAccount(world.session, {
        email: 'gina@example.test',
        password: 'password-g',
        adoptGuest: false,
      });
      await assert.rejects(
        () =>
          signOutSqlitePreviewAccount(world.session, {
            afterIntent: () => {
              throw new Error('interrupted-logout');
            },
          }),
        /interrupted-logout/,
      );
      const afterLogout = await resumeSqlitePreviewOwnerTransition(world.session);
      assert.equal(afterLogout?.owner, SQLITE_PREVIEW_OWNER);
      const bob = await createSqlitePreviewAccount(world.session, {
        email: 'hank@example.test',
        password: 'password-h',
        adoptGuest: false,
      });
      await assert.rejects(
        () =>
          switchSqlitePreviewOwner(world.session, alice.account.ownerId, {
            afterClose: () => {
              throw new Error('interrupted-switch');
            },
          }),
        /interrupted-switch/,
      );
      const afterSwitch = await resumeSqlitePreviewOwnerTransition(world.session);
      assert.equal(afterSwitch?.owner, alice.account.ownerId);
      assert.equal(await exists(world.guestPath), true);
      assert.equal(await exists(join(world.root, accountDatabaseName(alice.account.ownerId))), true);
      assert.equal(await exists(join(world.root, accountDatabaseName(bob.account.ownerId))), true);
    } finally {
      await world.close();
    }
  });

  it('keeps account use offline and rejects a wrong password without switching owner', async () => {
    const world = await guestWorld();
    try {
      await createSqlitePreviewAccount(world.session, {
        email: 'finn@example.test',
        password: 'password-f',
        adoptGuest: false,
      });
      await signOutSqlitePreviewAccount(world.session);
      await assert.rejects(
        () => signInSqlitePreviewAccount(world.session, 'finn@example.test', 'wrong-password'),
        /sqlitepreview_account_password/,
      );
      const session = await readActiveOwnerSession(world.session);
      assert.equal(session?.owner, SQLITE_PREVIEW_OWNER);
      await switchSqlitePreviewOwner(world.session, SQLITE_PREVIEW_OWNER);
      assert.equal(await folderName(world.session, SQLITE_PREVIEW_OWNER), 'Dossier Essai');
    } finally {
      await world.close();
    }
  });

  it('keeps account backup roots and owner reload separate from guest restore navigation', () => {
    const nativeBackup = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeBackupRuntime.ts'), 'utf8');
    const nativeSession = readFileSync(join(mobileRoot, 'lib/sqlitePreview/nativeAccountSession.ts'), 'utf8');
    const reload = readFileSync(join(mobileRoot, 'lib/sqlitePreview/reloadGuestStoresAfterRestore.ts'), 'utf8');
    const boot = readFileSync(join(mobileRoot, 'lib/sqlitePreview/boot.ts'), 'utf8');
    assert.match(nativeBackup, /backups\/accounts|accounts', owner/);
    assert.match(nativeBackup, /resumeSqlitePreviewOwnerBackupState/);
    assert.match(boot, /resumeSqlitePreviewOwnerBackupState/);
    assert.match(nativeSession, /reloadGuestStoresAfterOwnerChange/);
    assert.doesNotMatch(nativeSession, /reloadGuestStoresAfterRestore\(/);
    assert.match(reload, /export async function reloadGuestStoresAfterOwnerChange/);
    assert.doesNotMatch(
      reload.slice(reload.indexOf('reloadGuestStoresAfterOwnerChange')),
      /rememberGuestRestoreRoute/,
    );
    assert.doesNotMatch(nativeSession, /from ['"].*AsyncStorage|from ['"].*supabase/i);
  });
});
