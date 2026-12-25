/**
 * Pixel signup on a published sqlite_v1 guest library.
 * The historical document gate must not turn the auth request into a local save failure.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { OpeningsCorpusKeyValueStorage } from '../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { setProfilePublicationSessionForTests } from '../../cloud/profilePublication.ts';
import { submitCreateAccount } from '../../profile/createAccount.ts';
import { SQLITE_PREVIEW_DB_NAME } from '../constants.ts';
import { openOrCreateGuestSpace } from '../guestSpace.ts';
import { createNodeSqlitePreviewFs } from '../nodeFs.ts';
import { ensureAccountDirectorySchema, readSignupProfileDraft } from '../accountDirectory.ts';

const previousClient = process.env.EXPO_PUBLIC_APP_CLIENT;
const previousRoot = process.env.EXPO_ROUTER_APP_ROOT;

afterEach(() => {
  if (previousClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
  else process.env.EXPO_PUBLIC_APP_CLIENT = previousClient;
  if (previousRoot === undefined) delete process.env.EXPO_ROUTER_APP_ROOT;
  else process.env.EXPO_ROUTER_APP_ROOT = previousRoot;
});

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

describe('Lot 03 signup admission on a published SQLite library', () => {
  it('sends the signup request when the guest library is already sqlite_v1', async () => {
    process.env.EXPO_PUBLIC_APP_CLIENT = 'dev';
    process.env.EXPO_ROUTER_APP_ROOT = 'sqlitePreview/app';
    const root = await mkdtemp(join(tmpdir(), 'sqlitepreview-lot03-signup-'));
    const guestPath = join(root, SQLITE_PREVIEW_DB_NAME);
    let db: NodeOpeningsSqlDatabase | null = null;
    let sessionDb: NodeOpeningsSqlDatabase | null = null;
    try {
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
      db = NodeOpeningsSqlDatabase.open(guestPath);
      sessionDb = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
      await ensureAccountDirectorySchema(sessionDb);
      setProfilePublicationSessionForTests(sessionDb);
      assert.equal(
        (await db.getFirst<{ value: string }>("SELECT value FROM meta WHERE key = 'library.active_backend'"))?.value,
        'sqlite_v1',
      );
      await db.run("INSERT INTO kv_docs(key, value) VALUES ('guest-business', 'kept')");

      const fallback = new MemoryKeyValueStorage();
      await fallback.setItem('guest-note', 'kept');
      const storage = new OpeningsCorpusKeyValueStorage(fallback, async () => db!);
      const auth = new MemoryCloudAuth();
      auth.confirmEmails = true;
      let signupCalls = 0;
      const signUp = auth.signUp.bind(auth);
      auth.signUp = async (email, password) => {
        signupCalls += 1;
        return signUp(email, password);
      };
      const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());

      const created = await submitCreateAccount({
        username: 'Camille',
        email: 'camille-pixel@example.com',
        password: 'secret1',
        confirmPassword: 'secret1',
        avatarDataUrl: null,
        mascotId: 'fox',
        storage: fallback,
        updateUsername: async () => undefined,
        signUp: (email, password, username) => engine.signUp(email, password, { username }),
      });

      assert.equal(signupCalls, 1);
      assert.equal(created.error, 'confirm_email');
      assert.equal(created.ok, false);
      assert.equal(created.draftSaved, true);
      assert.equal(created.pendingUserId != null, true);
      assert.equal((await readSignupProfileDraft(sessionDb, created.pendingUserId!))?.mascotId, 'fox');
      assert.equal(
        (await db.getFirst<{ value: string }>("SELECT value FROM kv_docs WHERE key = 'guest-business'"))?.value,
        'kept',
      );
      assert.equal(await fallback.getItem('guest-note'), 'kept');
    } finally {
      setProfilePublicationSessionForTests(null);
      if (sessionDb) await sessionDb.close();
      if (db) await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
