import { device, freshStores, populate, pgn, revise, large, type Device } from './vc30Fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { SupabaseCloudAuth } from '../../cloud/SupabaseCloud.ts';
import { CloudSyncEngine } from '../../cloud/CloudSyncEngine.ts';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../cloud/MemoryCloud.ts';
import { readSyncableDocs } from '../../cloud/accountSpace.ts';
import {
  CLOUD_ACTIVE_USER_KEY as active,
  CLOUD_SESSION_KEY as session,
  cloudWorkspaceKey,
} from '../../cloud/syncableKeys.ts';
import {
  installPersonalPgnGuard,
  personalPgnWritesBlocked,
} from '../../repertoire/personalPgnAccess.ts';
import { readRescuePage, recoveryReason } from '../runStorageMigrations.ts';
import { writeSnapshot } from '../snapshotStorage.ts';
import { StorageKeys } from '../StorageKeys.ts';
const path = () => mkdtempSync(tmpdir() + '/guest-') + '/test.db';
async function contents(d: Device) {
  const docs = await readSyncableDocs(d.store);
  return Object.fromEntries(
    Object.entries(docs).filter(
      ([k, v]) => v !== null && /repertoire|openingStats|openingLineMastery|gameLibrary/.test(k),
    ),
  );
}
function client(d: Device) {
  const auth = new MemoryCloudAuth();
  for (const id of ['a', 'b']) auth.seed(id + '@example.org', 'example', id);
  const login = auth.signIn.bind(auth);
  auth.signIn = async (email, password) => {
    const response = await login(email, password);
    if (response.ok)
      await d.raw.setItem(
        session,
        JSON.stringify({ user: response.user, accessToken: 'synthetic' }),
      );
    return response;
  };
  const engine = new CloudSyncEngine(d.store, auth, new MemoryCloudRemote(), d.provider);
  installPersonalPgnGuard(() => assert.equal(personalPgnWritesBlocked(engine.getState()), false));
  return engine;
}
test('fresh guest, offline revisions, repeated file reopen, A B A guest', async (t) => {
  const file = path();
  let d = await device(file);
  await d.inspect();
  let engine = client(d);
  t.after(() => {
    engine.dispose();
    installPersonalPgnGuard(null);
  });
  await engine.hydrate();
  const initial = await populate(d, 'guest');
  let guest = await contents(d);
  assert.ok(JSON.stringify(guest).includes(initial.revision.event.id));
  assert.ok(JSON.stringify(guest).includes(initial.game.verifiedIds[0]));
  for (let i = 1; i <= 3; i++) {
    engine.dispose();
    await d.db.close();
    d = await device(file, d.raw);
    await d.inspect();
    engine = client(d);
    await engine.hydrate();
    await d.repertoire.ensureLoaded();
    assert.deepEqual(await contents(d), guest);
    assert.equal((await readRescuePage(0, d.raw, d.db)).pgn, pgn('guest'));
    const { event } = await revise(d, initial.file.id, i);
    guest = await contents(d);
    assert.ok(JSON.stringify(guest).includes(event.id));
  }
  const login = async (id: string) => {
    const result = await engine.signIn(id + '@example.org', 'example');
    assert.equal(result.ok, true, JSON.stringify(result));
    await d.inspect();
  };
  await d.repertoire.ensureLoaded();
  await login('a');
  await assert.rejects(d.repertoire.createFolder('stale', 'white'), /owner_changed/);
  assert.deepEqual(await contents(d), {});
  await populate({ ...d, ...freshStores(d) }, 'a');
  const a = await contents(d);
  await login('b');
  assert.deepEqual(await contents(d), {});
  await populate({ ...d, ...freshStores(d) }, 'b');
  await login('a');
  assert.deepEqual(await contents(d), a);
  assert.equal((await engine.signOut()).ok, true);
  assert.deepEqual(await contents(d), guest);
  await d.inspect();
  await d.db.close();
});
test('vc30 compressed library, historical guest chunks, quota and exact PGNs', async () => {
  const d = await device();
  await d.raw.setItem(StorageKeys.schemaVersion.key, '2');
  await populate(d, 'vc30');
  const text = await large(d, 100);
  await assert.rejects(d.inspect(), { reason: 'owner' });
  const key = cloudWorkspaceKey('guest');
  const docs = await readSyncableDocs(d.store);
  await writeSnapshot(d.raw, key, JSON.stringify({ ownerId: 'guest', origin: 'guest', docs }));
  assert.match((await d.raw.getItem(key))!, /^@anychess\/snapshot-chunks/);
  d.raw.compressed = 0;
  d.raw.saturated = true;
  await d.inspect();
  assert.ok(d.raw.compressed > 0);
  assert.equal(await d.store.getItem(StorageKeys.gameLibrary.key), text);
  assert.deepEqual(await readSyncableDocs(d.store), docs);
  await d.db.close();
});
test('vc30 expired token with or without refresh, disconnected owner and rescue', async () => {
  const d = await device();
  await d.raw.setItem(StorageKeys.schemaVersion.key, '2');
  await d.raw.setItem(active, 'a');
  await populate(d, 'a');
  const before = await contents(d);
  for (const refreshToken of ['synthetic', null]) {
    await d.raw.setItem(
      session,
      JSON.stringify({
        user: { id: 'a', email: 'a@example.org' },
        accessToken: 'expired',
        expiresAt: 1,
        refreshToken,
      }),
    );
    await d.inspect();
    class OfflineAuth extends SupabaseCloudAuth {
      get configured() {
        return true;
      }
      async refreshSession() {
        return false;
      }
    }
    const auth = new OfflineAuth({
      load: async () => JSON.parse((await d.raw.getItem(session))!),
      save: async () => assert.fail('unexpected session write'),
    });
    const remote = new MemoryCloudRemote();
    remote.listDocuments = async () => {
      throw Error('Network request failed');
    };
    const engine = new CloudSyncEngine(d.store, auth, remote, d.provider);
    try {
      await engine.hydrate();
      assert.equal(engine.getState().user?.id, 'a');
      assert.equal(personalPgnWritesBlocked(engine.getState()), false);
      assert.deepEqual(await contents(d), before);
    } finally {
      engine.dispose();
    }
  }
  await d.raw.setItem(StorageKeys.gameLibrary.key, '{');
  await assert.rejects(d.inspect(), { reason: 'invalid' });
  d.raw.saturated = true;
  assert.equal((await readRescuePage(0, d.raw, d.db)).pgn, pgn('a'));
  d.raw.saturated = false;
  await d.raw.setItem('anychess.cloud.workspaceGeneration.v1', JSON.stringify({ ownerId: 'b' }));
  await assert.rejects(readRescuePage(0, d.raw, d.db), { reason: 'owner' });
  await d.raw.removeItem(session);
  await assert.rejects(d.inspect(), { reason: 'owner' });
  await assert.rejects(readRescuePage(0, d.raw, d.db), { reason: 'owner' });
  await d.raw.setItem(active, 'guest');
  await assert.rejects(d.inspect(), { reason: 'owner' });
  assert.notEqual(recoveryReason('owner', 'fr'), recoveryReason('owner', 'en'));
  await d.db.close();
});
test(
  'nested failure poisons outer only, rollback failure retires connection',
  { timeout: 5000 },
  async () => {
    const file = path(),
      d = await device(file);
    await d.db.exec('CREATE TABLE sample(id INTEGER)');
    const work = d.db.withTransaction(async (tx) => {
      await tx.withTransaction((child) => child.run('INSERT INTO sample VALUES (1)'));
      await assert.rejects(
        tx.withTransaction(async () => {
          throw Error('nested');
        }),
      );
    });
    const writer = d.db.run('INSERT INTO sample VALUES (2)');
    await assert.rejects(work, /nested_rollback/);
    await writer;
    d.metrics.failRollback = true;
    await assert.rejects(
      d.db.withTransaction(async (tx) => {
        await tx.run('INSERT INTO sample VALUES (3)');
        throw Error('original');
      }),
      /original/,
    );
    await assert.rejects(d.db.exec('SELECT 1'), /expired/);
    const next = await device(file);
    assert.deepEqual(
      (await next.db.getAll('SELECT id FROM sample')).map((r) => r.id),
      [2],
    );
    await next.db.close();
  },
);

test('vc30 explicit guest and contradictory parked account', async () => {
  for (const ambiguous of [true, false]) {
    const d = await device();
    await d.raw.setItem(StorageKeys.schemaVersion.key, '2');
    await d.raw.setItem(active, 'guest');
    await populate(d, 'prior');
    const docs = await readSyncableDocs(d.store);
    if (ambiguous) {
      for (const ownerId of ['a', 'guest'])
        await d.store.setItem(
          cloudWorkspaceKey(ownerId),
          JSON.stringify({ ownerId, origin: ownerId === 'a' ? 'account' : 'guest', docs }),
        );
      await assert.rejects(d.inspect(), { reason: 'owner' });
      await assert.rejects(readRescuePage(0, d.raw, d.db), { reason: 'owner' });
    } else await d.inspect();
    assert.deepEqual(await readSyncableDocs(d.store), docs);
    await d.db.close();
  }
});
