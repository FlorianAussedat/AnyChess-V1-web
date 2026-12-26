/**
 * Structural owner-session isolation for SQLite Essai.
 * Replays the second counter-audit gaps and covers unknown stores, stale references,
 * multi-step operations, concurrent opens, and repeated owner changes.
 */
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_META, SQLITE_PREVIEW_OWNER } from '../constants.ts';
import { writeSyntheticGuestBusiness } from '../guestBusiness.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  acquireGuestDatabase,
  admitGuestAccessForTests,
  beginSqlitePreviewOwnerTransition,
  closeGuestDatabaseForTests,
  endSqlitePreviewOwnerTransition,
  setGuestDatabaseOpenerForTests,
  withGuestDatabase,
} from '../guestAccess.ts';
import { createAccountSpace } from '../accountSpace.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { captureOwnerKeyValueStorage } from '../guestKeyValueStorage.ts';
import {
  bindOwnerSessionHandle,
  publishOwnerSession,
  requireActiveOwnerSession,
  resetOwnerSessionForTests,
  retiredOwnerSessionCountForTests,
  runInOwnerSession,
} from '../ownerSessionContext.ts';
import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { getFavoriteIds, toggleFavorite, clearFavoritesCache } from '../../defendDraw/favoritesStore.ts';
import { sessionAnalysisStore } from '../../analysis/sessionAnalysisStore.ts';
import { resumeInterruptedRestore } from '../generationBackupProtocol.ts';
import { createNodeGenerationBackupRuntime } from '../nodeBackupRuntime.ts';
import {
  createSqlitePreviewAccount,
  signOutSqlitePreviewAccount,
  type AccountSessionDeps,
} from '../accountSession.ts';
import {
  ensureAccountDirectorySchema,
  readAccountCreation,
  registerLocalAccount,
} from '../accountDirectory.ts';
import { privateCacheMatches, privateDataScope, privateSessionReadable } from '../../privateDataScope.ts';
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

async function guestWorld() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-structure-'));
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

async function switchAdmission(path: string, owner: string, spaceId: string): Promise<void> {
  const { bindSqlitePreviewDatabaseOpener } = await import('../guestAccess.ts');
  await closeGuestDatabaseForTests();
  bindSqlitePreviewDatabaseOpener(async () => NodeOpeningsSqlDatabase.open(path));
  admitGuestAccessForTests(space(owner, spaceId));
}

describe('SQLite preview structural session isolation', { concurrency: false }, () => {
  it('keeps a multi-step operation on its initial owner context', async () => {
    const world = await guestWorld();
    const owner = 'acct-aaaaaaaaaaaa';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space');
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await captureOwnerKeyValueStorage(requireActiveOwnerSession()).setItem('step', 'from-a');
      await assert.rejects(
        () =>
          runInOwnerSession(async (context) => {
            const storage = captureOwnerKeyValueStorage(context);
            const read = await storage.getItem('step');
            assert.equal(read, 'from-a');
            await switchAdmission(accountPath, owner, 'account-space');
            await storage.setItem('step-continued', read ?? '');
          }),
        /sqlitepreview_stale_session/,
      );
      assert.equal(kv(accountPath, 'step-continued'), null);
      assert.equal(kv(world.guestPath, 'step-continued'), null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('invalidates a retained database handle and a captured storage reference', async () => {
    const world = await guestWorld();
    const owner = 'acct-bbbbbbbbbbbb';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-b');
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const handle = await acquireGuestDatabase();
      const captured = captureOwnerKeyValueStorage();
      await captured.setItem('bound', 'from-a');
      await switchAdmission(accountPath, owner, 'account-space-b');
      assert.equal(handle.usable, false);
      await assert.rejects(
        () =>
          handle.run(
            `INSERT INTO kv_docs (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            ['stale-handle', 'from-a'],
          ),
        /sqlitepreview_stale_session/,
      );
      await assert.rejects(() => captured.getItem('bound'), /sqlitepreview_stale_session/);
      await assert.rejects(() => captured.setItem('bound', 'from-a'), /sqlitepreview_stale_session/);
      assert.equal(kv(world.guestPath, 'stale-handle'), null);
      assert.equal(kv(accountPath, 'bound'), null);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('does not return favorites or session analysis from the previous owner', async () => {
    const world = await guestWorld();
    const owner = 'acct-cccccccccccc';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-c');
    try {
      clearFavoritesCache();
      sessionAnalysisStore.reset();
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await toggleFavorite('pos-a');
      sessionAnalysisStore.upsertGame({
        gameId: 'game-a',
        fingerprint: 'fp-a',
        profileId: 'normal',
        gameNodes: {},
        mainLineNodeIds: [],
        variantNodeIds: [],
        mainLineComplete: false,
        variantsComplete: false,
        complete: false,
        updatedAt: 1,
      });
      assert.deepEqual(await getFavoriteIds(), ['pos-a']);
      assert.equal(sessionAnalysisStore.getGame('game-a', 'fp-a', 'normal')?.gameId, 'game-a');
      await switchAdmission(accountPath, owner, 'account-space-c');
      assert.deepEqual(await getFavoriteIds(), []);
      assert.equal(sessionAnalysisStore.getGame('game-a', 'fp-a', 'normal'), null);
    } finally {
      clearFavoritesCache();
      sessionAnalysisStore.reset();
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('protects a future store that only uses the session cache contract', async () => {
    const world = await guestWorld();
    const owner = 'acct-dddddddddddd';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-d');
    let cache: string | null = null;
    let cacheScope = -1;
    const readUnknown = async () => {
      const scope = privateDataScope();
      if (cache && cacheScope === scope && privateCacheMatches(scope)) return cache;
      const value = await captureOwnerKeyValueStorage(requireActiveOwnerSession()).getItem('future-store');
      if (!privateCacheMatches(scope)) return null;
      cache = value;
      cacheScope = scope;
      return cache;
    };
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await captureOwnerKeyValueStorage(requireActiveOwnerSession()).setItem('future-store', 'guest-only');
      assert.equal(await readUnknown(), 'guest-only');
      await switchAdmission(accountPath, owner, 'account-space-d');
      assert.equal(await readUnknown(), null);
      assert.equal(kv(accountPath, 'future-store'), null);
      const source = readFileSync(join(mobileRoot, 'lib/sqlitePreview/reloadGuestStoresAfterRestore.ts'), 'utf8');
      assert.doesNotMatch(source, /future-store/);
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('shares one connection across concurrent opens and survives repeated owner changes', async () => {
    const world = await guestWorld();
    const owner = 'acct-eeeeeeeeeeee';
    const accountPath = await makeAccountFile(world.root, owner, 'account-space-e');
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const [first, second] = await Promise.all([acquireGuestDatabase(), acquireGuestDatabase()]);
      const ownerA = await first.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.owner,
      ]);
      const ownerB = await second.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.owner,
      ]);
      assert.equal(ownerA?.value, 'guest');
      assert.equal(ownerB?.value, 'guest');
      for (let index = 0; index < 3; index += 1) {
        const stale = await acquireGuestDatabase();
        await switchAdmission(accountPath, owner, 'account-space-e');
        await assert.rejects(() => stale.getFirst('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]), /sqlitepreview_stale_session/);
        const current = await acquireGuestDatabase();
        assert.equal(
          (await current.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]))
            ?.value,
          owner,
        );
        await switchAdmission(world.guestPath, 'guest', 'guest-space');
        await assert.rejects(() => current.getFirst('SELECT 1'), /sqlitepreview_stale_session/);
      }
    } finally {
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('refuses a foreign rollback copy during resumeInterruptedRestore', async () => {
    const world = await guestWorld();
    try {
      admitGuestAccessForTests(space('guest', 'guest-space'));
      const runtime = createNodeGenerationBackupRuntime();
      const backupRoot = join(world.root, 'backups');
      const before = await readFile(world.guestPath);
      const foreign = join(world.root, 'foreign.db');
      const foreignDb = NodeOpeningsSqlDatabase.open(foreign);
      await createAccountSpace(foreignDb, 'acct-ffffffffffff', 'foreign-space');
      await foreignDb.close();
      await copyFile(foreign, `${world.guestPath}.pre-restore`);
      const { mkdir } = await import('node:fs/promises');
      await mkdir(backupRoot, { recursive: true });
      await writeFile(
        join(backupRoot, 'restore.journal.json'),
        JSON.stringify({
          backupId: 'gen-x',
          phase: 'active-moved',
          activeDb: world.guestPath,
          quarantineDb: join(backupRoot, 'quarantine.db'),
          rollbackDb: `${world.guestPath}.pre-restore`,
          hadActive: true,
          expectedSpaceId: 'guest-space',
          expectedGeneration: '1',
          expectedOwner: 'guest',
          sha256: '0',
        }),
      );
      await assert.rejects(
        () => resumeInterruptedRestore(runtime, backupRoot, world.guestPath, {
          owner: 'guest',
          spaceId: 'guest-space',
          generation: '1',
        }),
        /sqlitepreview_restore_rollback_failed/,
      );
      const after = await readFile(world.guestPath);
      assert.equal(Buffer.compare(before, after), 0);
      const db = NodeOpeningsSqlDatabase.open(world.guestPath);
      assert.equal(
        (await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]))?.value,
        'guest',
      );
      await db.close();
    } finally {
      admitGuestAccessForTests(null);
      await world.close();
    }
  });

  it('recovers creation interrupted between registration and intention, and rejects an empty account file', async () => {
    const world = await guestWorld();
    try {
      await ensureAccountDirectorySchema(world.sessionDb);
      await registerLocalAccount(world.sessionDb, 'gap@example.test', 'password-g');
      assert.equal(await readAccountCreation(world.sessionDb, 'gap@example.test'), null);
      const resumed = await createSqlitePreviewAccount(world.session, {
        email: 'gap@example.test',
        password: 'password-g',
        adoptGuest: false,
      });
      assert.equal((await readAccountCreation(world.sessionDb, 'gap@example.test'))?.phase, 'done');
      const accountPath = join(world.root, accountDatabaseName(resumed.account.ownerId));
      assert.equal(await exists(accountPath), true);

      await signOutSqlitePreviewAccount(world.session);
      await assert.rejects(
        () =>
          createSqlitePreviewAccount(
            world.session,
            { email: 'empty@example.test', password: 'password-e', adoptGuest: false },
            {
              afterRegister: async () => {
                const pending = await readAccountCreation(world.sessionDb, 'empty@example.test');
                await writeFile(join(world.root, accountDatabaseName(pending!.ownerId)), '');
                throw new Error('interrupted-empty');
              },
            },
          ),
        /interrupted-empty/,
      );
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'empty@example.test',
        password: 'password-e',
        adoptGuest: false,
      });
      await signOutSqlitePreviewAccount(world.session);
      await assert.rejects(
        () =>
          createSqlitePreviewAccount(
            world.session,
            { email: 'trunc@example.test', password: 'password-t', adoptGuest: true },
            {
              afterRegister: async () => {
                const pending = await readAccountCreation(world.sessionDb, 'trunc@example.test');
                await writeFile(join(world.root, accountDatabaseName(pending!.ownerId)), 'SQLite format 3\0truncated');
                throw new Error('interrupted-truncated');
              },
            },
          ),
        /interrupted-truncated/,
      );
      const truncated = await createSqlitePreviewAccount(world.session, {
        email: 'trunc@example.test',
        password: 'password-t',
        adoptGuest: true,
      });
      const adopted = NodeOpeningsSqlDatabase.open(join(world.root, accountDatabaseName(truncated.account.ownerId)));
      assert.equal(
        (await adopted.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]))
          ?.value,
        truncated.account.ownerId,
      );
      await adopted.close();
      const prepared = NodeOpeningsSqlDatabase.open(join(world.root, accountDatabaseName(created.account.ownerId)));
      const identity = await prepared.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.owner,
      ]);
      await prepared.close();
      assert.equal(identity?.value, created.account.ownerId);
      const guest = NodeOpeningsSqlDatabase.open(world.guestPath);
      assert.equal(
        (await guest.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]))
          ?.value,
        'guest',
      );
      await guest.close();
    } finally {
      await world.close();
    }
  });

  it('forbids the previous owner as soon as logout is engaged and protects immediately if guest is unavailable', async () => {
    const world = await guestWorld();
    const originalOpen = world.session.openOwnerDatabase.bind(world.session);
    try {
      setGuestDatabaseOpenerForTests(async () => NodeOpeningsSqlDatabase.open(world.guestPath));
      admitGuestAccessForTests(space('guest', 'guest-space'));
      await captureOwnerKeyValueStorage(requireActiveOwnerSession()).setItem('logout-probe', 'guest');
      const created = await createSqlitePreviewAccount(world.session, {
        email: 'seal@example.test',
        password: 'password-s',
        adoptGuest: false,
      });
      const accountPath = join(world.root, accountDatabaseName(created.account.ownerId));
      await switchAdmission(accountPath, created.account.ownerId, 'unused');
      // Admission space id must match the account file for later reads; reload identity.
      const accountDb = NodeOpeningsSqlDatabase.open(accountPath);
      const spaceId = (await accountDb.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        SQLITE_PREVIEW_META.spaceId,
      ]))!.value;
      await accountDb.close();
      await switchAdmission(accountPath, created.account.ownerId, spaceId);
      const accountStorage = captureOwnerKeyValueStorage(requireActiveOwnerSession());
      await accountStorage.setItem('logout-probe', 'account');
      world.session.sealOwnerAccess = async () => {
        await beginSqlitePreviewOwnerTransition();
      };
      await assert.rejects(
        () =>
          signOutSqlitePreviewAccount(world.session, {
            afterIntent: async () => {
              assert.equal(privateSessionReadable(), false);
              await assert.rejects(
                () => accountStorage.getItem('logout-probe'),
                /sqlitepreview_stale_session|sqlitepreview_restore_in_progress/,
              );
              throw new Error('interrupted-logout');
            },
          }),
        /interrupted-logout/,
      );
      endSqlitePreviewOwnerTransition();
      const { resumeSqlitePreviewOwnerTransition } = await import('../accountSession.ts');
      const resumed = await resumeSqlitePreviewOwnerTransition(world.session);
      assert.equal(resumed?.owner, SQLITE_PREVIEW_OWNER);
      await switchAdmission(accountPath, created.account.ownerId, spaceId);
      const signed = await createSqlitePreviewAccount(world.session, {
        email: 'seal-b@example.test',
        password: 'password-t',
        adoptGuest: false,
      });
      void signed;
      world.session.openOwnerDatabase = async (owner) => {
        if (owner === SQLITE_PREVIEW_OWNER) throw new Error('guest_unavailable');
        return originalOpen(owner);
      };
      const live = await signOutSqlitePreviewAccount(world.session);
      assert.equal(live.status, 'protected');
      const row = await world.sessionDb.getFirst<{ state: string; owner: string }>(
        'SELECT state, owner FROM session_state WHERE id = 1',
      );
      assert.equal(row?.state, 'protected');
      assert.notEqual(row?.owner, created.account.ownerId);
    } finally {
      world.session.openOwnerDatabase = originalOpen;
      admitGuestAccessForTests(null);
      setGuestDatabaseOpenerForTests(null);
      endSqlitePreviewOwnerTransition();
      await closeGuestDatabaseForTests();
      await world.close();
    }
  });

  it('refuses a direct read that finishes after the owner session changed', async () => {
    resetOwnerSessionForTests();
    let releaseFirst!: () => void;
    let releaseAll!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const allGate = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const fake: OpeningsSqlDatabase = {
      async exec() {},
      async run() {},
      async getFirst<T extends Record<string, SqlValue>>(): Promise<T | null> {
        await firstGate;
        return { value: 'A' } as unknown as T;
      },
      async getAll<T extends Record<string, SqlValue>>(): Promise<T[]> {
        await allGate;
        return [{ value: 'A' }] as unknown as T[];
      },
      async withTransaction(fn) {
        return fn(fake);
      },
      async close() {},
    };
    const sessionA = publishOwnerSession({
      owner: 'guest',
      spaceId: 'guest-space',
      generation: '1',
      epoch: 1,
    });
    const handle = bindOwnerSessionHandle(sessionA, fake);
    const pendingFirst = handle.getFirst<{ value: string }>('SELECT value');
    const pendingAll = handle.getAll<{ value: string }>('SELECT value');
    publishOwnerSession({
      owner: 'acct-aaaaaaaaaaaa',
      spaceId: 'account-space',
      generation: '1',
      epoch: 2,
    });
    releaseFirst();
    releaseAll();
    await assert.rejects(pendingFirst, /sqlitepreview_stale_session/);
    await assert.rejects(pendingAll, /sqlitepreview_stale_session/);
    for (let index = 0; index < 1000; index += 1) {
      publishOwnerSession({
        owner: 'acct-aaaaaaaaaaaa',
        spaceId: 'account-space',
        generation: '1',
        epoch: 2 + index,
      });
    }
    assert.equal(retiredOwnerSessionCountForTests(), 1001);
    resetOwnerSessionForTests();
  });

  it('keeps restore resume, boot order, and rebind rollback corrections', () => {
    const boot = readFileSync(join(mobileRoot, 'lib/sqlitePreview/boot.ts'), 'utf8');
    const body = boot.slice(boot.indexOf('async function bootOnce'));
    assert.ok(body.indexOf('await resumeSqliteCloudRestoreState') < body.indexOf('await resumeSqlitePreviewOwnerBackupState'));
    assert.ok(body.indexOf('await resumeSqlitePreviewOwnerBackupState') < body.indexOf('await readBootAccountSpace'));
    const session = readFileSync(join(mobileRoot, 'lib/sqlitePreview/guestBackupSession.ts'), 'utf8');
    assert.match(session, /recoverActiveFromRollback/);
    const protocol = readFileSync(join(mobileRoot, 'lib/sqlitePreview/generationBackupProtocol.ts'), 'utf8');
    assert.match(protocol, /assertRollbackIdentity/);
  });
});
