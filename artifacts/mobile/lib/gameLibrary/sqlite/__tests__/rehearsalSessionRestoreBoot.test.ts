/**
 * Product boot recovery of a durable restore_intent.
 *
 * Uses the Expo serial queue and a non-Memory KV, the same shape as the
 * rehearsal package. Does not raise the stall watchdog, reset storage, or
 * clear restore_intent without a verified resume.
 *
 * Lot 0 (TEST-06, TEST-07, TEST-08/09, TEST-10/17): renameGame is the mutation
 * under test, cursor 500 is read before any later commit, score is non-empty,
 * diagnostics without a port are shared, and the poller stops in finally.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test, type TestContext } from 'node:test';
import { lab } from './lab02c.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
  workspaceRestoreStatus,
} from '../workspaceRecovery.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';
import {
  clearProductRehearsalSession,
  ensureProductRehearsalSession,
  getLastRehearsalRestoreRecovery,
  getRehearsalRestoreDiagnosticSample,
  readRehearsalRestoreDiagnostics,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { control } from '../recoveryBlobs.ts';
import { applyRehearsalEdit } from '../rehearsalEdits.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import {
  getRehearsalBootProgress,
  noteRehearsalSessionSubstep,
  resetRehearsalBootProgress,
} from '../productRehearsalBootProgress.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  appendScoreEvent,
  snapshotScoreForBackup,
  stageScoreRestore,
  commitScoreRestore,
} from '../../../openingScore/store.ts';
import { buildOpeningLineIdentity } from '../../../openingStats/identity.ts';
import { sha256Hex } from '../fingerprints.ts';
import { setOpeningsSqliteForTests } from '../../../openingsSqlite/openingsDbSingleton.ts';
import { rawAsyncKeyValueStorage } from '../../../storage/AsyncKeyValueStorage.ts';
import { followLabConnections } from './lot0Connections.ts';
import {
  assertDurableProgress,
  assertRestoredTitle,
  assertScoreEvents,
  bounded,
  businessDigest,
  observeJournal,
  readJournal,
  scoreDigest,
} from './lot0Assertions.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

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
  static async from(seed: KeyValueStorage) {
    const wrap = new AsyncLikeKeyValueStorage();
    const keys = seed.getAllKeys ? await seed.getAllKeys() : [];
    for (const key of keys) {
      const value = await seed.getItem(key);
      if (value != null) await wrap.setItem(key, value);
    }
    return wrap;
  }
}

function installScoreDb() {
  const dir = mkdtempSync(join(tmpdir(), 'rehearsal-score-'));
  const paths = new Map<string, string>();
  const opened = new Map<string, NodeOpeningsSqlDatabase>();
  const original = ExpoOpeningsSqlDatabase.open;
  ExpoOpeningsSqlDatabase.open = (async (filename?: string) => {
    const key = String(filename ?? 'score').replace(/[^\w.-]+/g, '_');
    const live = opened.get(key);
    if (live?.usable) return live as unknown as ExpoOpeningsSqlDatabase;
    let path = paths.get(key);
    if (!path) {
      path = join(dir, key);
      paths.set(key, path);
    }
    const db = NodeOpeningsSqlDatabase.open(path);
    opened.set(key, db);
    return db as unknown as ExpoOpeningsSqlDatabase;
  }) as typeof ExpoOpeningsSqlDatabase.open;
  return {
    dir,
    pathFor(filename: string) {
      return paths.get(filename.replace(/[^\w.-]+/g, '_')) ?? null;
    },
    async closeCurrent() {
      for (const db of opened.values()) {
        if (db.usable) await db.close();
      }
    },
    restore() {
      ExpoOpeningsSqlDatabase.open = original;
    },
  };
}

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  setOpeningsSqliteForTests(null);
});

async function published(n: number) {
  __setProductRehearsalRuntimeForTests(true);
  const scoreDb = installScoreDb();
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  await appendScoreEvent(
    {
      episodeId: 'lot0-boot',
      attemptId: 'lot0-boot-a',
      sequence: 0,
      rulesVersion: 1,
      at: 1,
      mode: 'play',
      kind: 'wrong',
      line: buildOpeningLineIdentity({ fileId: 'p', pathId: 'path' }),
    },
    'guest',
  );
  const kv = await AsyncLikeKeyValueStorage.from(d.kv);
  const port = Object.assign(d, {
    owner: 'guest' as const,
    kv,
    score: {
      snapshot: snapshotScoreForBackup,
      stage: stageScoreRestore,
      commit: commitScoreRestore,
    },
  });
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  assert.equal((await snapshotScoreForBackup('guest')).length, 1);
  return { d, kv, port, bundle, scoreDb, library: getActiveGameLibraryStore() };
}

async function rename(library: ReturnType<typeof getActiveGameLibraryStore>, id: string, name: string) {
  const renamed = await library.renameGame(id, name);
  assert.equal(renamed?.displayName, name);
  assert.equal((await library.getGame(id))?.displayName, name);
}

async function backupDigest(port: Awaited<ReturnType<typeof published>>['port']) {
  const backup = await workspaceBackup(port);
  return { backup, digest: await sha256Hex(backup.fileText) };
}

async function mutationCount(db: Awaited<ReturnType<typeof published>>['d']['db'], generation: string) {
  const row = await db.getFirst<{ n: number }>(
    "SELECT COUNT(*) AS n FROM game_library_meta WHERE workspace_id='guest' AND generation=0 AND key GLOB ?",
    ['mutation.' + generation + '.*'],
  );
  return row?.n ?? 0;
}

async function sealPending(ctx: Awaited<ReturnType<typeof published>>) {
  await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
  const target = await backupDigest(ctx.port);
  const beforeTitle = (await ctx.library.getGame('g0'))?.displayName ?? null;
  await rename(ctx.library, 'g0', 'Pixel-Drift');
  assert.notEqual((await ctx.library.getGame('g0'))?.displayName, beforeTitle);
  const safety = await backupDigest(ctx.port);
  assert.notEqual(safety.digest, target.digest);
  clearProductRehearsalSession();
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  await prepareWorkspaceRestore(ctx.port, target.backup.fileText, safety.backup);
  return { status: await workspaceRestoreStatus(ctx.port), targetDigest: target.digest, beforeTitle };
}

async function bootWithDiagnostics(ctx: Awaited<ReturnType<typeof published>>) {
  const samples: Array<{ pending: boolean | null; phase: string | null; cursor: number | null }> = [];
  let polling = true;
  const poller = (async () => {
    while (polling) {
      const diag = await readRehearsalRestoreDiagnostics(ctx.port);
      samples.push({ pending: diag.pending, phase: diag.phase, cursor: diag.cursor });
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  })();
  resetRehearsalBootProgress({ enableWatchdog: true });
  const started = Date.now();
  try {
    const report = await bootstrapProductRehearsalWorkspace({
      kv: ctx.kv,
      openDb: async () => ctx.d.db,
      reopen: () => ctx.d.reopen(),
    });
    return { report, samples, elapsedMs: Date.now() - started };
  } finally {
    polling = false;
    await poller;
  }
}

async function countPortlessReads(db: {
  withTransaction: <T>(fn: (tx: unknown) => Promise<T>) => Promise<T>;
}) {
  let reads = 0;
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = db.withTransaction.bind(db);
  db.withTransaction = async (fn) => {
    reads += 1;
    if (reads === 1) await gate;
    return original(fn);
  };
  const pending = Promise.all(Array.from({ length: 20 }, () => readRehearsalRestoreDiagnostics()));
  const started = Date.now();
  while (reads < 1 && Date.now() - started < 2000) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(reads, 1, 'portless diagnostics started more than one underlying read');
  release?.();
  const samples = await bounded(pending, 5000, 'diagnostic_external_timeout');
  assert.equal(reads, 1);
  assert.equal(samples.length, 20);
  db.withTransaction = async () => {
    reads += 1;
    throw new Error('lot0_diag_reject');
  };
  const beforeReject = reads;
  const rejectedOnce = await bounded(
    readRehearsalRestoreDiagnostics(),
    5000,
    'diagnostic_reject_once_timeout',
  );
  const readsPerReject = reads - beforeReject;
  assert.ok(readsPerReject >= 1, `rejected diagnostic read count ${readsPerReject}`);
  assert.equal(rejectedOnce.phase, null);
  assert.equal(rejectedOnce.cursor, null);
  const beforeBatch = reads;
  const rejected = await bounded(
    Promise.all(Array.from({ length: 20 }, () => readRehearsalRestoreDiagnostics())),
    5000,
    'diagnostic_reject_external_timeout',
  );
  assert.equal(rejected.length, 20);
  assert.equal(reads - beforeBatch, readsPerReject);
  assert.ok(readsPerReject < 20, 'rejected diagnostics did not share one underlying read');
  assert.equal(getRehearsalRestoreDiagnosticSample().inFlight, false);
  db.withTransaction = async (fn) => {
    reads += 1;
    return original(fn);
  };
  const beforeLater = reads;
  const recovered = await bounded(readRehearsalRestoreDiagnostics(), 5000, 'diagnostic_release_timeout');
  assert.ok(reads > beforeLater, 'later diagnostic did not perform an underlying read');
  assert.equal(getRehearsalRestoreDiagnosticSample().inFlight, false);
  db.withTransaction = original;
  return { readsBeforeRelease: 1, readsPerReject, recovered };
}

test('stall watchdog stays 15s and a completed boot has not stalled', async () => {
  resetRehearsalBootProgress({ enableWatchdog: true });
  const progress = getRehearsalBootProgress();
  assert.equal(progress.stallAfterMs, 15_000);
  assert.equal(progress.stalled, false);
  const source = readFileSync(join(root, 'lib/gameLibrary/sqlite/productRehearsalBootProgress.ts'), 'utf8');
  assert.match(source, /const STALL_MS = 15_000/);
  assert.doesNotMatch(source, /STALL_MS = 30_000|STALL_MS = 60_000/);
});

test('unknown rename edit is refused and does not seal a mutation', async () => {
  const ctx = await published(8);
  try {
    const generation = await control(ctx.d.db, 'guest', 'active_generation');
    assert.ok(generation);
    const before = await mutationCount(ctx.d.db, generation);
    const title = (await ctx.library.getGame('g0'))?.displayName ?? null;
    const digestBefore = await businessDigest(ctx.d.db, generation);
    await assert.rejects(
      () =>
        applyRehearsalEdit(
          ctx.port,
          { kind: 'rename', id: 'g0', name: 'Should-Not-Apply' } as never,
          async () => {},
        ),
      /unknown_edit/,
    );
    assert.equal((await ctx.library.getGame('g0'))?.displayName ?? null, title);
    assert.equal(await mutationCount(ctx.d.db, generation), before);
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), generation);
    assert.equal(await businessDigest(ctx.d.db, generation), digestBefore);
  } finally {
    ctx.scoreDb.restore();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('product boot resumes a sealed 1001-game restore_intent while diagnostics poll', async () => {
  const ctx = await published(1001);
  try {
    const pending = await sealPending(ctx);
    assert.equal(pending.status.pending, true);
    if (pending.status.pending) {
      assert.equal(pending.status.phase, 'sealed');
      assert.equal(pending.status.cursor, 0);
      assert.equal(pending.status.source, 1);
      assert.equal(pending.status.target, 2);
    }
    const gamesBefore = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(gamesBefore?.n, 0);

    const boot = await bootWithDiagnostics(ctx);
    assert.equal(boot.report.stage, 'ready');
    assert.equal(boot.report.classification, 'stamped');
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '2');
    const route = await ctx.d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
    assert.equal(route.backend, 'sqlite_v1');
    const games = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(games?.n, 1001);
    const restored = await ctx.d.db.getFirst<{ name: string | null }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=2 AND id='g0'",
    );
    assertRestoredTitle(restored?.name, pending.beforeTitle ?? '', 'Pixel-Drift');
    const scoreAfter = await snapshotScoreForBackup('guest');
    assert.equal(scoreAfter.length, 1);
    assert.equal(scoreAfter[0]?.attemptId, 'lot0-boot-a');
    await ctx.scoreDb.closeCurrent();
    const reopenedScore = await snapshotScoreForBackup('guest');
    assertScoreEvents(reopenedScore, scoreAfter);
    assert.equal(scoreDigest(reopenedScore), scoreDigest(scoreAfter));
    assert.ok(boot.samples.some((sample) => sample.pending === true && sample.phase === 'sealed'));
    assert.ok(boot.samples.some((sample) => sample.cursor != null && sample.cursor > 0));
    const progress = getRehearsalBootProgress();
    assert.equal(progress.stallAfterMs, 15_000);
    assert.equal(progress.stalled, false);
    assert.equal(progress.sessionTrace[0]?.id, 'session_open_db');
    assert.ok(progress.sessionTrace.some((row) => row.id === 'session_read_intent'));
    assert.ok(progress.sessionTrace.some((row) => row.id === 'session_recover_restore'));
    assert.ok(
      progress.sessionTrace.some(
        (row) => row.id === 'session_restore_progress' && /cursor=/.test(row.detail ?? ''),
      ),
    );
    assert.ok(progress.sessionTrace.some((row) => row.id === 'session_sqlite_reopen'));
    assert.ok(progress.sessionTrace.some((row) => row.id === 'session_verify'));
    assert.ok(boot.elapsedMs < 15_000, `node product recovery took ${boot.elapsedMs}ms`);
    await readRehearsalRestoreDiagnostics();
    await readRehearsalRestoreDiagnostics();
    assert.equal(getRehearsalRestoreDiagnosticSample().inFlight, false);
  } finally {
    ctx.scoreDb.restore();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('product boot resumes a mid-copy restore left at cursor 500', async () => {
  const ctx = await published(1001);
  try {
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    const target = await backupDigest(ctx.port);
    const beforeTitle = (await ctx.library.getGame('g0'))?.displayName ?? null;
    await rename(ctx.library, 'g0', 'Mid-Copy');
    assert.notEqual(beforeTitle, 'Mid-Copy');
    const safety = await backupDigest(ctx.port);
    assert.notEqual(safety.digest, target.digest);
    clearProductRehearsalSession();
    ctx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(ctx.port, target.backup.fileText, safety.backup);
    await assert.rejects(
      () =>
        resumeWorkspaceRestore({
          ...ctx.port,
          point: async (stage, cursor) => {
            if (stage === 'after_commit' && cursor >= 500) throw new Error('interrupted');
          },
        }),
      /interrupted/,
    );
    const mid = await workspaceRestoreStatus(ctx.port);
    assert.equal(mid.pending, true);
    if (mid.pending) {
      assert.equal(mid.phase, 'copying');
      assert.equal(mid.cursor, 500);
    }
    const copied = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.ok((copied?.n ?? 0) > 0 && (copied?.n ?? 0) < 1001);
    const journal = await readJournal(ctx.d.db, 2);
    assert.equal(journal?.progress_cursor, '500');
    const initial = await observeJournal(ctx.d.db, 2);
    assert.equal(initial.cursor, 500);
    assert.equal(initial.generation, '1');
    const scoreBefore = await snapshotScoreForBackup('guest');

    for (const key of await ctx.kv.getAllKeys()) {
      const value = await ctx.kv.getItem(key);
      if (value != null) await rawAsyncKeyValueStorage.setItem(key, value);
    }
    followLabConnections(ctx.d);
    clearProductRehearsalSession();
    const duringCopy = await countPortlessReads(ctx.d.db);
    assert.equal(duringCopy.recovered.pending, true);
    assert.equal(duringCopy.recovered.phase, 'copying');
    assert.equal(duringCopy.recovered.cursor, 500);
    await ctx.d.reopen();
    const duringReopen = await countPortlessReads(ctx.d.db);
    assert.equal(duringReopen.recovered.pending, true);
    assert.equal(duringReopen.recovered.cursor, 500);

    const observer = NodeOpeningsSqlDatabase.open(ctx.d.path);
    const commits: Array<{ operationId: string; cursor: number; phase: string; generation: string }> = [];
    let polling = true;
    const observed = (async () => {
      while (polling) {
        const current = await observeJournal(observer, 2);
        if (
          current.operationId === initial.operationId &&
          current.generation === initial.generation &&
          current.cursor > initial.cursor
        ) {
          const last = commits.at(-1);
          if (!last || last.cursor !== current.cursor || last.phase !== current.phase) {
            commits.push({
              operationId: current.operationId,
              cursor: current.cursor,
              phase: current.phase,
              generation: current.generation,
            });
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    })();
    let boot: Awaited<ReturnType<typeof bootWithDiagnostics>>;
    try {
      boot = await bounded(bootWithDiagnostics(ctx), 20_000, 'boot_external_timeout');
    } finally {
      polling = false;
      await observed;
      await observer.close();
    }
    assert.equal(boot.report.stage, 'ready');
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '2');
    const games = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(games?.n, 1001);
    const restored = await ctx.d.db.getFirst<{ name: string | null }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=2 AND id='g0'",
    );
    assertRestoredTitle(restored?.name, beforeTitle ?? '', 'Mid-Copy');
    assertScoreEvents(await snapshotScoreForBackup('guest'), scoreBefore);
    const published = await observeJournal(ctx.d.db, 2);
    assertDurableProgress({
      operationId: initial.operationId,
      initialCursor: initial.cursor,
      initialPhase: 'copying',
      initialGeneration: initial.generation,
      commits,
      reread: published,
      targetGeneration: '2',
      expectedPhase: 'published',
    });
  } finally {
    ctx.scoreDb.restore();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('product boot resumes a generation 7 to 8 sealed restore without resetting prior generations', async () => {
  const ctx = await published(1001);
  try {
    for (let i = 0; i < 6; i++) {
      await rename(ctx.library, 'g0', 'Gen-' + i + '-target');
      const target = await backupDigest(ctx.port);
      await rename(ctx.library, 'g0', 'Gen-' + i + '-drift');
      const safety = await backupDigest(ctx.port);
      assert.notEqual(safety.digest, target.digest);
      await prepareWorkspaceRestore(ctx.port, target.backup.fileText, safety.backup);
      await resumeWorkspaceRestore(ctx.port);
      ctx.bundle.invalidate();
      setActiveGameLibraryStore(null);
      ctx.bundle = await createPublishedStorageBundle(ctx.port, 'rehearsal');
      ctx.library = getActiveGameLibraryStore();
    }
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '7');
    const pending = await sealPending(ctx);
    assert.equal(pending.status.pending, true);
    if (pending.status.pending) {
      assert.equal(pending.status.source, 7);
      assert.equal(pending.status.target, 8);
      assert.equal(pending.status.phase, 'sealed');
    }
    const boot = await bootWithDiagnostics(ctx);
    assert.equal(boot.report.stage, 'ready');
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '8');
    const prior = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=7",
    );
    const live = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=8",
    );
    assert.equal(prior?.n, 1001);
    assert.equal(live?.n, 1001);
    const restored = await ctx.d.db.getFirst<{ name: string | null }>(
      "SELECT display_name AS name FROM games WHERE workspace_id='guest' AND generation=8 AND id='g0'",
    );
    assertRestoredTitle(restored?.name, pending.beforeTitle ?? '', 'Pixel-Drift');
    const score = await snapshotScoreForBackup('guest');
    assert.equal(score.length, 1);
    assert.equal(score[0]?.attemptId, 'lot0-boot-a');
  } finally {
    ctx.scoreDb.restore();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('watchdog stays clear at 14999 ms and stalls at 15000 ms', (t: TestContext) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  resetRehearsalBootProgress({ enableWatchdog: true });
  t.mock.timers.tick(14_999);
  assert.equal(getRehearsalBootProgress().stalled, false);
  t.mock.timers.tick(1);
  assert.equal(getRehearsalBootProgress().stalled, true);
  t.mock.timers.reset();
});

test('an identical progress repeat does not rearm the watchdog, and a verified cursor does', (t: TestContext) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  resetRehearsalBootProgress({ enableWatchdog: true });
  noteRehearsalSessionSubstep('session_restore_progress', 'Progression', 'after_commit cursor=500');
  t.mock.timers.tick(1_000);
  noteRehearsalSessionSubstep('session_restore_progress', 'Progression', 'after_commit cursor=500');
  t.mock.timers.tick(13_999);
  assert.equal(getRehearsalBootProgress().stalled, false);
  t.mock.timers.tick(1);
  assert.equal(getRehearsalBootProgress().stalled, true);

  resetRehearsalBootProgress({ enableWatchdog: true });
  noteRehearsalSessionSubstep('session_restore_progress', 'Progression', 'after_commit cursor=500');
  t.mock.timers.tick(1_000);
  noteRehearsalSessionSubstep('session_restore_progress', 'Progression', 'after_commit cursor=600');
  t.mock.timers.tick(14_999);
  assert.equal(getRehearsalBootProgress().stalled, false);
  t.mock.timers.tick(1);
  assert.equal(getRehearsalBootProgress().stalled, true);
  t.mock.timers.reset();
});

test('console reattach keeps the boot resume after restore_intent is already cleared', async () => {
  const ctx = await published(4);
  try {
    const pending = await sealPending(ctx);
    assert.equal(pending.status.pending, true);
    const boot = await bootWithDiagnostics(ctx);
    assert.equal(boot.report.stage, 'ready');
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), '');

    const again = await ensureProductRehearsalSession({
      kv: ctx.kv,
      openDb: async () => ctx.d.db,
      reopen: () => ctx.d.reopen(),
    });
    assert.equal(again.attached, true);
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    assert.match(getLastRehearsalRestoreRecovery().detail, /reprise validée/);
  } finally {
    ctx.scoreDb.restore();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('a never-finishing promise is bounded by an external timeout and is not a poller delay', async () => {
  resetRehearsalBootProgress({ enableWatchdog: true });
  const started = Date.now();
  let polling = true;
  const poller = (async () => {
    while (polling) await new Promise((resolve) => setTimeout(resolve, 20));
  })();
  try {
    await assert.rejects(
      () => bounded(new Promise(() => {}), 80, 'external_timeout'),
      /external_timeout/,
    );
    assert.equal(getRehearsalBootProgress().stalled, false);
    assert.ok(Date.now() - started < 1_000);
  } finally {
    polling = false;
    await bounded(poller, 1_000, 'poller_external_timeout');
  }
});
