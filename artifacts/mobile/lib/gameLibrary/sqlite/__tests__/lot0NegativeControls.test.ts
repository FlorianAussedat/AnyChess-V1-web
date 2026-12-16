/**
 * Lot 0 negative controls.
 * Each case applies a positive guarantee to a deliberately violated state.
 * The suite stays green only when those guarantees fail.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { resumeWorkspaceRestore } from '../workspaceRecovery.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  snapshotScoreForBackup,
  stageScoreRestore,
  commitScoreRestore,
} from '../../../openingScore/store.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { getActiveGameLibraryStore, setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/lot0/vc11');

class AsyncLikeKeyValueStorage implements KeyValueStorage {
  private readonly inner = new MemoryKeyValueStorage();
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
}

function sha256(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function expectGuaranteeFailure(name: string, run: () => void) {
  let failed = false;
  try {
    run();
  } catch {
    failed = true;
  }
  assert.equal(failed, true, name + ' did not fail');
}

async function openVc11() {
  const manifest = JSON.parse(readFileSync(join(fixtureRoot, 'manifest.json'), 'utf8')) as {
    files: Record<string, string>;
  };
  for (const [name, expected] of Object.entries(manifest.files)) {
    assert.equal(sha256(join(fixtureRoot, name)), expected, name);
  }
  const work = mkdtempSync(join(tmpdir(), 'lot0-negative-'));
  for (const name of ['corpus.db', 'score.db']) copyFileSync(join(fixtureRoot, name), join(work, name));
  const kvDump = JSON.parse(readFileSync(join(fixtureRoot, 'kv.json'), 'utf8')) as Record<string, string>;
  const kv = new AsyncLikeKeyValueStorage();
  for (const [key, value] of Object.entries(kvDump)) await kv.setItem(key, value);
  const d = await lab(0, { path: join(work, 'corpus.db'), text: null });
  d.kv.locked = false;
  const original = ExpoOpeningsSqlDatabase.open;
  let opened: NodeOpeningsSqlDatabase | null = null;
  ExpoOpeningsSqlDatabase.open = (async () => {
    if (opened?.usable) return opened as unknown as ExpoOpeningsSqlDatabase;
    opened = NodeOpeningsSqlDatabase.open(join(work, 'score.db'));
    return opened as unknown as ExpoOpeningsSqlDatabase;
  }) as typeof ExpoOpeningsSqlDatabase.open;
  const port = Object.assign(d, {
    owner: 'guest' as const,
    kv,
    score: {
      snapshot: snapshotScoreForBackup,
      stage: stageScoreRestore,
      commit: commitScoreRestore,
    },
  });
  return {
    d,
    kv,
    port,
    async close() {
      ExpoOpeningsSqlDatabase.open = original;
      if (opened?.usable) await opened.close();
      await d.db.close();
    },
  };
}

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

test('skipped rename fails the restored-title guarantee on the vc11 fixture', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openVc11();
  try {
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    expectGuaranteeFailure('rename', () => {
      assert.equal(drift?.name, 'Lot0-Target-Title');
    });
  } finally {
    await fixture.close();
  }
});

test('a stuck copy cursor fails the progress guarantee', () => {
  const stuck = [500, 500, 500];
  expectGuaranteeFailure('progress', () => {
    assert.ok(stuck.includes(500), 'initial durable cursor 500 was not read');
    assert.ok(stuck.some((cursor) => cursor > 500), 'no later commit advanced past cursor 500');
  });
});

test('a cleared session fails the reattachment guarantee after vc11 resume', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openVc11();
  try {
    const resumed = await resumeWorkspaceRestore(fixture.port);
    assert.equal(resumed.verified, true);
    assert.equal(resumed.generation, 8);
    for (const key of await fixture.kv.getAllKeys()) {
      const value = await fixture.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    setOpeningsSqliteForTests(fixture.d.db);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const session = await ensureProductRehearsalSession();
    assert.equal(session.attached, true);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    expectGuaranteeFailure('reattachment-port', () => {
      assert.ok(getProductRehearsalPort());
    });
    let storeFailed = false;
    try {
      const store = getActiveGameLibraryStore();
      assert.equal((await store.getGame('g0'))?.displayName, 'Lot0-Target-Title');
    } catch {
      storeFailed = true;
    }
    assert.equal(storeFailed, true, 'reattachment-store did not fail');
  } finally {
    await fixture.close();
  }
});
