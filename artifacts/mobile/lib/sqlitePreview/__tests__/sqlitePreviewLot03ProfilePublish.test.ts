/**
 * Lot 03 publication reliability: revisions, serialization, drafts, and 429 deadlines.
 * These cases exercise the engine consumers, not only the journal helpers.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { afterEach, describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { SIGNUP_PROFILE_KEY, readSignupProfileDraftFor } from '../../cloud/signupProfile.ts';
import { resetSignupProfileStoreForTests, saveDurableSignupProfile } from '../../cloud/signupProfileStore.ts';
import { SupabaseCloudAuth } from '../../cloud/SupabaseCloud.ts';
import { readPendingSharedProfile, setProfileOwnerGateForTests } from '../../cloud/sharedProfile.ts';
import {
  readProfilePublication,
  setProfilePublicationSessionForTests,
} from '../../cloud/profilePublication.ts';
import { PENDING_AVATAR_KEY, readAvatarCache, readPendingAvatar, savePendingAvatar, writeAvatarCache } from '../../profile/avatarLocal.ts';
import { commitAvatarChange } from '../../profile/avatarRemote.ts';
import { settleAccountLifecycle } from '../../cloud/accountLifecycle.ts';
import { setCloudTransferReadersForTests } from '../../cloud/syncTransport.ts';
import { NodeOpeningsSqlDatabase } from '../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { ensureAccountDirectorySchema } from '../accountDirectory.ts';
import { onCloudAppState, onCloudNetworkOnline } from '../../cloud/lifecycle.ts';
import { setCloudEngineForTests } from '../../cloud/cloudStore.ts';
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

function attachProfile(auth: MemoryCloudAuth, shared: SharedRemote): void {
  const target = auth as MemoryCloudAuth & {
    readRemoteProfile?: () => Promise<RemoteSharedProfile | null>;
    publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void>;
    readRemoteAvatar?: () => Promise<RemoteAvatarRead>;
  };
  target.readRemoteProfile = async () => ({ ...shared.profile });
  target.publishRemoteProfile = async (patch) => {
    const current = await auth.getUser();
    shared.writes.push({ userId: current?.id ?? 'none', patch });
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
  target.readRemoteAvatar = async () => shared.avatar;
}

async function signedEngine(
  email: string,
  userId: string,
  shared: SharedRemote,
  storage = new MemoryKeyValueStorage(),
) {
  const auth = new MemoryCloudAuth();
  auth.seed(email, 'secret1', userId);
  attachProfile(auth, shared);
  auth.probeAccount = async () => 'exists';
  const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
  await engine.signIn(email, 'secret1');
  shared.writes.length = 0;
  return { auth, engine, storage };
}

afterEach(() => {
  setProfileOwnerGateForTests(null);
  setProfilePublicationSessionForTests(null);
  setCloudEngineForTests(null);
  resetSignupProfileStoreForTests();
});

describe('Lot 03 profile publication', () => {
  it('does not let an older confirmation clear a newer intent', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const publish = (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> })
      .publishRemoteProfile!;
    let calls = 0;
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async (patch) => {
        calls += 1;
        if (calls === 1) {
          entered?.();
          await held;
        }
        await publish(patch);
      };
    const first = engine.publishExplicitSharedProfile({ username: 'Premier' });
    await started;
    const second = engine.publishExplicitSharedProfile({ username: 'Dernier' });
    release?.();
    await first;
    await second;
    assert.equal(shared.profile.username, 'Dernier');
    assert.equal(await readPendingSharedProfile(storage, USER_A), null);
    const publication = await readProfilePublication(storage, USER_A);
    assert.equal(publication.requested.username, 'Dernier');
    assert.equal(publication.confirmed.username, 'Dernier');
    assert.equal(publication.sent, null);
  });

  it('keeps an unconfirmed field when another field is confirmed', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const publish = (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> })
      .publishRemoteProfile!;
    let calls = 0;
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async (patch) => {
        calls += 1;
        if (calls === 1) {
          entered?.();
          await held;
        }
        if (patch.mascotId === 'classic') throw new Error('mascot_offline');
        await publish(patch);
      };
    const first = engine.publishExplicitSharedProfile({ username: 'Nom' });
    await started;
    const second = engine.publishExplicitSharedProfile({ mascotId: 'classic' });
    release?.();
    await first;
    await second;
    const pending = await readPendingSharedProfile(storage, USER_A);
    assert.equal(pending?.mascotId, 'classic');
    assert.equal(pending?.username, undefined);
    assert.equal(shared.profile.username, 'Nom');
    const publication = await readProfilePublication(storage, USER_A);
    assert.equal(publication.confirmed.username, 'Nom');
    assert.equal(publication.pending.mascotId?.value, 'classic');
  });

  it('keeps a chosen mascot when a leftover remote photo can still be downloaded', async () => {
    const photo = 'data:image/png;base64,QQ==';
    const shared: SharedRemote = {
      profile: { ...emptyRemote('Ozdatest'), hasAvatar: true },
      avatar: { status: 'present', dataUrl: photo },
      writes: [],
    };
    const { engine, storage } = await signedEngine('mascot@example.com', USER_A, shared);
    await storage.setItem(
      StorageKeys.userProfile.key,
      JSON.stringify({ version: 1, id: 'profile', username: 'Ozdatest', hasAvatar: true, mascotId: null, updatedAt: '2026-12-25T00:00:00.000Z' }),
    );
    await writeAvatarCache(storage, USER_A, photo);
    await engine.publishExplicitSharedProfile({
      mascotId: 'player-knight-dj',
      hasAvatar: false,
      avatarRemoved: false,
    });
    shared.avatar = { status: 'present', dataUrl: photo };
    await engine.hydrateSharedProfile();
    const profile = JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!);
    assert.equal(profile.mascotId, 'player-knight-dj');
    assert.equal(profile.hasAvatar, false);
    assert.equal(await readAvatarCache(storage, USER_A), null);
  });

  it('keeps an explicit absence of avatar when a leftover remote photo can still be downloaded', async () => {
    const photo = 'data:image/png;base64,QQ==';
    const shared: SharedRemote = {
      profile: { ...emptyRemote('Ozdatest'), hasAvatar: true },
      avatar: { status: 'present', dataUrl: photo },
      writes: [],
    };
    const { engine, storage } = await signedEngine('none@example.com', USER_A, shared);
    await writeAvatarCache(storage, USER_A, photo);
    await engine.publishExplicitSharedProfile({
      mascotId: null,
      hasAvatar: false,
      avatarRemoved: true,
    });
    shared.avatar = { status: 'present', dataUrl: photo };
    await engine.hydrateSharedProfile();
    const profile = JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!);
    assert.equal(profile.hasAvatar, false);
    assert.equal(profile.mascotId ?? null, null);
    assert.equal(await readAvatarCache(storage, USER_A), null);
  });

  it('keeps a mascot chosen while account settlement is already flushing the previous avatar state', async () => {
    const previousUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const previousAnon = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-fixture';
    setCloudTransferReadersForTests({ transport: async () => 'wifi', wifiOnly: async () => false });
    const photo = 'data:image/png;base64,QQ==';
    const shared: SharedRemote = {
      profile: { ...emptyRemote('Ozdatest'), hasAvatar: true },
      avatar: { status: 'present', dataUrl: photo },
      writes: [],
    };
    try {
      const { engine, storage } = await signedEngine('race@example.com', USER_A, shared);
      await storage.setItem(
        StorageKeys.userProfile.key,
        JSON.stringify({ version: 1, id: 'profile', username: 'Ozdatest', hasAvatar: true, mascotId: null, updatedAt: '2026-12-25T00:00:00.000Z' }),
      );
      await writeAvatarCache(storage, USER_A, photo);
      let armed = true;
      let release: (() => void) | undefined;
      const reached = new Promise<void>((resolve) => {
        release = resolve;
      });
      const original = storage.getItem.bind(storage);
      storage.getItem = async (key) => {
        const value = await original(key);
        if (armed && key === PENDING_AVATAR_KEY && value == null) {
          armed = false;
          release?.();
          await new Promise((resolve) => setTimeout(resolve, 30));
        }
        return value;
      };
      const settling = settleAccountLifecycle(engine);
      await reached;
      assert.equal(
        await commitAvatarChange({
          storage,
          userId: USER_A,
          email: 'race@example.com',
          accessToken: engine.getAccessToken(),
          dataUrl: null,
          mascotId: 'player-knight-dj',
        }),
        'stored',
      );
      await engine.publishExplicitSharedProfile({
        mascotId: 'player-knight-dj',
        hasAvatar: false,
        avatarRemoved: false,
      });
      await settling;
      await engine.hydrateSharedProfile();
      const profile = JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!);
      assert.equal(profile.mascotId, 'player-knight-dj');
      assert.equal(profile.hasAvatar, false);
      assert.equal(shared.profile.mascotId, 'player-knight-dj');
      assert.equal(shared.writes.some((write) => write.patch.mascotId === null && write.patch.hasAvatar === true), false);
    } finally {
      setCloudTransferReadersForTests({ transport: null, wifiOnly: null });
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }
  });

  it('keeps the last same-field intent and the other pending fields after a failed publish', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async () => {
        throw new Error('offline');
      };
    await engine.publishExplicitSharedProfile({ username: 'Un' });
    await engine.publishExplicitSharedProfile({ username: 'Deux', mascotId: 'classic', hasAvatar: true });
    const publication = await readProfilePublication(storage, USER_A);
    assert.equal(publication.requested.username, 'Deux');
    assert.equal(publication.pending.username?.value, 'Deux');
    assert.equal(publication.pending.mascotId?.value, 'classic');
    assert.equal(publication.pending.hasAvatar?.value, true);
    assert.ok((publication.pending.username?.revision ?? 0) > 1);
    attachProfile(auth, shared);
    await engine.hydrateSharedProfile();
    assert.equal(shared.profile.username, 'Deux');
    assert.equal(shared.profile.mascotId, 'classic');
    assert.equal(shared.profile.hasAvatar, true);
    assert.equal(await readPendingSharedProfile(storage, USER_A), null);
  });

  it('restores several pending fields from the session journal after an interruption', async () => {
    const root = await mkdtemp(join(tmpdir(), 'lot03-publish-'));
    const db = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
    try {
      await ensureAccountDirectorySchema(db);
      setProfilePublicationSessionForTests(db);
      const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
      const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
      (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
        async () => {
          throw new Error('offline');
        };
      await engine.publishExplicitSharedProfile({ username: 'Durable', mascotId: 'classic' });
      engine.dispose();
      await db.close();
      const reopened = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
      setProfilePublicationSessionForTests(reopened);
      const again = await readProfilePublication(storage, USER_A);
      assert.equal(again.pending.username?.value, 'Durable');
      assert.equal(again.pending.mascotId?.value, 'classic');
      attachProfile(auth, shared);
      const resumed = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
      await resumed.signIn('a@example.com', 'secret1');
      await resumed.hydrateSharedProfile();
      assert.equal(shared.profile.username, 'Durable');
      assert.equal(shared.profile.mascotId, 'classic');
      await reopened.close();
    } finally {
      setProfilePublicationSessionForTests(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  it('does not publish account A pending work after a switch to B, and restores it for A', async () => {
    const sharedA: SharedRemote = { profile: emptyRemote('Alpha'), avatar: { status: 'absent' }, writes: [] };
    const sharedB: SharedRemote = { profile: emptyRemote('Bravo'), avatar: { status: 'absent' }, writes: [] };
    const auth = new MemoryCloudAuth();
    auth.seed('a@example.com', 'secret1', USER_A);
    auth.seed('b@example.com', 'secret1', USER_B);
    attachProfile(auth, sharedA);
    const storage = new MemoryKeyValueStorage();
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await engine.signIn('a@example.com', 'secret1');
    (auth as MemoryCloudAuth & { publishRemoteProfile?: (patch: SharedProfilePatch) => Promise<void> }).publishRemoteProfile =
      async () => {
        throw new Error('offline');
      };
    await engine.publishExplicitSharedProfile({ username: 'Alpha2' });
    attachProfile(auth, sharedB);
    await engine.signIn('b@example.com', 'secret1');
    await engine.publishExplicitSharedProfile({ username: 'Bravo2' });
    assert.equal(sharedB.profile.username, 'Bravo2');
    assert.equal(sharedA.profile.username, 'Alpha');
    attachProfile(auth, sharedA);
    await engine.signIn('a@example.com', 'secret1');
    await engine.hydrateSharedProfile();
    assert.equal(sharedA.profile.username, 'Alpha2');
    assert.equal((await readProfilePublication(storage, USER_B)).confirmed.username, 'Bravo2');
  });

  it('resolves Dev and Preview edits by the last confirmed remote write when no local intent remains', async () => {
    const shared: SharedRemote = { profile: emptyRemote('Start'), avatar: { status: 'absent' }, writes: [] };
    const dev = await signedEngine('a@example.com', USER_A, shared);
    const preview = await signedEngine('a@example.com', USER_A, shared);
    await Promise.all([
      dev.engine.publishExplicitSharedProfile({ username: 'NomDev' }),
      preview.engine.publishExplicitSharedProfile({ username: 'NomPreview' }),
    ]);
    const winner = shared.profile.username;
    assert.ok(winner === 'NomDev' || winner === 'NomPreview');
    await dev.engine.hydrateSharedProfile();
    await preview.engine.hydrateSharedProfile();
    assert.equal(shared.profile.username, winner);
    assert.equal(JSON.parse((await dev.storage.getItem(StorageKeys.userProfile.key))!).username, winner);
    assert.equal(JSON.parse((await preview.storage.getItem(StorageKeys.userProfile.key))!).username, winner);
  });

  it('uses the session draft as the only sqlite signup source and clears residual copies for that account', async () => {
    const previousRoot = process.env.EXPO_ROUTER_APP_ROOT;
    const root = await mkdtemp(join(tmpdir(), 'lot03-draft-'));
    const db = NodeOpeningsSqlDatabase.open(join(root, 'sqlitepreview-session.db'));
    const storage = new MemoryKeyValueStorage();
    const photo = 'data:image/png;base64,QQ==';
    try {
      await ensureAccountDirectorySchema(db);
      setProfilePublicationSessionForTests(db);
      await storage.setItem('guest-business', 'kept');
      const shared: SharedRemote = {
        profile: { ...emptyRemote('Camille'), hasAvatar: true },
        avatar: { status: 'present', dataUrl: photo },
        writes: [],
      };
      const auth = new MemoryCloudAuth();
      auth.seed('camille@example.com', 'secret1', USER_A);
      attachProfile(auth, shared);
      auth.probeAccount = async () => 'exists';
      const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
      await engine.signIn('camille@example.com', 'secret1');
      await storage.setItem(
        SIGNUP_PROFILE_KEY,
        JSON.stringify({
          [USER_A]: { userId: USER_A, email: 'camille@example.com', username: 'Residuel' },
        }),
      );
      await saveDurableSignupProfile({
        userId: USER_A,
        email: 'camille@example.com',
        username: 'Camille',
        avatarDataUrl: photo,
      });
      process.env.EXPO_ROUTER_APP_ROOT = 'sqlitePreview/app';
      setProfileOwnerGateForTests(() => true);
      assert.equal((await readSignupProfileDraftFor(storage, { id: USER_A, email: 'camille@example.com' }))?.username, 'Camille');
      await savePendingAvatar(storage, 'camille@example.com', photo);
      await engine.hydrateSharedProfile();
      assert.equal(shared.profile.username, 'Camille');
      assert.equal(await readSignupProfileDraftFor(storage, { id: USER_A, email: 'camille@example.com' }), null);
      assert.equal(await storage.getItem('guest-business'), 'kept');
      const residual = await storage.getItem(SIGNUP_PROFILE_KEY);
      assert.equal(residual ? JSON.parse(residual)[USER_A] : undefined, undefined);
      assert.equal(await readPendingAvatar(storage, 'camille@example.com'), null);
    } finally {
      if (previousRoot === undefined) delete process.env.EXPO_ROUTER_APP_ROOT;
      else process.env.EXPO_ROUTER_APP_ROOT = previousRoot;
      setProfilePublicationSessionForTests(null);
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps an unconfirmed signup photo pending after the draft name is applied', async () => {
    const storage = new MemoryKeyValueStorage();
    const photo = 'data:image/png;base64,QQ==';
    await saveDurableSignupProfile({
      userId: USER_A,
      email: 'camille@example.com',
      username: 'Camille',
      avatarDataUrl: photo,
    });
    const shared: SharedRemote = { profile: emptyRemote(null), avatar: { status: 'absent' }, writes: [] };
    const auth = new MemoryCloudAuth();
    auth.seed('camille@example.com', 'secret1', USER_A);
    attachProfile(auth, shared);
    auth.probeAccount = async () => 'exists';
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await engine.signIn('camille@example.com', 'secret1');
    await engine.hydrateSharedProfile();
    assert.equal(shared.profile.username, 'Camille');
    assert.equal((await readPendingAvatar(storage, 'camille@example.com'))?.dataUrl, photo);
    assert.equal(await storage.getItem('guest-business'), null);
  });

  it('honors one 429 deadline across foreground and network resume without a new refresh', async () => {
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
    let refreshes = 0;
    let engine: CloudSyncEngine | null = null;
    try {
      await auth.hydrate();
      globalThis.fetch = async (url) => {
        if (String(url).includes('grant_type=refresh_token')) {
          refreshes += 1;
          return new Response(JSON.stringify({ message: 'rate limit' }), {
            status: 429,
            headers: { 'Retry-After': '30' },
          });
        }
        return Response.json({ message: 'JWT expired' }, { status: 401 });
      };
      assert.equal(await auth.inspectSession(), 'unavailable');
      assert.equal(refreshes, 1);
      engine = new CloudSyncEngine(new MemoryKeyValueStorage(), auth, new MemoryCloudRemote());
      await engine.hydrate();
      setCloudEngineForTests(engine);
      onCloudAppState('active');
      onCloudNetworkOnline();
      await engine.revalidateAuth();
      assert.equal(await auth.inspectSession(), 'unavailable');
      assert.equal(await auth.refreshSession(), false);
      await engine.publishExplicitSharedProfile({ username: 'Bloque' });
      assert.equal(refreshes, 1);
      assert.equal((await auth.getUser())?.id, USER_A);
      assert.ok(auth.retryAfterMs() > 0);
    } finally {
      engine?.dispose();
      globalThis.fetch = originalFetch;
      if (previousUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
      else process.env.EXPO_PUBLIC_SUPABASE_URL = previousUrl;
      if (previousAnon === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = previousAnon;
    }
  });

  it('keeps a newer explicit name and mascot when a suspended hydration resumes over an older draft', async () => {
    const shared: SharedRemote = { profile: emptyRemote(null), avatar: { status: 'absent' }, writes: [] };
    const storage = new MemoryKeyValueStorage();
    await saveDurableSignupProfile({
      userId: USER_A,
      email: 'a@example.com',
      username: 'Alice',
      mascotId: 'fox',
    });
    const auth = new MemoryCloudAuth();
    auth.seed('a@example.com', 'secret1', USER_A);
    attachProfile(auth, shared);
    auth.probeAccount = async () => 'exists';
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const read = (auth as MemoryCloudAuth & { readRemoteProfile?: () => Promise<RemoteSharedProfile | null> }).readRemoteProfile!;
    (auth as MemoryCloudAuth & { readRemoteProfile?: () => Promise<RemoteSharedProfile | null> }).readRemoteProfile = async () => {
      entered?.();
      await held;
      return read();
    };
    const engine = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    const signing = engine.signIn('a@example.com', 'secret1');
    await started;
    const explicit = engine.publishExplicitSharedProfile({ username: 'Newer', mascotId: 'owl' });
    release?.();
    await signing;
    await explicit;
    await engine.hydrateSharedProfile();
    const local = JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!);
    assert.equal(shared.profile.username, 'Newer');
    assert.equal(shared.profile.mascotId, 'owl');
    assert.equal(local.username, 'Newer');
    assert.equal(local.mascotId, 'owl');
    assert.equal(shared.writes.some((write) => write.patch.username === 'Alice' || write.patch.mascotId === 'fox'), false);
    assert.notEqual((await readPendingAvatar(storage, 'a@example.com'))?.mascotId, 'fox');
    engine.dispose();
    const reopened = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await reopened.signIn('a@example.com', 'secret1');
    await reopened.hydrateSharedProfile();
    const restored = JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!);
    assert.equal(shared.profile.username, 'Newer');
    assert.equal(shared.profile.mascotId, 'owl');
    assert.equal(restored.username, 'Newer');
    assert.equal(restored.mascotId, 'owl');
    assert.equal(shared.writes.some((write) => write.patch.username === 'Alice' || write.patch.mascotId === 'fox'), false);
    assert.notEqual((await readPendingAvatar(storage, 'a@example.com'))?.mascotId, 'fox');
  });

  it('does not republish or keep an older draft mascot when the remote profile and a newer mascot already exist', async () => {
    const shared: SharedRemote = {
      profile: { ...emptyRemote('Alice'), mascotId: 'owl', mascotPresent: true },
      avatar: { status: 'absent' },
      writes: [],
    };
    const { auth, engine, storage } = await signedEngine('a@example.com', USER_A, shared);
    await saveDurableSignupProfile({
      userId: USER_A,
      email: 'a@example.com',
      username: 'Alice',
      mascotId: 'fox',
    });
    await savePendingAvatar(storage, 'a@example.com', '', 'mascot', 'fox');
    await engine.publishExplicitSharedProfile({ mascotId: 'owl' });
    shared.writes.length = 0;
    await engine.hydrateSharedProfile();
    assert.equal(shared.profile.mascotId, 'owl');
    assert.equal(shared.writes.some((write) => write.patch.mascotId === 'fox'), false);
    assert.notEqual((await readPendingAvatar(storage, 'a@example.com'))?.mascotId, 'fox');
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).mascotId, 'owl');
    engine.dispose();
    attachProfile(auth, shared);
    const reopened = new CloudSyncEngine(storage, auth, new MemoryCloudRemote());
    await reopened.signIn('a@example.com', 'secret1');
    await reopened.hydrateSharedProfile();
    assert.equal(shared.profile.mascotId, 'owl');
    assert.equal(shared.writes.some((write) => write.patch.mascotId === 'fox'), false);
    assert.notEqual((await readPendingAvatar(storage, 'a@example.com'))?.mascotId, 'fox');
    assert.equal(JSON.parse((await storage.getItem(StorageKeys.userProfile.key))!).mascotId, 'owl');
  });

  it('keeps the profile screen, signup screen, and avatar lifecycle on the publication manager', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const profile = await readFile(join(here, '../../../app/utilisateur.tsx'), 'utf8');
    const signup = await readFile(join(here, '../../../app/creer-compte.tsx'), 'utf8');
    const lifecycle = await readFile(join(here, '../../cloud/accountLifecycle.ts'), 'utf8');
    assert.match(profile, /publishExplicitSharedProfile/);
    assert.match(signup, /publishExplicitSharedProfile/);
    assert.match(lifecycle, /publishExplicitSharedProfile/);
  });
});
