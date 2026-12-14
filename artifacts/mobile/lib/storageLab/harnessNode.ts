/**
 * Node-only Storage Lab harness (node:sqlite). Do not import from React Native UI.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../cloud/syncableKeys.ts';
import { ExpoOpeningsSqlDatabase } from '../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { recordWorkspace, readControl } from '../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../gameLibrary/sqlite/createSqliteGameLibrary.ts';
import {
  migrateSynthetic,
  libraryRoute,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import { createMemoryLabKv, type StorageLabKeyValue } from './labKv.ts';
import { createLabMetrics, MetricsClock, type LabMetrics } from './metrics.ts';
import { emptyResults, type ScenarioId, type ScenarioResult } from './scenarios.ts';
import { buildReport, type StorageLabReport } from './report.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { STORAGE_LAB_FIXTURE_KEY, STORAGE_LAB_FIXTURE_VALUE } from './constants.ts';

export type LabHarness = {
  path: string;
  owner: string;
  kv: StorageLabKeyValue;
  metrics: LabMetrics;
  clock: MetricsClock;
  get db(): OpeningsSqlDatabase;
  open: () => Promise<OpeningsSqlDatabase>;
  run: (
    hook?: (s: Point, c: number) => Promise<void>,
    freeBytes?: number,
  ) => Promise<unknown>;
  close: () => Promise<void>;
};

export async function createNodeStorageLabHarness(
  n: number,
  opts: { owner?: string; path?: string; text?: string | null } = {},
): Promise<LabHarness> {
  if (process.env.EXPO_PUBLIC_APP_CLIENT !== 'storagelab') {
    throw new Error('storage_lab_client_required');
  }
  const path = opts.path ?? mkdtempSync(tmpdir() + '/storage-lab-') + '/corpus.db';
  const owner = opts.owner ?? 'guest';
  const kv = createMemoryLabKv();
  const metrics = createLabMetrics();
  const clock = new MetricsClock(metrics);
  let handle: DatabaseSync | null = null;
  let db: OpeningsSqlDatabase;

  async function open() {
    handle = new DatabaseSync(path);
    const h = handle;
    return ExpoOpeningsSqlDatabase.connect({
      async execAsync(q) {
        h.exec(q);
      },
      async getFirstAsync<T>(q: string, p = []) {
        return (h.prepare(q).get(...(p as never[])) ?? null) as T;
      },
      async getAllAsync<T>(q: string, p = []) {
        return h.prepare(q).all(...(p as never[])) as T[];
      },
      async runAsync(q, p = []) {
        h.prepare(q).run(...(p as never[]));
      },
      async closeAsync() {
        h.close();
      },
    });
  }

  db = await open();
  if (!opts.path) {
    await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, owner, null);
    await db.run('INSERT INTO meta VALUES(?,?)', [
      STORAGE_LAB_FIXTURE_KEY,
      STORAGE_LAB_FIXTURE_VALUE,
    ]);
  }
  await kv.setItem(StorageKeys.schemaVersion.key, '2');
  await kv.setItem(CLOUD_ACTIVE_USER_KEY, owner);
  if (owner !== 'guest') {
    await kv.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({
        user: { id: owner, email: 'lab@example.invalid' },
        accessToken: 'offline',
      }),
    );
  }
  const text = opts.text === undefined ? JSON.stringify(syntheticLibrary(n)) : opts.text;
  if (text !== null) await kv.inject(sourceKey, text);
  kv.locked = true;

  return {
    path,
    owner,
    kv,
    metrics,
    clock,
    get db() {
      return db;
    },
    open: async () => {
      if (!db.usable) db = await open();
      return db;
    },
    run: async (hook, freeBytes) => {
      if (!db.usable) db = await open();
      clock.start('total');
      try {
        return await migrateSynthetic({
          owner,
          kv,
          db,
          labKind: 'android_storage_lab',
          freeBytes,
          reopen: async () => {
            // Coordinator already called db.close(); reopen must tolerate that (vc11).
            if (db.usable !== false) await db.close();
            db = await open();
            clock.setSqliteSizes(
              existsSync(path) ? statSync(path).size : null,
              existsSync(path + '-journal') ? statSync(path + '-journal').size : null,
            );
            return db;
          },
          point: async (s, c) => {
            clock.start(s);
            await hook?.(s, c);
            clock.end(s);
          },
        });
      } finally {
        clock.end('total');
      }
    },
    close: async () => {
      if (db.usable) await db.close().catch(() => {});
    },
  };
}

async function inspectSqlite(db: OpeningsSqlDatabase) {
  const integrity =
    (await db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
      ?.integrity_check ?? null;
  const fkCount = (await db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM pragma_foreign_key_check'))?.n ?? -1;
  const games = (await db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
  const folders =
    (await db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_folders'))?.n ?? null;
  const annotations =
    (await db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_annotations'))?.n ?? null;
  const digests = await db.getFirst<{ digests_json: string; source_revision: string }>(
    "SELECT digests_json, source_revision FROM migration_operations WHERE state='published' LIMIT 1",
  );
  let target: string | null = null;
  try {
    target = digests ? JSON.parse(digests.digests_json).targetGenerationSha256 : null;
  } catch {
    target = null;
  }
  return {
    integrityCheck: integrity,
    foreignKeyCheckCount: fkCount,
    games,
    folders,
    annotations,
    digests: { source: digests?.source_revision ?? null, target },
  };
}

function mark(
  results: ScenarioResult[],
  id: ScenarioId,
  patch: Partial<ScenarioResult>,
): ScenarioResult[] {
  const runKey = patch.runKey ?? (patch.size != null ? `${id}@${patch.size}` : id);
  const idx = results.findIndex((r) => (r.runKey ?? r.id) === runKey);
  const next: ScenarioResult = {
    id,
    status: 'not_run',
    detail: '',
    startedAt: null,
    endedAt: null,
    runKey,
    execution: patch.execution ?? 'node',
    ...patch,
  };
  if (idx >= 0) {
    const copy = results.slice();
    copy[idx] = { ...copy[idx], ...next, runKey };
    return copy;
  }
  const without = results.filter(
    (r) => !(r.id === id && (r.runKey == null || r.runKey === id) && r.status === 'not_run'),
  );
  return [...without, next];
}

export async function runAutomatedScenarios(opts: {
  sizes?: number[];
}): Promise<{ results: ScenarioResult[]; report: StorageLabReport }> {
  let results = emptyResults();
  const sizes = opts.sizes ?? [0, 100];
  const metrics = createLabMetrics();
  let lastSqlite: StorageLabReport['sqlite'] | undefined;

  {
    const startedAt = new Date().toISOString();
    try {
      for (const n of sizes) {
        if (syntheticLibrary(n).games.length !== n) throw new Error('size_mismatch');
      }
      results = mark(results, 'generate_library', {
        status: 'passed',
        detail: `sizes ${sizes.join(',')}`,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      results = mark(results, 'generate_library', {
        status: 'failed',
        detail: String(e),
        error: e instanceof Error ? e.message : String(e),
        startedAt,
        endedAt: new Date().toISOString(),
      });
    }
  }

  for (const n of sizes) {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(n);
    try {
      await h.run();
      const route = await libraryRoute(h.db, h.owner);
      if (route.backend !== 'sqlite_v1') throw new Error('backend_not_published');
      lastSqlite = await inspectSqlite(h.db);
      Object.assign(metrics, h.metrics);
      results = mark(results, 'migrate_happy', {
        status: 'passed',
        detail: `n=${n} backend=${route.backend}`,
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
      });
      await h.db.close();
      await h.open();
      const again = await inspectSqlite(h.db);
      if (again.integrityCheck !== 'ok' || again.foreignKeyCheckCount !== 0) {
        throw new Error('integrity_failed');
      }
      if (again.games !== n) throw new Error('count_mismatch_after_reopen');
      results = mark(results, 'integrity_after_reopen', {
        status: 'passed',
        detail: `n=${n} integrity=ok`,
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      results = mark(results, 'migrate_happy', {
        status: 'failed',
        detail: String(e),
        error: e instanceof Error ? e.message : String(e),
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(3, { text: '{not-json' });
    try {
      await h.run();
      results = mark(results, 'corrupt_source', {
        status: 'failed',
        detail: 'expected refusal',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'corrupt_source', {
        status: msg === 'corrupt' ? 'passed' : 'failed',
        detail: msg === 'corrupt' ? 'corrupt (injected JSON)' : `expected corrupt, got ${msg}`,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(0, { text: null });
    try {
      await h.run();
      results = mark(results, 'incomplete_source', {
        status: 'failed',
        detail: 'expected refusal',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'incomplete_source', {
        status: /absent|unreadable|corrupt/.test(msg) ? 'passed' : 'failed',
        detail: msg,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(20);
    h.clock.setInjectedFreeDisk(64);
    try {
      await h.run(undefined, 64);
      results = mark(results, 'disk_full_preflight', {
        status: 'failed',
        detail: 'expected disk_full',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'disk_full_preflight', {
        status: msg === 'disk_full' ? 'passed' : 'failed',
        detail: msg,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(2, { owner: 'A' });
    try {
      await h.run(async (stage) => {
        if (stage === 'prepared') {
          for (const owner of ['B', 'A']) {
            await recordWorkspace(h.db, await readControl(h.db), owner, null);
          }
        }
      });
      results = mark(results, 'owner_switch_aba', {
        status: 'failed',
        detail: 'expected owner_changed',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'owner_switch_aba', {
        status: /owner_changed|journal_conflict/.test(msg) ? 'passed' : 'failed',
        detail: msg,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(5);
    const legacy = new OpeningsCorpusKeyValueStorage(h.kv, async () => h.db);
    try {
      await h.run(async (stage) => {
        if (stage === 'prepared') {
          try {
            await legacy.getItem(sourceKey);
          } catch (err) {
            if (err instanceof Error && err.message === 'consumer_suspended') {
              throw new Error('interrupted');
            }
            throw err;
          }
          throw new Error('expected_suspend');
        }
      });
      results = mark(results, 'consumer_suspended_under_lock', {
        status: 'failed',
        detail: 'expected consumer_suspended',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'consumer_suspended_under_lock', {
        status: msg === 'interrupted' ? 'passed' : 'failed',
        detail: msg,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  {
    const startedAt = new Date().toISOString();
    const h = await createNodeStorageLabHarness(4);
    try {
      const beforeKeys = await h.kv.getAllKeys();
      const before = await Promise.all(
        beforeKeys.map(async (k) => [k, await h.kv.getItem(k)] as const),
      );
      await h.run();
      const afterKeys = await h.kv.getAllKeys();
      const after = await Promise.all(
        afterKeys.map(async (k) => [k, await h.kv.getItem(k)] as const),
      );
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('historical_mutated');
      if (h.kv.writes !== 0) throw new Error('historical_writes');
      results = mark(results, 'synthetic_backup_roundtrip', {
        status: 'passed',
        detail: 'historical KV preserved',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      results = mark(results, 'synthetic_backup_roundtrip', {
        status: 'failed',
        detail: String(e),
        error: e instanceof Error ? e.message : String(e),
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await h.close();
    }
  }

  results = mark(results, 'resume_after_forced_close', {
    status: 'needs_manual',
    detail: 'Force-stop during after_commit then relaunch — UI guided path',
    startedAt: null,
    endedAt: null,
  });

  const required = results.filter(
    (r) =>
      r.id !== 'resume_after_forced_close' &&
      r.id !== 'automated_matrix',
  );
  const automatedFailed =
    required.some((r) => r.status === 'failed' || r.status === 'not_run') ||
    sizes.some((n) => !required.some((r) => r.id === 'migrate_happy' && r.size === n));
  results = mark(results, 'automated_matrix', {
    status: automatedFailed ? 'failed' : 'passed',
    detail: automatedFailed
      ? 'an automated scenario failed or a required size was not run'
      : 'matrix OK',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    execution: 'node',
    runKey: 'automated_matrix',
  });

  return {
    results,
    report: buildReport({
      scenarios: results,
      metrics,
      gitSha: process.env.EAS_BUILD_GIT_COMMIT_HASH ?? null,
      sqlite: lastSqlite,
    }),
  };
}
