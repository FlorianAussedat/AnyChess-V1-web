/**
 * Lot 0 persistent fixtures produced by vc10 and vc11.
 * The current revision opens a copy of those durable files. It does not
 * regenerate the old state.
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
import {
  resumeWorkspaceRestore,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { control } from '../recoveryBlobs.ts';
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

const fixtureRoot = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/lot0');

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

function loadManifest(revision: 'vc10' | 'vc11') {
  const dir = join(fixtureRoot, revision);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    sourceRevision: string;
    files: Record<string, string>;
    state: {
      restoreError: string | null;
      intentPresent: boolean;
      generation: string;
      gamesG7: number;
      gamesG8: number;
      sourceTitle: string;
      targetTitle: string;
      journalState: string | null;
      journalCursor: string | null;
      scoreEvents: number;
      status: { pending: boolean; cursor?: number; phase?: string; source?: number; target?: number };
    };
  };
  for (const [name, expected] of Object.entries(manifest.files)) {
    assert.equal(sha256(join(dir, name)), expected, revision + ' ' + name);
  }
  return { dir, manifest };
}

function installScoreFile(scorePath: string) {
  const original = ExpoOpeningsSqlDatabase.open;
  let opened: NodeOpeningsSqlDatabase | null = null;
  ExpoOpeningsSqlDatabase.open = (async () => {
    if (opened?.usable) return opened as unknown as ExpoOpeningsSqlDatabase;
    opened = NodeOpeningsSqlDatabase.open(scorePath);
    return opened as unknown as ExpoOpeningsSqlDatabase;
  }) as typeof ExpoOpeningsSqlDatabase.open;
  return {
    restore() {
      ExpoOpeningsSqlDatabase.open = original;
    },
    async close() {
      if (opened?.usable) await opened.close();
    },
  };
}

async function openFixture(revision: 'vc10' | 'vc11') {
  const { dir, manifest } = loadManifest(revision);
  const work = mkdtempSync(join(tmpdir(), 'lot0-' + revision + '-'));
  for (const name of ['corpus.db', 'score.db']) copyFileSync(join(dir, name), join(work, name));
  const kvDump = JSON.parse(readFileSync(join(dir, 'kv.json'), 'utf8')) as Record<string, string>;
  const kv = new AsyncLikeKeyValueStorage();
  for (const [key, value] of Object.entries(kvDump)) await kv.setItem(key, value);
  const d = await lab(0, { path: join(work, 'corpus.db'), text: null });
  d.kv.locked = false;
  const score = installScoreFile(join(work, 'score.db'));
  const port = Object.assign(d, {
    owner: 'guest' as const,
    kv,
    score: {
      snapshot: snapshotScoreForBackup,
      stage: stageScoreRestore,
      commit: commitScoreRestore,
    },
  });
  return { d, kv, port, score, manifest, work };
}

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

test('vc10 fixture keeps the durable state left by the old restore entry', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openFixture('vc10');
  try {
    assert.equal(fixture.manifest.sourceRevision, '6e587308e503809bc928bcff43bd73cf51256fbf');
    assert.equal(fixture.manifest.state.restoreError, "unsupported WHERE clause: key='fixture.02c'");
    assert.equal(fixture.manifest.state.generation, '8');
    assert.equal(fixture.manifest.state.intentPresent, false);
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '8');
    assert.equal(await control(fixture.d.db, 'guest', 'restore_intent'), '');
    const title = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=8 AND id='g0'",
    );
    assert.equal(title?.name, 'Lot0-Target-Title');
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    assert.equal((await snapshotScoreForBackup('guest')).length, 1);
    const status = await workspaceRestoreStatus(fixture.port);
    assert.equal(status.pending, false);
  } finally {
    fixture.score.restore();
    await fixture.score.close();
    await fixture.d.db.close();
  }
});

test('vc11 fixture resumes G7 to G8 from durable cursor 500', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const fixture = await openFixture('vc11');
  const copyCursors: number[] = [];
  try {
    assert.equal(fixture.manifest.sourceRevision, 'c954aa3a604db928238ed7bb62fb4c6f061c5115');
    const before = await workspaceRestoreStatus(fixture.port);
    assert.equal(before.pending, true);
    if (before.pending) {
      assert.equal(before.phase, 'copying');
      assert.equal(before.cursor, 500);
      assert.equal(before.source, 7);
      assert.equal(before.target, 8);
    }
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '7');
    assert.ok(await control(fixture.d.db, 'guest', 'restore_intent'));
    const drift = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=7 AND id='g0'",
    );
    assert.equal(drift?.name, 'Lot0-Drift-Title');
    assert.equal((await snapshotScoreForBackup('guest')).length, 1);

    const resumed = await resumeWorkspaceRestore({
      ...fixture.port,
      point: async (stage, cursor) => {
        if (stage === 'after_commit') copyCursors.push(cursor);
      },
    });
    assert.equal(resumed.verified, true);
    assert.equal(resumed.generation, 8);
    assert.ok(copyCursors.includes(500) || before.pending && before.cursor === 500, 'resume did not read durable cursor 500');
    assert.ok(copyCursors.some((cursor) => cursor > 500), 'resume did not commit past cursor 500');
    for (let i = 1; i < copyCursors.length; i++) {
      assert.ok(copyCursors[i]! >= copyCursors[i - 1]!, 'resume cursor regressed');
    }
    assert.equal(await control(fixture.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(fixture.d.db, 'guest', 'active_generation'), '8');
    const title = await fixture.d.db.getFirst<{ name: string }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=8 AND id='g0'",
    );
    assert.equal(title?.name, 'Lot0-Target-Title');
    const kept = await fixture.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=7",
    );
    assert.equal(kept?.n, 1001);
    assert.equal((await snapshotScoreForBackup('guest')).length, 1);

    for (const key of await fixture.kv.getAllKeys()) {
      const value = await fixture.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    setOpeningsSqliteForTests(fixture.d.db);
    clearProductRehearsalSession();
    setActiveGameLibraryStore(null);
    const session = await ensureProductRehearsalSession();
    assert.equal(session.attached, true);
    assert.ok(getProductRehearsalPort());
    const store = getActiveGameLibraryStore();
    assert.equal((await store.getGame('g0'))?.displayName, 'Lot0-Target-Title');
  } finally {
    fixture.score.restore();
    await fixture.score.close();
    await fixture.d.db.close();
  }
});
