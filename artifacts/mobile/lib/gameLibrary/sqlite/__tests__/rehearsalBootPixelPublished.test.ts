/**
 * Lot 02C audit — product path without Node/Lab privileges.
 *
 * Reproduces the Pixel vc4 published state Florian tested:
 * marker 2, guest owner, SQLite published, 100 games, 2 folders,
 * isolated seal, valid preferences — then opens the real product store
 * through createPublishedStorageBundle / openPublishedStore.
 *
 * Critical: KV is NOT MemoryKeyValueStorage and NOT Storage Lab.
 * Prior Node tests passed only because MemoryKV + process.release=node
 * satisfied openPublishedStore's synthetic_only gate; Android Rehearsal
 * uses AsyncStorage and was refused.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  __setProductRehearsalRuntimeForTests,
  isProductRehearsalRuntime,
} from '../isolatedRuntime.ts';
import { openPublishedStore } from '../publishedStore.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
} from '../productRehearsalSession.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { lab } from './lab02c.ts';
import { startupFailure, StartupBlocked } from '../../../storage/runStorageMigrations.ts';

/** AsyncStorage-shaped adapter: implements KeyValueStorage but is NOT MemoryKV. */
class AsyncLikeKeyValueStorage implements KeyValueStorage {
  private readonly inner: MemoryKeyValueStorage;
  constructor(inner: MemoryKeyValueStorage = new MemoryKeyValueStorage()) {
    this.inner = inner;
  }
  getItem(key: string) {
    return this.inner.getItem(key);
  }
  setItem(key: string, value: string) {
    return this.inner.setItem(key, value);
  }
  removeItem(key: string) {
    return this.inner.removeItem(key);
  }
  updateItem(key: string, update: (current: string | null) => string | null) {
    return this.inner.updateItem(key, update);
  }
  multiRemove(keys: string[]) {
    return this.inner.multiRemove(keys);
  }
  getAllKeys() {
    return this.inner.getAllKeys();
  }
  /** Copy keys from a Memory/Saturated seed used by lab(). */
  static async from(seed: KeyValueStorage): Promise<AsyncLikeKeyValueStorage> {
    const wrap = new AsyncLikeKeyValueStorage();
    const keys = seed.getAllKeys ? await seed.getAllKeys() : [];
    for (const key of keys) {
      const value = await seed.getItem(key);
      if (value != null) await wrap.setItem(key, value);
    }
    return wrap;
  }
}

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

test('openPublishedStore refuses AsyncLike KV without product rehearsal (Stable safety)', async () => {
  __setProductRehearsalRuntimeForTests(false);
  assert.equal(isProductRehearsalRuntime(), false);
  const d = await lab(2);
  try {
    await d.run();
    const kv = await AsyncLikeKeyValueStorage.from(d.kv);
    assert.equal(kv instanceof MemoryKeyValueStorage, false);
    await assert.rejects(() => openPublishedStore(d.db, 'guest', kv), /synthetic_only/);
  } finally {
    await d.db.close();
  }
});

test('openPublishedStore accepts AsyncLike KV on product rehearsal (Android path)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(2);
  try {
    await d.run();
    const kv = await AsyncLikeKeyValueStorage.from(d.kv);
    assert.equal(kv instanceof MemoryKeyValueStorage, false);
    const store = await openPublishedStore(d.db, 'guest', kv);
    const page = await store.browse('child', null, '');
    assert.equal(page.games.length, 2);
    store.retire();
  } finally {
    await d.db.close();
  }
});

test('Pixel published state: 100 games / 2 folders / marker 2 / seal / prefs via product bundle', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(100);
  try {
    await d.run();
    // Pixel residue: valid product preferences + marker already present from lab().
    d.kv.locked = false;
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await d.kv.inject(key, value);
    }
    assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
    assert.equal(await d.kv.getItem(CLOUD_ACTIVE_USER_KEY), 'guest');
    const seal = await d.db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='fixture.02c'",
    );
    assert.equal(seal?.value, 'isolated');

    const kv = await AsyncLikeKeyValueStorage.from(d.kv);
    const bundle = await createPublishedStorageBundle(
      {
        owner: 'guest',
        kv,
        db: d.db,
        reopen: () => d.reopen(),
      },
      'rehearsal',
    );
    const library = getActiveGameLibraryStore();
    assert.equal(library, bundle.library);
    const root = await library.browse(null, null);
    // lab fixture: folders root + child (2), games under child.
    assert.ok(root.folders.length >= 1);
    const child = await library.browse('child', null);
    assert.equal(child.games.length, 25); // page size
    assert.ok(child.nextCursor);
    // Walk pages until all 100 games are visible (Pixel checklist: library readable).
    let seen = child.games.length;
    let cursor: string | null = child.nextCursor ?? null;
    while (cursor) {
      const page = await library.browse('child', cursor);
      seen += page.games.length;
      cursor = page.nextCursor ?? null;
    }
    assert.equal(seen, 100);
    const search = await library.searchPage({}, { limit: 10 });
    assert.equal(search.items.length, 10);
    const game = await library.getGame('g0');
    assert.ok(game);
    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('bootstrap + second boot on published Pixel-like AsyncLike state reaches ready', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(100);
  try {
    await d.run();
    d.kv.locked = false;
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await d.kv.inject(key, value);
    }
    const kv = await AsyncLikeKeyValueStorage.from(d.kv);
    const first = await bootstrapProductRehearsalWorkspace({
      kv,
      openDb: async () => d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(first.stage, 'ready');
    assert.equal(first.published, true);
    assert.equal(first.technicalCause, null);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const second = await bootstrapProductRehearsalWorkspace({
      kv,
      openDb: async () => d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(second.stage, 'ready');
    const session = await ensureProductRehearsalSession({
      kv,
      openDb: async () => d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(session.attached, true);
    assert.equal(session.migrated, false);
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('startupFailure preserves synthetic_only as technicalCause (not opaque unknown)', () => {
  const blocked = startupFailure(new Error('synthetic_only'));
  assert.ok(blocked instanceof StartupBlocked);
  assert.equal(blocked.reason, 'interrupted');
  assert.equal(blocked.technicalCause, 'synthetic_only');
  assert.notEqual(blocked.reason, 'unknown');
});
