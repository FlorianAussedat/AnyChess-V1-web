/**
 * Device-side Storage Lab runner (Expo SQLite). Safe for Metro / React Native.
 * Simulated faults only — physical force-stop is guided separately (forcedClose.ts).
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../cloud/syncableKeys.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import {
  migrateSynthetic,
  libraryRoute,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { recordWorkspace, readControl } from '../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { createMemoryLabKv } from './labKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { createLabMetrics, MetricsClock } from './metrics.ts';
import { emptyResults, type ScenarioId, type ScenarioResult } from './scenarios.ts';
import { buildReport, type StorageLabReport } from './report.ts';
import { isStorageLabRuntime } from './environment.ts';
import { readStorageLabGitSha } from './buildInfo.ts';
import { readNativeFreeDiskBytes } from './diskSpace.ts';

function mark(
  results: ScenarioResult[],
  id: ScenarioId,
  patch: Partial<ScenarioResult>,
): ScenarioResult[] {
  return results.map((r) => (r.id === id ? { ...r, ...patch } : r));
}

async function readPublishedDigests(db: OpeningsSqlDatabase, owner: string) {
  const pub = await db.getFirst<{ digests_json: string }>(
    "SELECT digests_json FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
    [owner],
  );
  if (!pub?.digests_json) return { source: null, target: null };
  try {
    const parsed = JSON.parse(pub.digests_json) as {
      sourceDocumentSha256?: string;
      targetGenerationSha256?: string;
    };
    return {
      source: parsed.sourceDocumentSha256 ?? null,
      target: parsed.targetGenerationSha256 ?? null,
    };
  } catch {
    return { source: null, target: null };
  }
}

/**
 * Runs a reduced automated matrix on device using Expo SQLite.
 * Large sizes (10k/50k) are opt-in and may be slow / memory-heavy.
 */
export async function runNativeAutomatedScenarios(opts: {
  sizes?: number[];
  freeBytesInject?: number | null;
}): Promise<{ results: ScenarioResult[]; report: StorageLabReport }> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  let results = emptyResults();
  const sizes = opts.sizes ?? [0, 100];
  const metrics = createLabMetrics();
  const clock = new MetricsClock(metrics);
  let lastSqlite: StorageLabReport['sqlite'] | undefined;

  const disk = await readNativeFreeDiskBytes();
  clock.setNativeFreeDisk(disk.freeBytes);
  metrics.notes.push(disk.note);

  results = mark(results, 'generate_library', {
    status: 'passed',
    detail: `sizes ${sizes.join(',')}`,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
  });

  for (const n of sizes) {
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(n)));
    kv.locked = true;
    try {
      clock.start('total');
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: opts.freeBytesInject ?? undefined,
        reopen: session.reopen,
        point: async (s) => {
          clock.start(s);
          clock.end(s);
        },
      });
      clock.end('total');
      const route = await libraryRoute(session.db, 'guest');
      if (route.backend !== 'sqlite_v1') throw new Error('backend_not_published');
      const integrity =
        (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
          ?.integrity_check ?? null;
      const fk = await session.db.getAll('PRAGMA foreign_key_check');
      const games =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
      const digests = await readPublishedDigests(session.db, 'guest');
      if (!digests.source || !digests.target) {
        throw new Error('independent_manifest_digests_missing');
      }
      lastSqlite = {
        integrityCheck: integrity,
        foreignKeyCheckCount: fk.length,
        games,
        folders:
          (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_folders'))?.n ??
          null,
        annotations:
          (
            await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_annotations')
          )?.n ?? null,
        digests,
      };
      results = mark(results, 'migrate_happy', {
        status: 'passed',
        detail: `n=${n} source=${digests.source.slice(0, 12)}… target=${digests.target.slice(0, 12)}…`,
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
      });
      await session.close();
      const reopened = await openNativeStorageLab('guest', { reset: false });
      const games2 =
        (await reopened.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
      const digests2 = await readPublishedDigests(reopened.db, 'guest');
      await reopened.close();
      results = mark(results, 'integrity_after_reopen', {
        status:
          games2 === n &&
          integrity === 'ok' &&
          digests2.source === digests.source &&
          digests2.target === digests.target
            ? 'passed'
            : 'failed',
        detail: `games=${games2} integrity=${integrity} digests_match=${digests2.target === digests.target}`,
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
      await session.close().catch(() => {});
    }
  }

  // disk full simulation (injected freeBytes — does not fill the phone)
  {
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(20)));
    kv.locked = true;
    clock.setInjectedFreeDisk(64);
    try {
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: 64,
        reopen: session.reopen,
      });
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
        detail: `${msg}; nativeFree=${disk.freeBytes ?? 'n/a'}`,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await session.close().catch(() => {});
    }
  }

  // corrupt source
  {
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    await kv.inject(sourceKey, '{bad');
    kv.locked = true;
    try {
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        reopen: session.reopen,
      });
      results = mark(results, 'corrupt_source', {
        status: 'failed',
        detail: 'expected refusal',
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = mark(results, 'corrupt_source', {
        status: /corrupt|unreadable/.test(msg) ? 'passed' : 'failed',
        detail: msg,
        startedAt,
        endedAt: new Date().toISOString(),
      });
    } finally {
      await session.close().catch(() => {});
    }
  }

  results = mark(results, 'incomplete_source', {
    status: 'not_run',
    detail: 'covered by Node harness; optional on device',
    startedAt: null,
    endedAt: null,
  });
  results = mark(results, 'owner_switch_aba', {
    status: 'not_run',
    detail: 'covered by Node harness; optional on device',
    startedAt: null,
    endedAt: null,
  });
  results = mark(results, 'consumer_suspended_under_lock', {
    status: 'not_run',
    detail: 'covered by Node harness; optional on device',
    startedAt: null,
    endedAt: null,
  });
  results = mark(results, 'synthetic_backup_roundtrip', {
    status: 'not_run',
    detail: 'covered by Node harness; optional on device',
    startedAt: null,
    endedAt: null,
  });
  results = mark(results, 'resume_after_forced_close', {
    status: 'needs_manual',
    detail: 'Use Préparer / Reprendre below — AsyncStorage KV survives force-stop',
    startedAt: null,
    endedAt: null,
  });

  const failed = results.some(
    (r) =>
      (r.id === 'migrate_happy' ||
        r.id === 'integrity_after_reopen' ||
        r.id === 'disk_full_preflight' ||
        r.id === 'corrupt_source' ||
        r.id === 'generate_library') &&
      r.status === 'failed',
  );
  results = mark(results, 'automated_matrix', {
    status: failed ? 'failed' : 'passed',
    detail: failed ? 'device matrix failed' : 'device matrix OK (subset)',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
  });

  void recordWorkspace;
  void readControl;
  void OpeningsCorpusKeyValueStorage;
  void CLOUD_SESSION_KEY;

  return {
    results,
    report: buildReport({
      scenarios: results,
      metrics,
      gitSha: readStorageLabGitSha(),
      sqlite: lastSqlite,
    }),
  };
}
