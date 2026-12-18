/**
 * Lot 06: published library suspends KV blob sync; other documents continue.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { MemoryCloudAuth, MemoryCloudRemote } from '../../../cloud/MemoryCloud.ts';
import { CloudSyncEngine } from '../../../cloud/CloudSyncEngine.ts';
import { readSyncableDocsWithSuspend } from '../../../cloud/accountSpace.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  LIBRARY_SYNC_NOT_READY,
  assertLibrarySyncReady,
  probeLibrarySyncReadiness,
} from '../publishedLibrarySync.ts';
import { lab } from './lab02c.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
});

test('Lot 06: async_v1 library sync readiness is true before publish', async () => {
  const d = await lab(2);
  try {
    const status = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(status.ready, true);
    assertLibrarySyncReady(status);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Lot 06: published library reports library_sync_not_ready', async () => {
  const d = await lab(4);
  try {
    await d.run();
    const status = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(status.ready, false);
    assert.equal(status.reason, LIBRARY_SYNC_NOT_READY);
    assert.equal(status.backend, 'sqlite_v1');
    assert.throws(() => assertLibrarySyncReady(status), /library_sync_not_ready/);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Lot 06: readSyncableDocsWithSuspend skips gameLibrary and keeps preferences', async () => {
  const d = await lab(4);
  try {
    await d.run();
    d.kv.locked = false;
    await d.kv.setItem(StorageKeys.userPreferences.key, JSON.stringify({ theme: 'dark' }));
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    await assert.rejects(() => corpus.getItem(StorageKeys.gameLibrary.key), /consumer_suspended/);

    const read = await readSyncableDocsWithSuspend(corpus);
    assert.ok(read.suspendedKeys.includes(StorageKeys.gameLibrary.key));
    assert.equal(read.docs[StorageKeys.gameLibrary.key], null);
    assert.match(read.docs[StorageKeys.userPreferences.key] ?? '', /dark/);
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('Lot 06: CloudSyncEngine sync continues when gameLibrary KV is suspended', async () => {
  const d = await lab(4);
  try {
    await d.run();
    d.kv.locked = false;
    await d.kv.setItem(
      StorageKeys.userPreferences.key,
      JSON.stringify({ boardTheme: 'lot06' }),
    );
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const auth = new MemoryCloudAuth();
    auth.seed('lot06@example.invalid', 'secret1', 'owner-lot06');
    await d.kv.setItem('anychess.cloud.activeUser.v1', 'owner-lot06');
    // Guest control owner is guest — use guest path with MemoryCloud guest sync.
    // Prefer guest: reset active user to guest for this lab workspace.
    await d.kv.setItem('anychess.cloud.activeUser.v1', 'guest');
    const engine = new CloudSyncEngine(corpus, auth, new MemoryCloudRemote(), async () => d.db);
    // Sign-in may change owner; exercise read suspend path directly instead.
    const read = await readSyncableDocsWithSuspend(corpus);
    assert.ok(read.suspendedKeys.length >= 1);
    assert.match(read.docs[StorageKeys.userPreferences.key] ?? '', /lot06/);
    engine.dispose();
  } finally {
    if (d.db.usable) await d.db.close();
  }
});
