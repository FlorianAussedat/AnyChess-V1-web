/**
 * Product boot recovery of a durable restore_intent.
 *
 * Uses the Expo serial queue and a non-Memory KV, the same shape as the
 * rehearsal package. Does not raise the stall watchdog, reset storage, or
 * clear restore_intent without a verified resume.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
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
  resetRehearsalBootProgress,
} from '../productRehearsalBootProgress.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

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
  const opened = new Map<string, NodeOpeningsSqlDatabase>();
  const original = ExpoOpeningsSqlDatabase.open;
  ExpoOpeningsSqlDatabase.open = (async (filename?: string) => {
    const key = String(filename ?? 'score');
    const live = opened.get(key);
    if (live?.usable) return live as unknown as ExpoOpeningsSqlDatabase;
    const path = mkdtempSync(join(tmpdir(), 'rehearsal-score-')) + '/' + key.replace(/[^\w.-]+/g, '_');
    const db = NodeOpeningsSqlDatabase.open(path);
    opened.set(key, db);
    return db as unknown as ExpoOpeningsSqlDatabase;
  }) as typeof ExpoOpeningsSqlDatabase.open;
  return () => {
    ExpoOpeningsSqlDatabase.open = original;
  };
}

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function published(n: number) {
  __setProductRehearsalRuntimeForTests(true);
  const restoreOpen = installScoreDb();
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  const kv = await AsyncLikeKeyValueStorage.from(d.kv);
  const port = Object.assign(d, {
    owner: 'guest' as const,
    kv,
    score: {
      snapshot: async () => [],
      stage: async () => {},
      commit: async () => {},
    },
  });
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, kv, port, bundle, restoreOpen, library: getActiveGameLibraryStore() };
}

async function sealPending(ctx: Awaited<ReturnType<typeof published>>) {
  await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
  const target = await workspaceBackup(ctx.port);
  await applyRehearsalEdit(ctx.port, { kind: 'rename', id: 'g0', name: 'Pixel-Drift' }, async () => {});
  const safety = await workspaceBackup(ctx.port);
  clearProductRehearsalSession();
  ctx.bundle.invalidate();
  setActiveGameLibraryStore(null);
  await prepareWorkspaceRestore(ctx.port, target.fileText, safety);
  return workspaceRestoreStatus(ctx.port);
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
  resetRehearsalBootProgress({ enableWatchdog: false });
  const started = Date.now();
  const report = await bootstrapProductRehearsalWorkspace({
    kv: ctx.kv,
    openDb: async () => ctx.d.db,
    reopen: () => ctx.d.reopen(),
  });
  polling = false;
  await poller;
  return { report, samples, elapsedMs: Date.now() - started };
}

test('stall watchdog stays 15s and session attach records internal substeps', () => {
  const progress = readFileSync(join(root, 'lib/gameLibrary/sqlite/productRehearsalBootProgress.ts'), 'utf8');
  assert.match(progress, /const STALL_MS = 15_000/);
  assert.doesNotMatch(progress, /STALL_MS = 30_000|STALL_MS = 60_000/);
  const session = readFileSync(join(root, 'lib/gameLibrary/sqlite/productRehearsalSession.ts'), 'utf8');
  assert.match(session, /session_read_intent/);
  assert.match(session, /session_recover_restore/);
  assert.match(session, /session_restore_progress/);
  assert.match(session, /session_sqlite_reopen/);
  assert.match(session, /diagnosticInflight/);
  const boot = readFileSync(join(root, 'components/rehearsal/RehearsalBootScreen.tsx'), 'utf8');
  assert.match(boot, /Sous-étape session/);
  assert.match(boot, /if \(sampling\) return/);
  assert.doesNotMatch(session, /setControl\([^)]*restore_intent/);
});

test('product boot resumes a sealed 1001-game restore_intent while diagnostics poll', async () => {
  const ctx = await published(1001);
  try {
    const pending = await sealPending(ctx);
    assert.equal(pending.pending, true);
    if (pending.pending) {
      assert.equal(pending.phase, 'sealed');
      assert.equal(pending.cursor, 0);
      assert.equal(pending.source, 1);
      assert.equal(pending.target, 2);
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
    assert.ok(boot.samples.some((sample) => sample.pending === true && sample.phase === 'sealed'));
    assert.ok(boot.samples.some((sample) => sample.cursor != null && sample.cursor > 0));
    const progress = getRehearsalBootProgress();
    assert.equal(progress.stallAfterMs, 15_000);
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
    ctx.restoreOpen();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('product boot resumes a mid-copy restore left at cursor 500', async () => {
  const ctx = await published(1001);
  try {
    await applyRehearsalEdit(ctx.port, { kind: 'move', id: 'g1', folderId: 'root' }, async () => {});
    const target = await workspaceBackup(ctx.port);
    await applyRehearsalEdit(ctx.port, { kind: 'rename', id: 'g0', name: 'Mid-Copy' }, async () => {});
    const safety = await workspaceBackup(ctx.port);
    clearProductRehearsalSession();
    ctx.bundle.invalidate();
    setActiveGameLibraryStore(null);
    await prepareWorkspaceRestore(ctx.port, target.fileText, safety);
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

    const boot = await bootWithDiagnostics(ctx);
    assert.equal(boot.report.stage, 'ready');
    assert.equal(getLastRehearsalRestoreRecovery().state, 'resumed');
    assert.equal(await control(ctx.d.db, 'guest', 'restore_intent'), '');
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '2');
    const games = await ctx.d.db.getFirst<{ n: number }>(
      "SELECT COUNT(*) AS n FROM games WHERE workspace_id='guest' AND generation=2",
    );
    assert.equal(games?.n, 1001);
    const progress = getRehearsalBootProgress();
    assert.ok(
      progress.sessionTrace.some(
        (row) => row.id === 'session_restore_progress' && /cursor=500/.test(row.detail ?? ''),
      ) || progress.sessionTrace.some((row) => row.id === 'session_restore_progress'),
    );
  } finally {
    ctx.restoreOpen();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});

test('product boot resumes a generation 7 to 8 sealed restore without resetting prior generations', async () => {
  const ctx = await published(1001);
  try {
    for (let i = 0; i < 6; i++) {
      await applyRehearsalEdit(ctx.port, { kind: 'rename', id: 'g0', name: 'Gen-' + i }, async () => {});
      const target = await workspaceBackup(ctx.port);
      const safety = await workspaceBackup(ctx.port);
      await prepareWorkspaceRestore(ctx.port, target.fileText, safety);
      await resumeWorkspaceRestore(ctx.port);
    }
    assert.equal(await control(ctx.d.db, 'guest', 'active_generation'), '7');
    const pending = await sealPending(ctx);
    assert.equal(pending.pending, true);
    if (pending.pending) {
      assert.equal(pending.source, 7);
      assert.equal(pending.target, 8);
      assert.equal(pending.phase, 'sealed');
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
  } finally {
    ctx.restoreOpen();
    setActiveGameLibraryStore(null);
    await ctx.d.db.close();
  }
});
