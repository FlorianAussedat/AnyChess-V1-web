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
  type LabFailureCapture,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { sha256Hex, probeSha256Backend } from '../personalBackup/integrity.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { recordWorkspace, readControl } from '../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { createMemoryLabKv } from './labKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { createLabMetrics, MetricsClock } from './metrics.ts';
import { emptyResults, type ScenarioId, type ScenarioResult } from './scenarios.ts';
import { buildReport, type LabDiagnostics, type StorageLabReport } from './report.ts';
import { isStorageLabRuntime } from './environment.ts';
import { readStorageLabGitSha } from './buildInfo.ts';
import { readNativeFreeDiskBytes, readLabSqliteFileBytes } from './diskSpace.ts';
import { evaluateIntegrityAfterReopen } from './integrityAfterReopen.ts';
import { lengthOf } from '../gameLibrary/sqlite/migrationRows.ts';
import { historicalLibrary, parseHistorical } from '../gameLibrary/sqlite/historicalLibrary.ts';

function upsert(
  results: ScenarioResult[],
  id: ScenarioId,
  patch: Partial<ScenarioResult> & { size?: number },
): ScenarioResult[] {
  const runKey =
    patch.runKey ?? (patch.size != null ? `${id}@${patch.size}` : id);
  const idx = results.findIndex((r) => (r.runKey ?? r.id) === runKey);
  const next: ScenarioResult = {
    id,
    status: 'not_run',
    detail: '',
    startedAt: null,
    endedAt: null,
    runKey,
    execution: 'android',
    ...patch,
  };
  if (idx >= 0) {
    const copy = results.slice();
    copy[idx] = { ...copy[idx], ...next, runKey };
    return copy;
  }
  // Drop the placeholder not_run row for this id when adding sized runs.
  const withoutPlaceholder = results.filter(
    (r) => !(r.id === id && (r.runKey == null || r.runKey === id) && r.status === 'not_run'),
  );
  return [...withoutPlaceholder, next];
}

async function readPublishedDigests(db: OpeningsSqlDatabase, owner: string) {
  const pub = await db.getFirst<{
    digests_json: string;
    counters_json: string;
    target_generation: number;
  }>(
    "SELECT digests_json, counters_json, target_generation FROM migration_operations WHERE owner_id=? AND state='published' ORDER BY target_generation DESC LIMIT 1",
    [owner],
  );
  if (!pub?.digests_json) return { source: null, target: null, counters: null, generation: null };
  try {
    const parsed = JSON.parse(pub.digests_json) as {
      sourceDocumentSha256?: string;
      targetGenerationSha256?: string;
      lastBatchSha256?: string;
    };
    return {
      source: parsed.sourceDocumentSha256 ?? null,
      target: parsed.targetGenerationSha256 ?? null,
      lastBatch: parsed.lastBatchSha256 ?? null,
      counters: JSON.parse(pub.counters_json),
      generation: pub.target_generation,
    };
  } catch {
    return { source: null, target: null, counters: null, generation: null, lastBatch: null };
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
  let results: ScenarioResult[] = emptyResults().map((r) => {
    const execution: ScenarioResult['execution'] =
      r.id === 'resume_after_forced_close'
        ? 'manual'
        : r.id === 'incomplete_source' ||
            r.id === 'owner_switch_aba' ||
            r.id === 'consumer_suspended_under_lock' ||
            r.id === 'synthetic_backup_roundtrip'
          ? 'node_only'
          : 'android';
    return { ...r, execution };
  });
  const sizes = opts.sizes ?? [0, 100];
  const metrics = createLabMetrics();
  const clock = new MetricsClock(metrics);
  let lastSqlite: StorageLabReport['sqlite'] | undefined;
  const labCaptureRef: { current: LabFailureCapture | null } = { current: null };
  const readLabCapture = (): LabFailureCapture | null => labCaptureRef.current;
  let lastPhase: Point | 'inspect' | 'source' | 'unknown' | null = null;
  const diagnostics: LabDiagnostics = {
    api: await probeSha256Backend(),
    sha256SelfTest: null,
    lastFailure: null,
    journalState: null,
    backend: null,
    cursor: null,
    elapsedMs: null,
  };

  try {
    const empty = await sha256Hex('');
    diagnostics.sha256SelfTest = {
      ok: empty === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      emptyDigest: empty,
      backend: diagnostics.api.backend,
    };
  } catch (e) {
    diagnostics.sha256SelfTest = {
      ok: false,
      emptyDigest: null,
      backend: diagnostics.api.backend,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const disk = await readNativeFreeDiskBytes();
  clock.setNativeFreeDisk(disk.freeBytes);
  metrics.notes.push(disk.note);
  metrics.notes.push(
    'Android PSS peak is NOT instrumented in this lab build (no Debug.MemoryInfo module). Memory recipe remains unvalidated.',
  );
  const sqliteSizes = await readLabSqliteFileBytes(
    (await import('./constants.ts')).STORAGE_LAB_DB_NAME,
  );
  const walJournal =
    sqliteSizes.dbBytes == null
      ? null
      : (sqliteSizes.walBytes ?? 0) + (sqliteSizes.journalBytes ?? 0);
  clock.setSqliteSizes(sqliteSizes.dbBytes, walJournal);
  metrics.notes.push(sqliteSizes.note);

  // generate_library — verify fixtures before marking passed
  {
    const startedAt = new Date().toISOString();
    const details: string[] = [];
    let ok = true;
    for (const n of sizes) {
      try {
        const lib = syntheticLibrary(n);
        if (lib.games.length !== n) {
          ok = false;
          details.push(`n=${n} games=${lib.games.length}`);
          continue;
        }
        const text = JSON.stringify(lib);
        const digest = await sha256Hex(text);
        if (!/^[a-f0-9]{64}$/.test(digest)) {
          ok = false;
          details.push(`n=${n} bad_digest`);
          continue;
        }
        details.push(`n=${n} digest=${digest.slice(0, 12)}…`);
      } catch (e) {
        ok = false;
        details.push(`n=${n} ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    results = upsert(results, 'generate_library', {
      status: ok ? 'passed' : 'failed',
      detail: details.join('; '),
      startedAt,
      endedAt: new Date().toISOString(),
      execution: 'android',
      runKey: 'generate_library',
    });
  }

  for (const n of sizes) {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    labCaptureRef.current = null;
    const session = await openNativeStorageLab('guest', { reset: true });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    const sourceText = JSON.stringify(syntheticLibrary(n));
    const independentSourceDigest = await sha256Hex(sourceText);
    await kv.inject(sourceKey, sourceText);
    kv.locked = true;
    try {
      clock.start('total');
      let openPhase: Point | null = null;
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        // Normal preflight uses measured native free disk (never the 64-byte injection).
        freeBytes: opts.freeBytesInject ?? disk.freeBytes ?? undefined,
        reopen: session.reopen,
        labCapture: (info) => {
          labCaptureRef.current = info;
          lastPhase = info.phase;
          // Keep first failure of this size — do not let later negative scenarios overwrite.
          if (!diagnostics.lastFailure) diagnostics.lastFailure = info;
          diagnostics.cursor = info.cursor;
          diagnostics.elapsedMs = info.elapsedMs;
        },
        point: async (s) => {
          if (openPhase) clock.end(openPhase);
          lastPhase = s;
          clock.start(s);
          openPhase = s;
        },
      });
      if (openPhase) clock.end(openPhase);
      clock.end('total');
      const durationMs = Date.now() - t0;
      diagnostics.elapsedMs = durationMs;
      const route = await libraryRoute(session.db, 'guest');
      diagnostics.backend = route.backend;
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
      if (digests.source !== independentSourceDigest) {
        throw new Error('source_digest_mismatch_vs_independent_hash');
      }
      const folders =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_folders'))?.n ??
        null;
      const annotations =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_annotations'))
          ?.n ?? null;
      const libShape = historicalLibrary(parseHistorical(sourceText));
      lastSqlite = {
        integrityCheck: integrity,
        foreignKeyCheckCount: fk.length,
        games,
        folders,
        annotations,
        digests: { source: digests.source, target: digests.target },
      };
      results = upsert(results, 'migrate_happy', {
        status: 'passed',
        detail: `n=${n} source=${digests.source.slice(0, 12)}… target=${digests.target.slice(0, 12)}… durationMs=${durationMs}`,
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        outcomeKind: 'positive',
        artifacts: {
          sourceDigest: digests.source,
          targetDigest: digests.target,
          backend: route.backend,
          generation: digests.generation,
          games,
          folders,
          annotations,
          migratedRecords: lengthOf(libShape),
          durationMs,
        },
      });

      // integrity_after_reopen — recompute from re-read data; games ≠ lengthOf(lib)
      await session.close();
      const reopened = await openNativeStorageLab('guest', { reset: false });
      try {
        const digests2 = await readPublishedDigests(reopened.db, 'guest');
        const evaluated = await evaluateIntegrityAfterReopen({
          db: reopened.db,
          owner: 'guest',
          expectedGames: n,
          sourceDocumentText: sourceText,
          independentSourceDigest,
          published: digests2,
          priorTargetDigest: digests.target,
        });
        const assertionMap: Record<string, boolean | string | number | null> = {};
        for (const a of evaluated.assertions) {
          assertionMap[a.id] = a.ok;
          if (!a.ok) {
            assertionMap[`${a.id}.expected`] = a.expected ?? null;
            assertionMap[`${a.id}.actual`] = a.actual ?? null;
          }
        }
        results = upsert(results, 'integrity_after_reopen', {
          status: evaluated.passed ? 'passed' : 'failed',
          detail: evaluated.detail,
          size: n,
          startedAt,
          endedAt: new Date().toISOString(),
          execution: 'android',
          outcomeKind: 'positive',
          assertions: assertionMap,
          artifacts: {
            sourceDigest: digests2.source,
            targetDigest: digests2.target,
            generation: digests2.generation,
            games: evaluated.lib.games,
            folders: evaluated.lib.folders,
            migratedRecords: evaluated.lib.migratedRecords,
            durationMs,
          },
          error: evaluated.passed ? undefined : evaluated.failingIds.join(','),
        });
      } finally {
        await reopened.close().catch(() => {});
      }
    } catch (e) {
      diagnostics.elapsedMs = Date.now() - t0;
      diagnostics.cursor = readLabCapture()?.cursor ?? diagnostics.cursor;
      const msg = e instanceof Error ? e.message : String(e);
      const cap = readLabCapture();
      if (cap && !diagnostics.lastFailure) diagnostics.lastFailure = cap;
      results = upsert(results, 'migrate_happy', {
        status: 'failed',
        detail: cap
          ? `${msg} · phase=${cap.phase} · fn=${cap.functionName} · orig=${cap.originalMessage}`
          : String(e),
        error: msg,
        size: n,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        outcomeKind: 'positive',
        artifacts: {
          durationMs: Date.now() - t0,
          labCapture: cap
            ? `${cap.phase}/${cap.functionName}:${cap.originalMessage}`
            : null,
        },
      });
      await session.close().catch(() => {});
    }
  }

  // disk full simulation (injected freeBytes=64 — does not fill the phone)
  {
    const startedAt = new Date().toISOString();
    labCaptureRef.current = null;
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
        labCapture: (info) => {
          labCaptureRef.current = info;
          // Negative-scenario capture stays on the scenario artifacts — do not
          // overwrite a prior integrity / migrate failure diagnostic.
        },
      });
      results = upsert(results, 'disk_full_preflight', {
        status: 'failed',
        detail: 'expected disk_full',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'disk_full_preflight',
        outcomeKind: 'negative_expected',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const cap = readLabCapture();
      results = upsert(results, 'disk_full_preflight', {
        status: msg === 'disk_full' ? 'passed' : 'failed',
        detail: `${msg}; nativeFree=${disk.freeBytes ?? 'n/a'}; phase=${cap?.phase ?? lastPhase ?? 'n/a'}`,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'disk_full_preflight',
        outcomeKind: 'negative_expected',
        artifacts: {
          labCapture: cap ? `${cap.phase}:${cap.originalMessage}` : null,
        },
      });
    } finally {
      await session.close().catch(() => {});
    }
  }

  // corrupt source — must refuse with corrupt specifically (not generic unreadable)
  {
    const startedAt = new Date().toISOString();
    labCaptureRef.current = null;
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
        freeBytes: disk.freeBytes ?? undefined,
        reopen: session.reopen,
        labCapture: (info) => {
          labCaptureRef.current = info;
        },
      });
      results = upsert(results, 'corrupt_source', {
        status: 'failed',
        detail: 'expected corrupt refusal',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'corrupt_source',
        outcomeKind: 'negative_expected',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const cap = readLabCapture();
      const proved =
        msg === 'corrupt' &&
        (cap == null || /corrupt/i.test(cap.originalMessage) || cap.phase === 'source');
      results = upsert(results, 'corrupt_source', {
        status: proved ? 'passed' : 'failed',
        detail: proved
          ? `corrupt (injected JSON); phase=${cap?.phase ?? 'source'}`
          : `expected corrupt, got ${msg}; phase=${cap?.phase ?? 'n/a'}; orig=${cap?.originalMessage ?? 'n/a'}`,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'corrupt_source',
        outcomeKind: 'negative_expected',
        artifacts: {
          labCapture: cap ? `${cap.phase}:${cap.originalMessage}` : null,
        },
      });
    } finally {
      await session.close().catch(() => {});
    }
  }

  for (const id of [
    'incomplete_source',
    'owner_switch_aba',
    'consumer_suspended_under_lock',
    'synthetic_backup_roundtrip',
  ] as ScenarioId[]) {
    results = upsert(results, id, {
      status: 'not_run',
      detail: 'exécuté uniquement sur Node (harness) — non exécuté sur Android',
      startedAt: null,
      endedAt: null,
      execution: 'node_only',
      runKey: id,
    });
  }
  results = upsert(results, 'resume_after_forced_close', {
    status: 'needs_manual',
    detail: 'Use Préparer / Reprendre below — AsyncStorage KV survives force-stop',
    startedAt: null,
    endedAt: null,
    execution: 'manual',
    runKey: 'resume_after_forced_close',
  });

  const requiredAndroid = results.filter(
    (r) =>
      r.execution === 'android' &&
      (r.id === 'migrate_happy' ||
        r.id === 'integrity_after_reopen' ||
        r.id === 'disk_full_preflight' ||
        r.id === 'corrupt_source' ||
        r.id === 'generate_library'),
  );
  const failed =
    requiredAndroid.some((r) => r.status === 'failed' || r.status === 'not_run') ||
    !diagnostics.sha256SelfTest?.ok ||
    sizes.some(
      (n) => !requiredAndroid.some((r) => r.id === 'migrate_happy' && r.size === n),
    ) ||
    sizes.some(
      (n) =>
        !requiredAndroid.some((r) => r.id === 'integrity_after_reopen' && r.size === n),
    );

  results = upsert(results, 'automated_matrix', {
    status: failed ? 'failed' : 'passed',
    detail: failed
      ? 'device matrix failed (required Android scenario failed/missing)'
      : 'device matrix OK (Android subset)',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    execution: 'android',
    runKey: 'automated_matrix',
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
      diagnostics,
    }),
  };
}
