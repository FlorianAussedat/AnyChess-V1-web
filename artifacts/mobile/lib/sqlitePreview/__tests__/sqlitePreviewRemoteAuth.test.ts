/**
 * Lot 03: a Supabase user id is the stable local owner.
 * Two accounts stay in separate SQLite files. Guest data is not mixed in.
 */
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_OWNER } from '../constants.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import {
  openRemoteSqlitePreviewAccount,
  signOutSqlitePreviewAccount,
  type AccountSessionDeps,
} from '../accountSession.ts';
import { accountDatabaseName } from '../ownerFiles.ts';
import { ownerIdFromSupabaseUser, supabaseUserIdFromOwner } from '../remoteOwner.ts';
import { ensureAccountDirectorySchema } from '../accountDirectory.ts';
import { authConfirmRedirectUrl } from '../../cloud/supabaseConfig.ts';
import { appOpenHref } from '../../../../../supabase/functions/auth-confirm/outcome.ts';
import { rewriteDevSystemPath } from '../../app/devDeepLink.ts';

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
  const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-remote-auth-'));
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
  const guest = NodeOpeningsSqlDatabase.open(guestPath);
  await guest.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'invite')`);
  await guest.close();
  const sessionDb = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
  await ensureAccountDirectorySchema(sessionDb);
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
      await copyFile(guestPath, join(root, accountDatabaseName(owner)));
    },
    async createSpaceId() {
      return `space-${ownerIdFromSupabaseUser(USER_A).slice(-8)}`;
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

describe('Lot 03 remote account owners', () => {
  it('keeps the auth session table in the device session database', async () => {
    const ctx = await world();
    try {
      const row = await ctx.session.sessionDb.getFirst<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'auth_session'`,
      );
      assert.equal(row?.name, 'auth_session');
    } finally {
      await ctx.close();
    }
  });

  it('maps one Supabase user to one stable owner on both apps', () => {
    const owner = ownerIdFromSupabaseUser(USER_A);
    assert.equal(owner, 'acct-30222124f7d94a61b7458b3a49333b0e');
    assert.equal(supabaseUserIdFromOwner(owner), USER_A);
    assert.equal(ownerIdFromSupabaseUser(USER_A.toUpperCase()), owner);
    assert.notEqual(ownerIdFromSupabaseUser(USER_B), owner);
  });

  it('keeps two signed-in accounts and the guest library in separate files', async () => {
    const ctx = await world();
    try {
      const ownerA = ownerIdFromSupabaseUser(USER_A);
      const ownerB = ownerIdFromSupabaseUser(USER_B);
      const spaceA = await openRemoteSqlitePreviewAccount(ctx.session, ownerA);
      assert.equal(spaceA.owner, ownerA);
      const dbA = await ctx.session.openOwnerDatabase(ownerA);
      const guestCopied = await dbA.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(guestCopied, null);
      await dbA.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'compte-a')`);
      await ctx.session.closeOwnerDatabase();

      const spaceB = await openRemoteSqlitePreviewAccount(ctx.session, ownerB);
      assert.equal(spaceB.owner, ownerB);
      const dbB = await ctx.session.openOwnerDatabase(ownerB);
      const leaked = await dbB.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(leaked, null);
      await dbB.run(`INSERT INTO kv_docs (key, value) VALUES ('lot03', 'compte-b')`);
      await ctx.session.closeOwnerDatabase();

      await signOutSqlitePreviewAccount(ctx.session);
      const guest = await ctx.session.openOwnerDatabase(SQLITE_PREVIEW_OWNER);
      const guestRow = await guest.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(guestRow?.value, 'invite');
      await ctx.session.closeOwnerDatabase();

      const again = await openRemoteSqlitePreviewAccount(ctx.session, ownerA);
      assert.equal(again.owner, ownerA);
      const restored = await ctx.session.openOwnerDatabase(ownerA);
      const row = await restored.getFirst<{ value: string }>(`SELECT value FROM kv_docs WHERE key = 'lot03'`);
      assert.equal(row?.value, 'compte-a');
    } finally {
      await ctx.close();
    }
  });

  it('sends confirmation back to the app that started the request, and keeps a cold start on the menu', () => {
    const previous = process.env.EXPO_PUBLIC_APP_CLIENT;
    const previousUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const previousAnon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    try {
      process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://zqfxnzwtptepulmgpxhb.supabase.co';
      process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
      process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
      assert.match(authConfirmRedirectUrl('fr') ?? '', /client=preview/);
      process.env.EXPO_PUBLIC_APP_CLIENT = 'dev';
      assert.match(authConfirmRedirectUrl('en') ?? '', /client=dev/);
    } finally {
      if (previous === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
      else process.env.EXPO_PUBLIC_APP_CLIENT = previous;
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }
    assert.match(appOpenHref('preview', 'Android'), /package=com\.anychess\.next\.preview/);
    assert.match(appOpenHref('dev', 'Android'), /package=com\.anychess\.next\.dev/);
    assert.equal(rewriteDevSystemPath('anychessnextpreview:///', true), 'anychessnextpreview:///');
    assert.equal(rewriteDevSystemPath('anychessnextdev://utilisateur', true), '/utilisateur');
  });
});
