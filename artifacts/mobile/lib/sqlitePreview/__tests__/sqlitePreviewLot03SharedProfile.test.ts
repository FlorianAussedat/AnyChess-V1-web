/**
 * Lot 03 shared profile: eight Codex scenarios plus interruption, deferred work, and persistence.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { retrySignupProfileDraft, submitCreateAccount } from '../../profile/createAccount.ts';
import { failNextDurableSignupWriteForTests, resetSignupProfileStoreForTests } from '../../cloud/signupProfileStore.ts';
import { readSignupProfileDraftFor } from '../../cloud/signupProfile.ts';
import { SupabaseCloudAuth } from '../../cloud/SupabaseCloud.ts';
import { setProfileOwnerGateForTests, readPendingSharedProfile } from '../../cloud/sharedProfile.ts';
import { readAvatarCache, writeAvatarCache } from '../../profile/avatarLocal.ts';
import { downloadAvatarObjectResult } from '../../profile/avatarRemote.ts';
import type { CloudSession } from '../../cloud/types.ts';
import type { RemoteAvatarRead, RemoteSharedProfile, SharedProfilePatch } from '../../cloud/sharedProfile.ts';

const USER_A = '30222124-f7d9-4a61-b745-8b3a49333b0e';
const USER_B = '0849659d-8d97-4744-b85f-e0b5e0fcd904';

type SharedRemote = {
  profile: RemoteSharedProfile;
  avatar: RemoteAvatarRead;
  writes: Array<{ userId: string; patch: SharedProfilePatch }>;
};

function emptyRemote(username: string | null = null): RemoteSharedProfile {
  return {
    username,
    usernamePresent: username != null,
    mascotId: null,
    mascotPresent: false,
    hasAvatar: null,
    avatarRemoved: false,
  };
}

function attachProfile(auth: MemoryCloudAuth, shared: SharedRemote, userId: string): void {
  const target = auth as MemoryCloudAuth & {
    readRemoteProfile?: () => Promise<RemoteSharedProfile | null>;
    publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void>;
    readRemoteAvatar?: () => Promise<RemoteAvatarRead>;
    readRemoteUsername?: () => Promise<string | null>;
    publishRemoteUsername?: (username: string) => Promise<void>;
  };
  target.readRemoteProfile = async () => ({ ...shared.profile });
  target.readRemoteUsername = async () => shared.profile.username;
  target.publishRemoteProfile = async (patch) => {
    const current = await auth.getUser();
    shared.writes.push({ userId: current?.id ?? userId, patch });
    if (patch.username !== undefined) {
      shared.profile.username = patch.username?.trim() || null;
      shared.profile.usernamePresent = true;
    }
    if (patch.mascotId !== undefined) {
      shared.profile.mascotId = patch.mascotId;
      shared.profile.mascotPresent = true;
    }
    if (patch.hasAvatar !== undefined) shared.profile.hasAvatar = patch.hasAvatar;
    if (patch.avatarRemoved !== undefined) shared.profile.avatarRemoved = patch.avatarRemoved;
  };
  target.publishRemoteUsername = async (username) => {
    await target.publishRemoteProfile?.({ username });
  };
  target.readRemoteAvatar = async () => shared.avatar;
}

async function signedEngine(email: string, userId: string, shared: SharedRemote, storage = new MemoryKeyValueStorage()) {
  const auth = new MemoryCloudAuth();
  auth.seed(email, 'secret1', userId);
  attachProfile(auth, shared, userId);
  auth.probeAccount = async () => 'exists';
  const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
  await engine.signIn(email, 'secret1');
  return { auth, engine, storage };
}

afterEach(() => {
  setProfileOwnerGateForTests(null);
  resetSignupProfileStoreForTests();
});

describe('Lot 03 shared profile', () => {
  it('does not republish a stale local name during session revalidation', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Preview'), avatar: { status: 'absent' }, writes: [] };
    const storage = new MemoryKeyValueStorage();
    await storage.setItem(StorageKeys.userProfile.key, JSON.stringify({ username: 'Ancien' }));
    const { engine } = await signedEngine('a@example.com', USER_A, shared, storage);
    shared.writes.length = 0;
    await engine.revalidateAuth();
    assert.deepEqual(shared.writes, []);
    assert.equal(shared.profile.username, 'Preview');
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).username, 'Preview');
  });

  it('shows a Dev name change on Preview', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const dev = await signedEngine('a@example.com', USER_A, shared);
    await dev.engine.publishExplicitSharedProfile({ username: 'NomDev' });
    const preview = await signedEngine('a@example.com', USER_A, shared);
    await preview.engine.hydrateSharedProfile();
    assert.equal(JSON.parse((await preview.storage.getItem(StorageKeys.userProfile.key))!).username, 'NomDev');
  });

  it('shows a Preview name change on Dev', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const preview = await signedEngine('a@example.com', USER_A, shared);
    await preview.engine.publishExplicitSharedProfile({ username: 'NomPreview' });
    const dev = await signedEngine('a@example.com', USER_A, shared);
    await dev.engine.hydrateSharedProfile();
    assert.equal(JSON.parse((await dev.storage.getItem(StorageKeys.userProfile.key))!).username, 'NomPreview');
  });

  it('blocks a remote profile write when the SQLite owner does not match', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { engine } = await signedEngine('a@example.com', USER_A, shared);
    shared.writes.length = 0;
    setProfileOwnerGateForTests(() => false);
    await engine.publishExplicitSharedProfile({ username: 'Intrus' });
    await engine.hydrateSharedProfile();
    assert.deepEqual(shared.writes, []);
    assert.equal(shared.profile.username, 'Start');
  });

  it('keeps a deferred write on the original account across A to B and back to A', async () => {
    const sharedA: SharedRemote = { profile: emptyRemote('Alpha'), avatar: { status: 'absent' }, writes: [] };
    const sharedB: SharedRemote = { profile: emptyRemote('Bravo'), avatar: { status: 'absent' }, writes: [] };
    const auth = new MemoryCloudAuth();
    auth.seed('a@example.com', 'secret1', USER_A);
    auth.seed('b@example.com', 'secret1', USER_B);
    const storage = new MemoryKeyValueStorage();
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    attachProfile(auth, sharedA, USER_A);
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await engine.signIn('a@example.com', 'secret1');
    const publish = (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> })
      .publishRemoteProfile!;
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async (patch) => {
        entered?.();
        await held;
        if ((await auth.getUser())?.id !== USER_A) throw new Error('profile_owner_changed');
        await publish(patch);
      };
    const pendingWrite = engine.publishExplicitSharedProfile({ username: 'Alpha2' });
    await started;
    attachProfile(auth, sharedB, USER_B);
    await engine.signIn('b@example.com', 'secret1');
    release?.();
    await pendingWrite;
    assert.equal(sharedB.profile.username, 'Bravo');
    assert.equal(sharedB.writes.length, 0);
    attachProfile(auth, sharedA, USER_A);
    await engine.signIn('a@example.com', 'secret1');
    await engine.hydrateSharedProfile();
    assert.equal(sharedA.profile.username, 'Alpha2');
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).username, 'Alpha2');
  });

  it('keeps a cached avatar when the network is unavailable and clears a confirmed deletion', async () => {
    const previousUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const previousAnon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
    const photo = 'data:image/png;base64,QQ==';
    try {
      const unavailable = await downloadAvatarObjectResult(USER_A, 'token', async () => {
        throw new TypeError('fetch failed');
      });
      assert.equal(unavailable.status, 'unavailable');
      const absent = await downloadAvatarObjectResult(USER_A, 'token', async () => new Response('missing', { status: 404 }));
      assert.equal(absent.status, 'absent');
    } finally {
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }

    const shared: SharedRemote = {
      profile: { ...emptyRemote('Camille'), hasAvatar: true, mascotId: 'classic', mascotPresent: true },
      avatar: { status: 'unavailable' },
      writes: [],
    };
    const storage = new MemoryKeyValueStorage();
    await writeAvatarCache(storage, USER_A, photo);
    const { engine } = await signedEngine('a@example.com', USER_A, shared, storage);
    await engine.hydrateSharedProfile();
    assert.equal(await readAvatarCache(storage, USER_A), photo);

    shared.avatar = { status: 'absent' };
    shared.profile = { ...shared.profile, hasAvatar: false, avatarRemoved: true };
    await engine.hydrateSharedProfile();
    assert.equal(await readAvatarCache(storage, USER_A), null);
    shared.avatar = { status: 'present', dataUrl: photo };
    await engine.hydrateSharedProfile();
    assert.equal(await readAvatarCache(storage, USER_A), null);
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).hasAvatar, false);
  });

  it('keeps the session when refresh is rate-limited and records Retry-After', async (t) => {
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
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
      globalThis.fetch = async (url) => {
        if (String(url).includes('grant_type=refresh_token')) {
          return new Response(JSON.stringify({ message: 'rate limit' }), {
            status: 429,
            headers: { 'Retry-After': '2' },
          });
        }
        return Response.json({ message: 'JWT expired' }, { status: 401 });
      };
      assert.equal(await auth.inspectSession(), 'unavailable');
      assert.equal((await auth.getUser())?.id, USER_A);
      assert.equal(auth.retryAfterMs(), 2000);
      now += 2000;
      assert.equal(auth.retryAfterMs(), 0);
      assert.equal(session.accessToken, 'old-access');
    } finally {
      globalThis.fetch = originalFetch;
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }
  });

  it('does not announce a saved signup draft when durable persistence fails, and allows an explicit retry', async () => {
    const storage = new MemoryKeyValueStorage();
    await storage.setItem('guest-business', 'kept');
    failNextDurableSignupWriteForTests();
    const failed = await submitCreateAccount({
      username: 'Camille',
      email: 'camille@example.com',
      password: 'secret1',
      confirmPassword: 'secret1',
      avatarDataUrl: 'data:image/png;base64,QQ==',
      storage,
      updateUsername: async () => undefined,
      signUp: async () => ({ ok: false, error: 'confirm_email', pendingUserId: USER_A }),
    });
    assert.equal(failed.error, 'local_save_failed');
    assert.equal(failed.draftSaved, false);
    assert.equal(await readSignupProfileDraftFor(storage, { id: USER_A, email: 'camille@example.com' }), null);
    const retried = await retrySignupProfileDraft({
      username: 'Camille',
      email: 'camille@example.com',
      pendingUserId: USER_A,
      avatarDataUrl: 'data:image/png;base64,QQ==',
      storage,
    });
    assert.equal(retried.error, 'confirm_email');
    assert.equal(retried.draftSaved, true);
    assert.equal((await readSignupProfileDraftFor(storage, { id: USER_A, email: 'camille@example.com' }))?.username, 'Camille');
    assert.equal(await storage.getItem('guest-business'), 'kept');
  });

  it('does not publish a profile during an unfinished guest-to-account transition', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    shared.writes.length = 0;
    setProfileOwnerGateForTests((userId) => userId !== USER_A);
    await storage.setItem(StorageKeys.userProfile.key, JSON.stringify({ username: 'Invite' }));
    await engine.hydrateSharedProfile();
    await engine.revalidateAuth();
    assert.deepEqual(shared.writes, []);
    assert.equal(shared.profile.username, 'Start');
  });

  it('retries an unconfirmed explicit edit and does not let a pull overwrite it', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async () => {
        throw new Error('offline');
      };
    await engine.publishExplicitSharedProfile({ username: 'Brouillon' });
    assert.equal((await readPendingSharedProfile(storage, USER_A))?.username, 'Brouillon');
    attachProfile(auth, shared, USER_A);
    await engine.hydrateSharedProfile();
    assert.equal(shared.profile.username, 'Brouillon');
    assert.equal(await readPendingSharedProfile(storage, USER_A), null);
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).username, 'Brouillon');
  });
});
