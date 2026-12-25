/**
 * Lot 03 corrections: existing account files, auth revalidation, signup profile.
 * These cases must fail on d3cf9299 and pass after the correction.
 */
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { submitCreateAccount } from '../../profile/createAccount.ts';
import { applySignupProfile } from '../../cloud/signupProfile.ts';
import { readPendingAvatar } from '../../profile/avatarLocal.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_OWNER } from '../constants.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  openRemoteSqlitePreviewAccount,
  signOutSqlitePreviewAccount,
  type AccountSessionDeps,
} from '../accountSession.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { ownerIdFromSupabaseUser } from '../remoteOwner.ts';
import {
  ensureAccountDirectorySchema,
  readSignupProfileDraft,
  writeAccountFilePhase,
  writeSignupProfileDraft,
} from '../accountDirectory.ts';
import { onCloudAppState, onCloudNetworkOnline } from '../../cloud/lifecycle.ts';
import { setCloudEngineForTests } from '../../cloud/cloudStore.ts';
import { SupabaseCloudAuth } from '../../cloud/SupabaseCloud.ts';
import type { CloudSession } from '../../cloud/types.ts';

const USER_A = '30222124-f7d9-4a61-b745-8b3a49333b0e';
const USER_B = '0849659d-8d97-4744-b85f-e0b5e0fcd904';

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-lot03-fix-'));
  const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
  assert.equal(
    (
      await openOrCreateGuestSpace({
        fs: createNodeSqlitePreviewFs(join(root, 'markers')),
        databasePresence: async () => ((await exists(guestPath)) ? 'present' : 'absent'),
        openDatabase: async () => NodeOpeningsSqlDatabase.open(guestPath),
        createSpaceId: () => 'guest-space',
      })
    ).status,
    'created',
  );
  const sessionDb = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
  await ensureAccountDirectorySchema(sessionDb);
  let openDb: NodeOpeningsSqlDatabase | null = null;
  let failNextOpen = false;
  const session: AccountSessionDeps & { failNextOpen(): void } = {
    sessionDb,
    failNextOpen() {
      failNextOpen = true;
    },
    async openOwnerDatabase(owner) {
      if (failNextOpen && owner !== SQLITE_PREVIEW_OWNER) {
        failNextOpen = false;
        throw new Error('sqlitepreview_temporary_open');
      }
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
      const base = join(root, accountDatabaseName(owner));
      for (const suffix of ['', '-wal', '-shm', '-journal']) {
        await rm(`${base}${suffix}`, { force: true });
      }
    },
    async copyGuestFileToAccount(owner) {
      await copyFile(guestPath, join(root, accountDatabaseName(owner)));
    },
    async createSpaceId() {
      return `space-${Math.random().toString(16).slice(2, 10)}`;
    },
  };
  return {
    root,
    session,
    close: async () => {
      await session.closeOwnerDatabase();
      await sessionDb.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

describe('Lot 03 targeted corrections', () => {
  it('keeps an existing account database and its WAL after a temporary reopen error', async () => {
    const ctx = await world();
    try {
      const owner = ownerIdFromSupabaseUser(USER_A);
      await openRemoteSqlitePreviewAccount(ctx.session, owner);
      const db = await ctx.session.openOwnerDatabase(owner);
      await db.exec('PRAGMA journal_mode = WAL');
      await db.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'confirmed')`);
      await ctx.session.closeOwnerDatabase();
      await signOutSqlitePreviewAccount(ctx.session);
      const dbPath = join(ctx.root, accountDatabaseName(owner));
      await writeFile(`${dbPath}-wal`, 'wal-confirmed');
      ctx.session.failNextOpen();
      await assert.rejects(() => openRemoteSqlitePreviewAccount(ctx.session, owner), /sqlitepreview_temporary_open/);
      assert.equal(await exists(dbPath), true);
      assert.equal(await exists(`${dbPath}-wal`), true);
      const again = await openRemoteSqlitePreviewAccount(ctx.session, owner);
      assert.equal(again.owner, owner);
      const restored = await ctx.session.openOwnerDatabase(owner);
      const row = await restored.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(row?.value, 'confirmed');
    } finally {
      await ctx.close();
    }
  });

  it('alternates guest, account A, account B, then account A without mixing files', async () => {
    const ctx = await world();
    try {
      const ownerA = ownerIdFromSupabaseUser(USER_A);
      const ownerB = ownerIdFromSupabaseUser(USER_B);
      await openRemoteSqlitePreviewAccount(ctx.session, ownerA);
      const dbA = await ctx.session.openOwnerDatabase(ownerA);
      await dbA.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'a')`);
      await ctx.session.closeOwnerDatabase();
      await signOutSqlitePreviewAccount(ctx.session);
      await openRemoteSqlitePreviewAccount(ctx.session, ownerB);
      const dbB = await ctx.session.openOwnerDatabase(ownerB);
      await dbB.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'b')`);
      await ctx.session.closeOwnerDatabase();
      await signOutSqlitePreviewAccount(ctx.session);
      await openRemoteSqlitePreviewAccount(ctx.session, ownerA);
      const again = await ctx.session.openOwnerDatabase(ownerA);
      const row = await again.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(row?.value, 'a');
      const other = await ctx.session.openOwnerDatabase(ownerB);
      const rowB = await other.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(rowB?.value, 'b');
    } finally {
      await ctx.close();
    }
  });

  it('revalidates the auth session when the network or the foreground returns, without business sync', async () => {
    const previousRoot = process.env.EXPO_ROUTER_APP_ROOT;
    const auth = new MemoryCloudAuth();
    auth.seed('a@example.com', 'secret1', USER_A);
    const storage = new MemoryKeyValueStorage();
    const remote = new MemoryCloudRemote();
    const engine = new CloudSyncEngine(storage, auth, remote);
    let probes = 0;
    auth.probeAccount = async () => {
      probes += 1;
      return 'exists';
    };
    setCloudEngineForTests(engine);
    try {
      await engine.signIn('a@example.com', 'secret1');
      process.env.EXPO_ROUTER_APP_ROOT = 'sqlitePreview/app';
      const before = probes;
      const passes = engine.getState().syncAudit?.passes ?? 0;
      onCloudNetworkOnline();
      onCloudAppState('active');
      await engine.revalidateAuth();
      assert.ok(probes > before, 'auth session was not revalidated');
      assert.equal(engine.getState().user?.id, USER_A);
      assert.equal(engine.getState().syncAudit?.passes ?? 0, passes);
    } finally {
      setCloudEngineForTests(null);
      if (previousRoot === undefined) delete process.env.EXPO_ROUTER_APP_ROOT;
      else process.env.EXPO_ROUTER_APP_ROOT = previousRoot;
    }
  });

  it('keeps the signup name and avatar for the confirmed identity after the guest space changes', async () => {
    const guest = new MemoryKeyValueStorage();
    const account = new MemoryKeyValueStorage();
    const created = await submitCreateAccount({
      username: 'Camille',
      email: 'camille@example.com',
      password: 'secret1',
      confirmPassword: 'secret1',
      avatarDataUrl: 'data:image/png;base64,QQ==',
      storage: guest,
      updateUsername: async () => undefined,
      signUp: async () => ({ ok: false, error: 'confirm_email', pendingUserId: USER_A }),
    });
    assert.equal(created.error, 'confirm_email');
    await applySignupProfile(account, { id: USER_A, email: 'camille@example.com' }, () => true);
    const profile = await account.getItem(StorageKeys.userProfile.key);
    const pending = await readPendingAvatar(account, 'camille@example.com');
    assert.equal(profile ? JSON.parse(profile).username : null, 'Camille');
    assert.equal(pending?.dataUrl, 'data:image/png;base64,QQ==');
  });

  it('recovers confirmed account data after a restart and keeps the file on sign-out', async () => {
    const ctx = await world();
    try {
      const owner = ownerIdFromSupabaseUser(USER_A);
      await openRemoteSqlitePreviewAccount(ctx.session, owner);
      const db = await ctx.session.openOwnerDatabase(owner);
      await db.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'restart')`);
      await ctx.session.closeOwnerDatabase();
      await signOutSqlitePreviewAccount(ctx.session);
      const dbPath = join(ctx.root, accountDatabaseName(owner));
      assert.equal(await exists(dbPath), true);
      await ctx.session.sessionDb.close();
      ctx.session.sessionDb = NodeOpeningsSqlDatabase.open(join(ctx.root, 'sqlitepreview-session.db'));
      await ensureAccountDirectorySchema(ctx.session.sessionDb);
      const again = await openRemoteSqlitePreviewAccount(ctx.session, owner);
      assert.equal(again.owner, owner);
      const restored = await ctx.session.openOwnerDatabase(owner);
      const row = await restored.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(row?.value, 'restart');
    } finally {
      await ctx.close();
    }
  });

  it('cleans only a formally incomplete creation and keeps a ready file that fails validation', async () => {
    const ctx = await world();
    try {
      const owner = ownerIdFromSupabaseUser(USER_A);
      await openRemoteSqlitePreviewAccount(ctx.session, owner);
      await signOutSqlitePreviewAccount(ctx.session);
      const dbPath = join(ctx.root, accountDatabaseName(owner));
      await writeAccountFilePhase(ctx.session.sessionDb, owner, 'creating');
      await writeFile(dbPath, 'incomplete');
      const created = await openRemoteSqlitePreviewAccount(ctx.session, owner);
      assert.equal(created.owner, owner);
      const db = await ctx.session.openOwnerDatabase(owner);
      await db.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'ready')`);
      await ctx.session.closeOwnerDatabase();
      await signOutSqlitePreviewAccount(ctx.session);
      await writeAccountFilePhase(ctx.session.sessionDb, owner, 'ready');
      await writeFile(dbPath, 'still-confirmed');
      await assert.rejects(() => openRemoteSqlitePreviewAccount(ctx.session, owner));
      assert.equal(await exists(dbPath), true);
      const kept = await (await import('node:fs/promises')).readFile(dbPath, 'utf8');
      assert.equal(kept, 'still-confirmed');
    } finally {
      await ctx.close();
    }
  });

  it('keeps a signup draft across a session restart and binds it to the matching identity', async () => {
    const ctx = await world();
    try {
      await writeSignupProfileDraft(ctx.session.sessionDb, {
        userId: USER_A,
        email: 'camille@example.com',
        username: 'Camille',
        avatarDataUrl: 'data:image/png;base64,QQ==',
      });
      await ctx.session.sessionDb.close();
      ctx.session.sessionDb = NodeOpeningsSqlDatabase.open(join(ctx.root, 'sqlitepreview-session.db'));
      await ensureAccountDirectorySchema(ctx.session.sessionDb);
      const draft = await readSignupProfileDraft(ctx.session.sessionDb, USER_A);
      assert.equal(draft?.username, 'Camille');
      assert.equal(draft?.avatarDataUrl, 'data:image/png;base64,QQ==');
      assert.equal(await readSignupProfileDraft(ctx.session.sessionDb, USER_B), null);
    } finally {
      await ctx.close();
    }
  });

  it('classifies refresh as renewed, refused, or temporarily unavailable', async () => {
    const previousUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const previousAnon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    const originalFetch = globalThis.fetch;
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
    let session: CloudSession = {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      user: { id: USER_A, email: 'a@example.com' },
    };
    const auth = new SupabaseCloudAuth({
      load: async () => session,
      save: async (next) => {
        if (next) session = next;
      },
    });
    try {
      await auth.hydrate();
      let userReads = 0;
      globalThis.fetch = async (url) => {
        if (String(url).includes('grant_type=refresh_token')) {
          return Response.json({
            access_token: 'new-access',
            refresh_token: 'new-refresh',
            user: { id: USER_A, email: 'a@example.com' },
          });
        }
        userReads += 1;
        if (userReads === 1) return Response.json({ message: 'JWT expired' }, { status: 401 });
        return Response.json({ id: USER_A });
      };
      assert.equal(await auth.inspectSession(), 'renewed');

      session = {
        accessToken: 'old-access',
        refreshToken: 'old-refresh',
        user: { id: USER_A, email: 'a@example.com' },
      };
      await auth.hydrate();
      globalThis.fetch = async (url) => {
        if (String(url).includes('grant_type=refresh_token')) {
          return Response.json({ message: 'Invalid Refresh Token' }, { status: 401 });
        }
        return Response.json({ message: 'JWT expired' }, { status: 401 });
      };
      assert.equal(await auth.inspectSession(), 'refused');

      session = {
        accessToken: 'old-access',
        refreshToken: 'old-refresh',
        user: { id: USER_A, email: 'a@example.com' },
      };
      await auth.hydrate();
      globalThis.fetch = async () => Response.json({ message: 'upstream' }, { status: 503 });
      assert.equal(await auth.inspectSession(), 'unavailable');

      await auth.hydrate();
      globalThis.fetch = async () => {
        throw new TypeError('fetch failed');
      };
      assert.equal(await auth.inspectSession(), 'offline');

      await auth.hydrate();
      globalThis.fetch = async () =>
        Response.json({ error_code: 'user_not_found', msg: 'User from sub claim in JWT does not exist' }, { status: 403 });
      assert.equal(await auth.inspectSession(), 'gone');
    } finally {
      globalThis.fetch = originalFetch;
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }
  });

  it('signs out a refused session without deleting the local account file', async () => {
    const ctx = await world();
    const auth = new MemoryCloudAuth();
    auth.seed('a@example.com', 'secret1', USER_A);
    const engine = new CloudSyncEngine(new MemoryKeyValueStorage(), auth, new MemoryCloudRemote());
    try {
      const owner = ownerIdFromSupabaseUser(USER_A);
      await openRemoteSqlitePreviewAccount(ctx.session, owner);
      const db = await ctx.session.openOwnerDatabase(owner);
      await db.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'kept')`);
      await ctx.session.closeOwnerDatabase();
      await engine.signIn('a@example.com', 'secret1');
      auth.probeAccount = async () => 'gone';
      await engine.revalidateAuth();
      assert.equal(engine.getState().user, null);
      assert.equal(await exists(join(ctx.root, accountDatabaseName(owner))), true);
      const restored = await openRemoteSqlitePreviewAccount(ctx.session, owner);
      assert.equal(restored.owner, owner);
      const again = await ctx.session.openOwnerDatabase(owner);
      const row = await again.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(row?.value, 'kept');
    } finally {
      await ctx.close();
    }
  });
});
