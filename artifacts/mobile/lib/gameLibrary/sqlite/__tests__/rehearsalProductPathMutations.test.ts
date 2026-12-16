/**
 * Product-path mutations without Node/Lab privileges (AsyncLike KV).
 * Complements rehearsalBootPixelPublished: rename, move, annotate, preferences.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { lab } from './lab02c.ts';
import { DEVICE_PREFERENCES_KEY } from '../../../cloud/syncableKeys.ts';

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

async function publishedBundle(n = 20) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const kv = await AsyncLikeKeyValueStorage.from(d.kv);
  assert.equal(kv instanceof MemoryKeyValueStorage, false);
  const bundle = await createPublishedStorageBundle(
    { owner: 'guest', kv, db: d.db, reopen: () => d.reopen() },
    'rehearsal',
  );
  return { d, kv, bundle, library: getActiveGameLibraryStore() };
}

test('AsyncLike product path: rename + move + annotate + delete synthetic game', async () => {
  const { d, kv, library, bundle } = await publishedBundle(8);
  try {
    const before = await library.getGame('g0');
    assert.ok(before);
    await library.renameGame('g0', 'Renamed AsyncLike');
    const renamed = await library.getGame('g0');
    assert.equal(renamed?.displayName, 'Renamed AsyncLike');

    const folders = await library.browse(null, null);
    assert.ok(folders.folders.some((f) => f.id === 'root'));
    await library.moveGame('g1', 'root');
    const moved = await library.getGame('g1');
    assert.equal(moved?.folderId, 'root');

    // Annotations go through rehearsal edit path (private editPublished → annotate).
    const { applyRehearsalEdit } = await import('../rehearsalEdits.ts');
    const port = (library as unknown as { rehearsal?: import('../workspaceRecovery.ts').RecoveryPort })
      .rehearsal;
    assert.ok(port);
    await applyRehearsalEdit(
      port,
      {
        kind: 'annotate',
        id: 'g2',
        annotations: [
          {
            kind: 'board',
            updatedAt: Date.now(),
            payload: { arrows: ['Ge2e4'], squares: ['Re4'], comment: 'async-like' },
          },
        ],
      },
      async () => {},
    );
    // TEST-11: the product session must reattach the store. The test does not
    // rebuild the published bundle after the annotation.
    const { ensureProductRehearsalSession, getProductRehearsalPort } = await import(
      '../productRehearsalSession.ts'
    );
    const session = await ensureProductRehearsalSession({
      kv,
      openDb: async () => d.db,
      reopen: () => d.reopen(),
    });
    assert.equal(session.attached, true);
    assert.ok(getProductRehearsalPort());
    const library2 = getActiveGameLibraryStore();
    const annotated = await library2.getGame('g2');
    const annotations = (annotated as { annotations?: Array<{ payload?: { arrows?: string[]; squares?: string[]; comment?: string } }> } | null)?.annotations ?? [];
    assert.equal(annotations.length, 1);
    assert.deepEqual(annotations[0]?.payload?.arrows, ['Ge2e4']);
    assert.deepEqual(annotations[0]?.payload?.squares, ['Re4']);
    assert.equal(annotations[0]?.payload?.comment, 'async-like');
    assert.equal(annotated?.id, 'g2');

    await library2.deleteGame('g3');
    assert.equal(await library2.getGame('g3'), null);

    // Generation / published backend still live after mutations.
    const page = await library2.browse('child', null);
    assert.ok(page.games.length >= 1);
    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('AsyncLike product path: preference document remains readable after publish', async () => {
  const { d, kv, bundle } = await publishedBundle(4);
  try {
    const raw = await kv.getItem(DEVICE_PREFERENCES_KEY);
    assert.ok(raw);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.equal(typeof parsed.syncOnWifiOnly, 'boolean');
    // Pref writers stay gated; we only prove the published path did not wipe prefs.
    for (const key of Object.keys(pixelVc2PreferenceFixtures())) {
      assert.ok(await kv.getItem(key));
    }
    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});
