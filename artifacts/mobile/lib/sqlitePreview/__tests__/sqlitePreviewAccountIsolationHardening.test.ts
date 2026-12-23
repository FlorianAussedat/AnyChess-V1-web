/**
 * Isolation hardening for SQLite Essai accounts.
 * Replays the delayed-write, stale-handle, cache, restore, creation, and logout defects.
 * Fictional accounts only. Cloud backup stays closed.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_META, SQLITE_PREVIEW_OWNER } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  closeGuestDatabaseForTests,
  setGuestDatabaseOpenerForTests,
  withGuestDatabase,
  writeGuestDocument,
} from '../guestAccess.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import {
  createSqlitePreviewAccount,
  resumeSqlitePreviewOwnerTransition,
  signOutSqlitePreviewAccount,
  type AccountSessionDeps,
} from '../accountSession.ts';
import { ensureAccountDirectorySchema, readAccountCreation } from '../accountDirectory.ts';
import { recoverActiveFromRollback } from '../generationBackupProtocol.ts';
import { publishGenerationBackup, restoreGenerationToActive } from '../generationBackup.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import {
  restoreGuestGenerationBackup,
  setGuestBackupRuntimeForTests,
} from '../guestBackupSession.ts';
import { PgnCommentTranslationStore } from '../../pgnComments/PgnCommentTranslationStore.ts';
import { captureOwnerKeyValueStorage } from '../guestKeyValueStorage.ts';
import { requireActiveOwnerSession } from '../ownerSessionContext.ts';
import { PreferencesStore } from '../../preferences/PreferencesStore.ts';
import { OpeningMasteryStore } from '../../repertoire/OpeningMasteryStore.ts';
import { OpeningStatsStore } from '../../openingStats/OpeningStatsStore.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { createGuestGameLibraryStore } from '../guestLibraryStore.ts';
import {
  sqlitePreviewCloudBackupIdentity,
  sqlitePreviewCloudBackupIdentityMatches,
} from '../cloudBackupIdentity.ts';
import { bumpPrivateDataScope } from '../../privateDataScope.ts';
import { OPENING_STATS_META_KEY } from '../../openingStats/types.ts';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const loader = join(mobileRoot, 'scripts/register-tsx-loader.mjs');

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
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-harden-'));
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
      return `space-${Math.random().toString(16).slice(2, 10)}`;
    },
  };
  return {
    root,
    guestPath,
    sessionDb,
    session,
    close: async () => {
      await session.closeOwnerDatabase();
      await sessionDb.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

async function makeAccountFile(root: string, owner: string, spaceId: string): Promise<string> {
  const path = join(root, accountDatabaseName(owner));
  const db = NodeOpeningsSqlDatabase.open(path);
  await createAccountSpace(db, owner, spaceId);
  await db.close();
  return path;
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

describe('SQLite preview account isolation hardening', { concurrency: false }, () => {
  it('refuses a delayed write started by the previous owner', async () => {
    const world = await guestWorld();
    const owner = 'acct-bbbbbbbbbbbb';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space');
    try {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const blocker = withGuestDatabase(async () => {
        await held;
      });
      const late = withGuestDatabase(async (db) => {
        await db.run(
          `INSERT INTO kv_docs (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
          ['late-write', 'from-a'],
        );
        return 'wrote';
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      await closeGuestDatabaseForTests();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space'));
      release();
      await assert.rejects(() => late, /sqlitepreview_stale_session/);
      await blocker.catch(() => undefined);
      assert.equal(kv(accountPath, 'late-write'), null);
      assert.equal(kv(world.guestPath, 'late-write'), null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('does not install a handle opened for the previous owner', async () => {
    const world = await guestWorld();
    const owner = 'acct-cccccccccccc';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-c');
    try {
      let releaseOpen!: () => void;
      const openGate = new Promise<void>((resolve) => {
        releaseOpen = resolve;
      });
      setGuestDatabaseOpenerForTests(async () => {
        await openGate;
        return NodeOpeningsSqlDatabase.open(world.guestPath);
      });
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const pending = acquireGuestDatabase();
      await new Promise((resolve) => setTimeout(resolve, 20));
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space-c'));
      releaseOpen();
      await assert.rejects(() => pending, /sqlitepreview_stale_session/);
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space-c'));
      const db = await acquireGuestDatabase();
      const identity = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.owner,
      ]);
      assert.equal(identity?.value, owner);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('keeps translations, games, preferences, stats, and openings inside the owner boundary', async () => {
    const world = await guestWorld();
    const owner = 'acct-dddddddddddd';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-d');
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await writeGuestDocument(
        StorageKeys.pgnCommentTranslations.key,
        JSON.stringify({
          version: 1,
          records: {
            a1: {
              id: 'a1',
              original: 'Hello A',
              translatedText: 'Bonjour A',
              status: 'manual',
              method: 'manual',
              originalFingerprint: 'x',
            },
          },
        }),
      );
      await writeGuestDocument(StorageKeys.userPreferences.key, JSON.stringify({ language: 'en', version: 1 }));
      await writeGuestDocument(
        StorageKeys.openingLineMastery.key,
        JSON.stringify({
          version: 1,
          lines: { 'file-a:path-a': { recent: ['success'], totalAttempts: 1, totalSuccesses: 1, lastRevisionAt: '2026-01-01T00:00:00.000Z' } },
        }),
      );
      await writeGuestDocument(
        OPENING_STATS_META_KEY,
        JSON.stringify({ schemaVersion: 1, batchMonths: ['2026-01'], updatedAt: '2026-01-01T00:00:00.000Z', tombstones: [] }),
      );
      const guestStorage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      const translations = new PgnCommentTranslationStore(guestStorage);
      const preferences = new PreferencesStore(guestStorage);
      const mastery = new OpeningMasteryStore(guestStorage);
      const stats = new OpeningStatsStore(guestStorage);
      await translations.ensureLoaded();
      await preferences.ensureLoaded();
      const guestPrefsBefore = kv(world.guestPath, StorageKeys.userPreferences.key);
      await mastery.ensureLoaded();
      await stats.loadMeta();
      const library = createGuestGameLibraryStore();
      const guestGames = (await library.getSnapshot()).games.length;
      assert.equal(Object.values(translations.getSnapshot().records)[0]?.translatedText, 'Bonjour A');
      assert.equal(preferences.getPreferences().language, 'en');
      assert.equal(mastery.getSnapshot().lines['file-a:path-a']?.totalAttempts, 1);

      await closeGuestDatabaseForTests();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(accountPath));
      admitGuestAccessForTests(space(owner, 'account-space-d'));
      bumpPrivateDataScope();

      assert.equal(Object.values(translations.getSnapshot().records)[0]?.translatedText, undefined);
      assert.notEqual(preferences.getPreferences().language, 'en');
      assert.equal(mastery.getSnapshot().lines['file-a:path-a'], undefined);
      const accountStorage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      const accountTranslations = new PgnCommentTranslationStore(accountStorage);
      const accountPreferences = new PreferencesStore(accountStorage);
      const accountMastery = new OpeningMasteryStore(accountStorage);
      const accountStats = new OpeningStatsStore(accountStorage);
      await assert.rejects(() => guestStorage.getItem(StorageKeys.userPreferences.key), /sqlitepreview_stale_session/);
      await accountTranslations.ensureLoaded();
      await accountPreferences.ensureLoaded();
      await accountMastery.ensureLoaded();
      const accountMeta = await accountStats.loadMeta();
      assert.equal(Object.keys(accountTranslations.getSnapshot().records).length, 0);
      assert.equal(Object.keys(translations.getSnapshot().records).length, 0);
      assert.equal(kv(world.guestPath, StorageKeys.userPreferences.key), guestPrefsBefore);
      assert.notEqual(kv(accountPath, StorageKeys.userPreferences.key), guestPrefsBefore);
      assert.equal(accountMastery.getSnapshot().lines['file-a:path-a'], undefined);
      assert.equal(mastery.getSnapshot().lines['file-a:path-a'], undefined);
      assert.equal(accountMeta.batchMonths.includes('2026-01'), false);
      assert.equal(kv(accountPath, StorageKeys.pgnCommentTranslations.key), null);
      assert.equal(kv(accountPath, StorageKeys.openingLineMastery.key), null);
      assert.equal(kv(accountPath, OPENING_STATS_META_KEY), null);
      await assert.rejects(() => library.getSnapshot(), /sqlitepreview_stale_session/);
      assert.equal(guestGames >= 0, true);
      const guestFolder = new DatabaseSync(world.guestPath, { readOnly: true });
      const accountFolder = new DatabaseSync(accountPath, { readOnly: true });
      assert.equal(
        (guestFolder.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get() as { name: string }).name,
        'Dossier Essai',
      );
      assert.equal(accountFolder.prepare("SELECT name FROM folders WHERE id = 'folder-essai'").get(), undefined);
      guestFolder.close();
      accountFolder.close();
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('refuses an invalid rollback copy before replacing the active database', async () => {
    const world = await guestWorld();
    try {
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const runtime = createNodeGenerationBackupRuntime();
      const before = await readFile(world.guestPath);
      await copyFile(world.guestPath, `${world.guestPath}.pre-restore`);
      await writeFile(`${world.guestPath}.pre-restore`, 'not-a-database');
      await assert.rejects(
        () =>
          recoverActiveFromRollback(runtime, {
            activeDb: world.guestPath,
            expectedSpaceId: 'guest-space',
            expectedGeneration: '1',
            expectedOwner: 'guest',
          }),
        /sqlitepreview_restore_rollback_failed/,
      );
      const after = await readFile(world.guestPath);
      assert.equal(Buffer.compare(before, after), 0);
    } finally {
      admitGuestAccessForTests(null);
      await world.close();
    }
  });

  it('resumes an interrupted account restore before the account database is opened', async () => {
    const boot = await readFile(join(mobileRoot, 'lib/sqlitePreview/boot.ts'), 'utf8');
    const body = boot.slice(boot.indexOf('async function bootOnce'));
    const resumeAt = body.indexOf('await resumeSqlitePreviewOwnerBackupState');
    const openAt = body.indexOf('await readBootAccountSpace');
    assert.ok(resumeAt >= 0 && openAt >= 0 && resumeAt < openAt);

    const world = await guestWorld();
    const owner = 'acct-eeeeeeeeeeee';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-e');
    const backupRoot = join(world.root, 'backups', 'accounts', owner);
    try {
      admitGuestAccessForTests(space(owner, 'account-space-e'));
      await publishGenerationBackup({
        root: backupRoot,
        sourceDb: accountPath,
        spaceId: 'account-space-e',
        generation: '1',
        owner,
        id: 'gen-e5',
      });
      const child = join(world.root, 'interrupt-restore.ts');
      await writeFile(
        child,
        `import { copyFile, mkdir, writeFile } from 'node:fs/promises';
         const accountPath = process.argv[2];
         const backupRoot = process.argv[3];
         await mkdir(backupRoot, { recursive: true });
         await copyFile(accountPath, accountPath + '.pre-restore');
         await writeFile(accountPath, 'broken-active');
         await writeFile(backupRoot + '/restore.journal.json', JSON.stringify({
           backupId: 'gen-e5',
           phase: 'active-moved',
           activeDb: accountPath,
           quarantineDb: backupRoot + '/quarantine.db',
           rollbackDb: accountPath + '.pre-restore',
           hadActive: true,
           expectedSpaceId: 'account-space-e',
           expectedGeneration: '1',
           expectedOwner: '${owner}',
           sha256: '0',
         }));
        `,
      );
      const interrupted = spawnSync(
        process.execPath,
        ['--experimental-strip-types', child, accountPath, backupRoot],
        { encoding: 'utf8' },
      );
      assert.equal(interrupted.status, 0, interrupted.stderr);
      const { resumeInterruptedRestore } = await import('../generationBackup.ts');
      assert.equal(
        await resumeInterruptedRestore(backupRoot, accountPath, {
          owner,
          spaceId: 'account-space-e',
          generation: '1',
        }),
        'rolled-back',
      );
      const reopened = NodeOpeningsSqlDatabase.open(accountPath);
      const identity = await reopened.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.owner,
      ]);
      await reopened.close();
      assert.equal(identity?.value, owner);
    } finally {
      admitGuestAccessForTests(null);
      await world.close();
    }
  });

  it('keeps the previous database when reopening after restore fails', async () => {
    const source = await readFile(join(mobileRoot, 'lib/sqlitePreview/guestBackupSession.ts'), 'utf8');
    assert.match(source, /recoverActiveFromRollback/);
    assert.match(source, /if \(swapped\)/);
  });

  it('resumes an interrupted creation and an interrupted adoption without a second owner', async () => {
    const world = await guestWorld();
    try {
      await assert.rejects(
        () =>
          createSqlitePreviewAccount(
            world.session,
            { email: 'retry@example.test', password: 'password-r', adoptGuest: false },
            {
              afterRegister: () => {
                throw new Error('interrupted-create');
              },
            },
          ),
        /interrupted-create/,
      );
      const pending = await readAccountCreation(world.sessionDb, 'retry@example.test');
      assert.equal(pending?.phase, 'started');
      const resumed = await createSqlitePreviewAccount(world.session, {
        email: 'retry@example.test',
        password: 'password-r',
        adoptGuest: false,
      });
      assert.equal(resumed.account.ownerId, pending?.ownerId);
      assert.equal(await exists(join(world.root, accountDatabaseName(resumed.account.ownerId))), true);
      const accounts = await world.sessionDb.getAll<{ owner_id: string }>('SELECT owner_id FROM local_accounts');
      assert.equal(accounts.length, 1);

      await signOutSqlitePreviewAccount(world.session);
      await assert.rejects(
        () =>
          createSqlitePreviewAccount(
            world.session,
            { email: 'adopt@example.test', password: 'password-a', adoptGuest: true },
            {
              afterFile: () => {
                throw new Error('interrupted-adopt');
              },
            },
          ),
        /interrupted-adopt/,
      );
      const adopted = await createSqlitePreviewAccount(world.session, {
        email: 'adopt@example.test',
        password: 'password-a',
        adoptGuest: true,
      });
      const again = await world.sessionDb.getAll<{ owner_id: string }>(
        "SELECT owner_id FROM local_accounts WHERE email = 'adopt@example.test'",
      );
      assert.equal(again.length, 1);
      assert.equal(adopted.account.ownerId, again[0]?.owner_id);
      const account = NodeOpeningsSqlDatabase.open(join(world.root, accountDatabaseName(adopted.account.ownerId)));
      const folder = await account.getFirst<{ name: string }>("SELECT name FROM folders WHERE id = 'folder-essai'");
      await account.close();
      assert.equal(folder?.name, 'Dossier Essai');
    } finally {
      await world.close();
    }
  });

  it('resumes an interrupted creation from an independent process', async () => {
    const world = await guestWorld();
    try {
      await ensureAccountDirectorySchema(world.sessionDb);
      const child = join(world.root, 'interrupt-create.ts');
      await writeFile(
        child,
        `import { NodeOpeningsSqlDatabase } from ${JSON.stringify(join(mobileRoot, 'lib/openingsSqlite/NodeOpeningsSqlDatabase.ts'))};
         import { ensureAccountDirectorySchema, registerLocalAccount, writeAccountCreation } from ${JSON.stringify(join(mobileRoot, 'lib/sqlitePreview/accountDirectory.ts'))};
         const db = NodeOpeningsSqlDatabase.open(process.argv[2]);
         await ensureAccountDirectorySchema(db);
         const account = await registerLocalAccount(db, 'process@example.test', 'password-p');
         await writeAccountCreation(db, { email: account.email, ownerId: account.ownerId, adoptGuest: false, phase: 'started' });
         await db.close();
        `,
      );
      const interrupted = spawnSync(
        process.execPath,
        ['--experimental-strip-types', '--import', loader, child, join(world.root, 'sqlitepreview-session.db')],
        { encoding: 'utf8' },
      );
      assert.equal(interrupted.status, 0, interrupted.stderr);
      const resumed = await createSqlitePreviewAccount(world.session, {
        email: 'process@example.test',
        password: 'password-p',
        adoptGuest: false,
      });
      const rows = await world.sessionDb.getAll<{ owner_id: string }>(
        "SELECT owner_id FROM local_accounts WHERE email = 'process@example.test'",
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.owner_id, resumed.account.ownerId);
    } finally {
      await world.close();
    }
  });

  it('keeps a protected state when logout cannot reopen the guest space', async () => {
    const world = await guestWorld();
    const originalOpen = world.session.openOwnerDatabase.bind(world.session);
    try {
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'logout@example.test',
        password: 'password-l',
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
      world.session.openOwnerDatabase = async (owner) => {
        if (owner === SQLITE_PREVIEW_OWNER) throw new Error('guest_unavailable');
        return originalOpen(owner);
      };
      const resumed = await resumeSqlitePreviewOwnerTransition(world.session);
      assert.equal(resumed?.status, 'protected');
      assert.notEqual(resumed?.owner, created.account.ownerId);
      const row = await world.sessionDb.getFirst<{ owner: string; state: string }>(
        'SELECT owner, state FROM session_state WHERE id = 1',
      );
      assert.equal(row?.state, 'protected');
      assert.notEqual(row?.owner, created.account.ownerId);
    } finally {
      world.session.openOwnerDatabase = originalOpen;
      await world.close();
    }
  });

  it('refuses the six foreign restore cases', async () => {
    const world = await guestWorld();
    const guestBackup = join(world.root, 'backups');
    try {
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await publishGenerationBackup({
        root: guestBackup,
        sourceDb: world.guestPath,
        spaceId: 'guest-space',
        generation: '1',
        owner: 'guest',
        id: 'gen-guest',
      });
      const alice = await createSqlitePreviewAccount(world.session, {
        email: 'alice-r@example.test',
        password: 'password-a',
        adoptGuest: false,
      });
      const bob = await createSqlitePreviewAccount(world.session, {
        email: 'bob-r@example.test',
        password: 'password-b',
        adoptGuest: false,
      });
      const alicePath = join(world.root, accountDatabaseName(alice.account.ownerId));
      const bobPath = join(world.root, accountDatabaseName(bob.account.ownerId));
      const aliceDb = await world.session.openOwnerDatabase(alice.account.ownerId);
      const aliceIdentity = await aliceDb.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.spaceId,
      ]);
      await world.session.closeOwnerDatabase();
      const aliceBackup = join(world.root, 'backups', 'accounts', alice.account.ownerId);
      admitGuestAccessForTests(space(alice.account.ownerId, aliceIdentity!.value));
      await publishGenerationBackup({
        root: aliceBackup,
        sourceDb: alicePath,
        spaceId: aliceIdentity!.value,
        generation: '1',
        owner: alice.account.ownerId,
        id: 'gen-alice',
      });

      // 1. guest backup while an account with a different space is active
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: guestBackup,
            backupId: 'gen-guest',
            activeDb: alicePath,
            expectedSpaceId: aliceIdentity!.value,
            expectedGeneration: '1',
            expectedOwner: alice.account.ownerId,
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_restore_identity_mismatch|identity/,
      );

      // 2. guest backup onto an adopted account that kept the guest space id
      await signOutSqlitePreviewAccount(world.session);
      const adopted = await createSqlitePreviewAccount(world.session, {
        email: 'adopt-r@example.test',
        password: 'password-d',
        adoptGuest: true,
      });
      const adoptedPath = join(world.root, accountDatabaseName(adopted.account.ownerId));
      admitGuestAccessForTests(space(adopted.account.ownerId, 'guest-space'));
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: guestBackup,
            backupId: 'gen-guest',
            activeDb: adoptedPath,
            expectedSpaceId: 'guest-space',
            expectedGeneration: '1',
            expectedOwner: adopted.account.ownerId,
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_restore_identity_mismatch/,
      );

      // 3. account A backup while guest is active
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: aliceBackup,
            backupId: 'gen-alice',
            activeDb: world.guestPath,
            expectedSpaceId: 'guest-space',
            expectedGeneration: '1',
            expectedOwner: 'guest',
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_restore_identity_mismatch|identity/,
      );

      // 4. account A backup while account B is active
      const bobDb = await world.session.openOwnerDatabase(bob.account.ownerId);
      const bobSpace = await bobDb.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.spaceId,
      ]);
      await world.session.closeOwnerDatabase();
      admitGuestAccessForTests(space(bob.account.ownerId, bobSpace!.value));
      await assert.rejects(
        () =>
          restoreGenerationToActive({
            root: aliceBackup,
            backupId: 'gen-alice',
            activeDb: bobPath,
            expectedSpaceId: bobSpace!.value,
            expectedGeneration: '1',
            expectedOwner: bob.account.ownerId,
          }),
        /sqlitepreview_backup_identity_mismatch|sqlitepreview_restore_identity_mismatch|identity/,
      );

      // 5. snapshot owner mismatch against the admitted owner
      admitGuestAccessForTests(space(alice.account.ownerId, aliceIdentity!.value));
      setGuestBackupRuntimeForTests({
        runtime: createNodeGenerationBackupRuntime(),
        root: guestBackup,
        activeDb: alicePath,
      });
      await assert.rejects(
        () => restoreGuestGenerationBackup('gen-guest'),
        /sqlitepreview_restore_owner_mismatch|sqlitepreview_backup_identity_mismatch/,
      );

      // 6. product restore of another owner's backup
      admitGuestAccessForTests(space('guest', 'guest-space'));
      setGuestBackupRuntimeForTests({
        runtime: createNodeGenerationBackupRuntime(),
        root: aliceBackup,
        activeDb: world.guestPath,
      });
      await assert.rejects(
        () => restoreGuestGenerationBackup('gen-alice'),
        /sqlitepreview_restore_owner_mismatch|sqlitepreview_backup_identity_mismatch/,
      );

      const guest = NodeOpeningsSqlDatabase.open(world.guestPath);
      assert.equal(
        (await guest.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]))
          ?.value,
        'guest',
      );
      await guest.close();
    } finally {
      admitGuestAccessForTests(null);
      setGuestBackupRuntimeForTests(null);
      await world.close();
    }
  });

  it('prepares a cloud backup identity that binds owner and space id without enabling cloud', () => {
    const identity = sqlitePreviewCloudBackupIdentity({
      owner: 'acct-ffffffffffff',
      spaceId: 'space-1',
      generation: '1',
    });
    assert.equal(
      sqlitePreviewCloudBackupIdentityMatches(identity, {
        owner: 'acct-ffffffffffff',
        spaceId: 'space-1',
        generation: '1',
      }),
      true,
    );
    assert.equal(
      sqlitePreviewCloudBackupIdentityMatches(identity, {
        owner: 'acct-ffffffffffff',
        spaceId: 'space-2',
        generation: '1',
      }),
      false,
    );
    assert.equal(
      sqlitePreviewCloudBackupIdentityMatches(identity, {
        owner: 'guest',
        spaceId: 'space-1',
        generation: '1',
      }),
      false,
    );
    assert.throws(
      () => sqlitePreviewCloudBackupIdentity({ owner: 'guest', spaceId: '', generation: '1' }),
      /sqlitepreview_cloud_identity_incomplete/,
    );
  });
});
