/**
 * Device-side Storage Lab runner (Expo SQLite). Safe for Metro / React Native.
 * Simulated faults only — physical force-stop is guided separately (forcedClose.ts).
 *
 * Scenarios formerly Node-only (incomplete_source, owner_switch_aba,
 * consumer_suspended_under_lock, synthetic_backup_roundtrip) run here against
 * the real migrateSynthetic engine with synthetic data. They are isolated-engine
 * tests, not live AnyChess product-consumer integration.
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY, CLOUD_SESSION_KEY } from '../cloud/syncableKeys.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import {
  migrateSynthetic,
  libraryRoute,
  type LabFailureCapture,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import { sha256Hex, probeSha256Backend } from '../personalBackup/integrity.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { recordWorkspace, readControl } from '../openingsSqlite/workspaceControl.ts';
import { OpeningsCorpusKeyValueStorage } from '../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { createMemoryLabKv } from './labKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { createLabMetrics, MetricsClock } from './metrics.ts';
import { emptyResults, type ScenarioId, type ScenarioResult } from './scenarios.ts';
import {
  buildReport,
  type LabDiagnostics,
  type LabProgressEvent,
  type StorageLabReport,
} from './report.ts';
import { isStorageLabRuntime } from './environment.ts';
import { assertLabReference } from './referenceDigests.ts';
import { readStorageLabGitSha, readStorageLabVersionCode } from './buildInfo.ts';
import { readNativeFreeDiskBytes, readLabSqliteFileBytes } from './diskSpace.ts';
import { evaluateIntegrityAfterReopen } from './integrityAfterReopen.ts';
import { lengthOf } from '../gameLibrary/sqlite/migrationRows.ts';
import { historicalLibrary, parseHistorical } from '../gameLibrary/sqlite/historicalLibrary.ts';
import { STORAGE_LAB_MATRIX_DB_NAME, type LibrarySize } from './constants.ts';
import { resolveExactMatrixSizes } from './sizes.ts';
import { evaluateVolumePreflight } from './budgets.ts';
import {
  detectCursorWindowLimit,
  isMemoryProbeAvailable,
  probeMemoryAvailability,
  startMemorySampling,
  stopMemorySampling,
} from './memoryProbe.ts';
import { readPublishedDigests } from './publishedDigests.ts';
import {
  PerfProbe,
  mergePerfSnapshots,
  withPerfProbe,
  type PerfSnapshot,
} from './perfProbe.ts';

export type NativeProgress = {
  phase: string;
  size?: number;
  batch?: number | null;
  cursor?: number | null;
  message?: string;
};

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
  const withoutPlaceholder = results.filter(
    (r) => !(r.id === id && (r.runKey == null || r.runKey === id) && r.status === 'not_run'),
  );
  return [...withoutPlaceholder, next];
}

/**
 * Runs the automated matrix on device using Expo SQLite.
 * `sizes` must be exact selected volumes — never silently remapped.
 */
export async function runNativeAutomatedScenarios(opts: {
  instrumented?: boolean;
  sizes?: number[];
  /** Preferred: single selected LibrarySize — resolved exactly. */
  selectedSize?: LibrarySize;
  freeBytesInject?: number | null;
  onProgress?: (p: NativeProgress) => void;
}): Promise<{ results: ScenarioResult[]; report: StorageLabReport }> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');

  const sizes =
    opts.selectedSize != null
      ? resolveExactMatrixSizes(opts.selectedSize)
      : (opts.sizes ?? [0, 100]);
  // Guard: refuse any silent remap if caller passed sizes that look remapped.
  if (opts.selectedSize != null && (sizes.length !== 1 || sizes[0] !== opts.selectedSize)) {
    throw new Error('size_selection_tampered');
  }

  let results: ScenarioResult[] = emptyResults().map((r) => {
    const execution: ScenarioResult['execution'] =
      r.id === 'resume_after_forced_close' ? 'manual' : 'android';
    return { ...r, execution };
  });

  const metrics = createLabMetrics();
  const clock = new MetricsClock(metrics);
  let lastSqlite: StorageLabReport['sqlite'] | undefined;
  const labCaptureRef: { current: LabFailureCapture | null } = { current: null };
  const readLabCapture = (): LabFailureCapture | null => labCaptureRef.current;
  let lastPhase: Point | 'inspect' | 'source' | 'unknown' | null = null;
  const progressLog: LabProgressEvent[] = [];
  let cursorWindowHit: { suspected: boolean; evidence: string | null } = {
    suspected: false,
    evidence: null,
  };
  /** Aggregated lab probe across matrix volumes (vc12). */
  let aggregatedPerf: PerfSnapshot | null = null;
  const sqliteFilesByPhase: NonNullable<StorageLabReport['sqliteFilesByPhase']> = [];
  const recordSqlitePhase = async (phase: string, size?: number) => {
    const sample = await readLabSqliteFileBytes(STORAGE_LAB_MATRIX_DB_NAME);
    sqliteFilesByPhase.push({
      phase,
      size,
      dbBytes: sample.dbBytes,
      walBytes: sample.walBytes,
      shmBytes: sample.shmBytes,
      journalBytes: sample.journalBytes,
      dbStatus: sample.dbStatus,
      walStatus: sample.walStatus,
      shmStatus: sample.shmStatus,
      journalStatus: sample.journalStatus,
    });
  };

  const emit = (p: NativeProgress) => {
    progressLog.push({
      at: new Date().toISOString(),
      phase: p.phase,
      size: p.size,
      batch: p.batch ?? null,
      cursor: p.cursor ?? null,
      message: p.message,
    });
    opts.onProgress?.(p);
  };

  const diagnostics: LabDiagnostics = {
    api: await probeSha256Backend(),
    sha256SelfTest: null,
    lastFailure: null,
    journalState: null,
    backend: null,
    cursor: null,
    elapsedMs: null,
    selectedSize: opts.selectedSize ?? (sizes.length === 1 ? sizes[0] : null),
    testedSizes: sizes,
    preflight: null,
    progress: progressLog,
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

  const memAvail = isMemoryProbeAvailable();
  const primarySize = (opts.selectedSize ?? sizes[0] ?? 100) as LibrarySize;
  const preflight = evaluateVolumePreflight({
    size: primarySize,
    freeDiskBytes: disk.freeBytes,
    memoryProbeAvailable: memAvail,
  });
  diagnostics.preflight = preflight;
  emit({
    phase: 'preflight',
    size: primarySize,
    message: preflight.ok ? 'ok' : preflight.reasons.join(','),
  });

  if (!preflight.ok) {
    results = upsert(results, 'automated_matrix', {
      status: 'failed',
      detail: `preflight_blocked: ${preflight.reasons.join('; ')}`,
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      execution: 'android',
      runKey: 'automated_matrix',
    });
    clock.setAndroidPss(null);
    return {
      results,
      report: buildReport({
        scenarios: results,
        metrics,
        gitSha: readStorageLabGitSha(),
        versionCode: readStorageLabVersionCode(),
        instrumented: opts.instrumented !== false,
        diagnostics,
      }),
    };
  }

  let beforePss: number | null = null;
  let sampleInterval: number | null = null;
  if (memAvail) {
    const probe = await probeMemoryAvailability();
    if (probe.available) {
      beforePss = probe.sample.pssKb;
      const started = await startMemorySampling(250);
      if ('ok' in started && started.ok) sampleInterval = started.intervalMs;
    }
  } else {
    metrics.notes.push(
      'Android PSS probe unavailable — memory recipe remains NOT validated (failed/not_run).',
    );
    clock.setAndroidPss(null);
  }

  const sqliteSizes = await readLabSqliteFileBytes(STORAGE_LAB_MATRIX_DB_NAME);
  clock.setSqliteSizes(sqliteSizes.dbBytes, sqliteSizes.journalBytes, {
    walBytes: sqliteSizes.walBytes,
    shmBytes: sqliteSizes.shmBytes,
  });
  metrics.notes.push(sqliteSizes.note);

  // generate_library
  {
    emit({ phase: 'generate_library', message: `sizes=${sizes.join(',')}` });
    const startedAt = new Date().toISOString();
    const details: string[] = [];
    let ok = true;
    const genProbe = opts.instrumented === false ? null : new PerfProbe();
    await withPerfProbe(genProbe, async () => {
      for (const n of sizes) {
        try {
          const generate = async () => {
            const lib = syntheticLibrary(n);
            if (lib.games.length !== n) {
              ok = false;
              details.push(`n=${n} games=${lib.games.length}`);
              return;
            }
            const text = JSON.stringify(lib);
            const digest = await sha256Hex(text);
            if (!/^[a-f0-9]{64}$/.test(digest)) {
              ok = false;
              details.push(`n=${n} bad_digest`);
              return;
            }
            details.push(`n=${n} digest=${digest.slice(0, 12)}…`);
          };
          if (genProbe) await genProbe.span('generate_library', generate);
          else await generate();
        } catch (e) {
          ok = false;
          details.push(`n=${n} ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    });
    const genSnap = genProbe?.finish() ?? null;
    aggregatedPerf = genSnap;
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
    emit({ phase: 'migrate_happy', size: n, message: 'start' });
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    labCaptureRef.current = null;
    await recordSqlitePhase('before_migrate', n);
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    const sourceText = JSON.stringify(syntheticLibrary(n));
    const independentSourceDigest = await sha256Hex(sourceText);
    await kv.inject(sourceKey, sourceText);
    kv.locked = true;
    const volumeProbe = opts.instrumented === false ? null : new PerfProbe();
    try {
      clock.start('total');
      let openPhase: Point | null = null;
      let lastEmitAt = 0;
      await withPerfProbe(volumeProbe, async () => {
        await migrateSynthetic({
          owner: 'guest',
          kv,
          db: session.db,
          labKind: 'android_storage_lab',
          freeBytes: opts.freeBytesInject ?? disk.freeBytes ?? undefined,
          reopen: session.reopen,
          labCapture: (info) => {
            labCaptureRef.current = info;
            lastPhase = info.phase;
            if (!diagnostics.lastFailure) diagnostics.lastFailure = info;
            diagnostics.cursor = info.cursor;
            diagnostics.elapsedMs = info.elapsedMs;
            const cw = detectCursorWindowLimit(info.originalMessage);
            if (cw.suspected) cursorWindowHit = cw;
          },
          point: async (s, cursor) => {
            if (openPhase) clock.end(openPhase);
            lastPhase = s;
            clock.start(s);
            openPhase = s;
            // Throttle UI progress: always emit milestones; skip dense after_commit spam.
            const now = Date.now();
            const milestone =
              s === 'before_prepare' ||
              s === 'prepared' ||
              s === 'closed' ||
              s === 'validating' ||
              s === 'before_publish' ||
              s === 'publishing' ||
              s === 'published' ||
              s === 'before_commit';
            if (milestone || now - lastEmitAt >= 500) {
              lastEmitAt = now;
              emit({
                phase: s,
                size: n,
                cursor,
                batch: cursor,
                message: `migrate n=${n}`,
              });
            }
          },
        });
      });
      if (openPhase) clock.end(openPhase);
      clock.end('total');
      const volumeSnap = volumeProbe?.finish();
      if (volumeSnap) aggregatedPerf = mergePerfSnapshots(aggregatedPerf, volumeSnap);
      await recordSqlitePhase('after_migrate', n);
      const durationMs = Date.now() - t0;
      diagnostics.elapsedMs = durationMs;
      const route = await libraryRoute(session.db, 'guest');
      diagnostics.backend = route.backend;
      if (route.backend !== 'sqlite_v1') throw new Error('backend_not_published');
      const integrity =
        (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
          ?.integrity_check ?? null;
      const fkCount = (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM pragma_foreign_key_check'))?.n ?? -1;
      const games =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
      const digests = await readPublishedDigests(session.db, 'guest');
      if (!digests.source || !digests.target) {
        throw new Error('independent_manifest_digests_missing');
      }
      if (digests.source !== independentSourceDigest) {
        throw new Error('source_digest_mismatch_vs_independent_hash');
      }
      assertLabReference(n, digests.source, digests.target);
      const folders =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_folders'))?.n ??
        null;
      const annotations =
        (await session.db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM game_annotations'))
          ?.n ?? null;
      const libShape = historicalLibrary(parseHistorical(sourceText));
      lastSqlite = {
        integrityCheck: integrity,
        foreignKeyCheckCount: fkCount,
        games,
        folders,
        annotations,
        digests: { source: digests.source, target: digests.target },
      };
      const volSummary = (volumeSnap?.buckets ?? [])
        .slice(0, 5)
        .map((b) => `${b.category}=${b.exclusiveMs.toFixed(0)}ms/${b.calls}`)
        .join(',');
      results = upsert(results, 'migrate_happy', {
        status: 'passed',
        detail: `n=${n} source=${digests.source.slice(0, 12)}… target=${digests.target.slice(0, 12)}… durationMs=${durationMs} · top=${volSummary}`,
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

      emit({ phase: 'integrity_after_reopen', size: n, message: 'reopen' });
      await session.close();
      const reopened = await openNativeStorageLab('guest', { reset: false, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix-reopen' });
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
        await reopened.close();
      }
    } catch (e) {
      diagnostics.elapsedMs = Date.now() - t0;
      diagnostics.cursor = readLabCapture()?.cursor ?? diagnostics.cursor;
      const msg = e instanceof Error ? e.message : String(e);
      const cw = detectCursorWindowLimit(msg);
      if (cw.suspected) cursorWindowHit = cw;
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
      await session.close();
    }
  }

  // disk full simulation
  {
    emit({ phase: 'disk_full_preflight', message: 'inject freeBytes=64' });
    const startedAt = new Date().toISOString();
    labCaptureRef.current = null;
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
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
      await session.close();
    }
  }

  // corrupt source
  {
    emit({ phase: 'corrupt_source' });
    const startedAt = new Date().toISOString();
    labCaptureRef.current = null;
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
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
      await session.close();
    }
  }

  // incomplete_source (ported from Node — isolated engine)
  {
    emit({ phase: 'incomplete_source', message: 'isolated_engine' });
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    // no source inject
    kv.locked = true;
    try {
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: disk.freeBytes ?? undefined,
        reopen: session.reopen,
      });
      results = upsert(results, 'incomplete_source', {
        status: 'failed',
        detail: 'expected refusal',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'incomplete_source',
        outcomeKind: 'negative_expected',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = upsert(results, 'incomplete_source', {
        status: /absent|unreadable|corrupt/.test(msg) ? 'passed' : 'failed',
        detail: `${msg} · isolated_engine (not product consumer)`,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'incomplete_source',
        outcomeKind: 'negative_expected',
      });
    } finally {
      await session.close();
    }
  }

  // owner_switch_aba (isolated engine)
  {
    emit({ phase: 'owner_switch_aba', message: 'isolated_engine' });
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('A', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'A');
    await kv.setItem(
      CLOUD_SESSION_KEY,
      JSON.stringify({
        user: { id: 'A', email: 'lab@example.invalid' },
        accessToken: 'offline',
      }),
    );
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(2)));
    kv.locked = true;
    try {
      await migrateSynthetic({
        owner: 'A',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: disk.freeBytes ?? undefined,
        reopen: session.reopen,
        point: async (stage) => {
          if (stage === 'prepared') {
            for (const owner of ['B', 'A']) {
              await recordWorkspace(session.db, await readControl(session.db), owner, null);
            }
          }
        },
      });
      results = upsert(results, 'owner_switch_aba', {
        status: 'failed',
        detail: 'expected owner_changed',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'owner_switch_aba',
        outcomeKind: 'negative_expected',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = upsert(results, 'owner_switch_aba', {
        status: /owner_changed|journal_conflict/.test(msg) ? 'passed' : 'failed',
        detail: `${msg} · isolated_engine (not product consumer)`,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'owner_switch_aba',
        outcomeKind: 'negative_expected',
      });
    } finally {
      await session.close();
    }
  }

  // consumer_suspended_under_lock (isolated engine — OpeningsCorpusKeyValueStorage)
  {
    emit({ phase: 'consumer_suspended_under_lock', message: 'isolated_engine' });
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(5)));
    kv.locked = true;
    const legacy = new OpeningsCorpusKeyValueStorage(kv, async () => session.db);
    try {
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: disk.freeBytes ?? undefined,
        reopen: session.reopen,
        point: async (stage) => {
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
        },
      });
      results = upsert(results, 'consumer_suspended_under_lock', {
        status: 'failed',
        detail: 'expected consumer_suspended',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'consumer_suspended_under_lock',
        outcomeKind: 'negative_expected',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results = upsert(results, 'consumer_suspended_under_lock', {
        status: msg === 'interrupted' ? 'passed' : 'failed',
        detail: `${msg} · isolated_engine (OpeningsCorpusKeyValueStorage under lock — not live product UI)`,
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'consumer_suspended_under_lock',
        outcomeKind: 'negative_expected',
      });
    } finally {
      await session.close();
    }
  }

  // synthetic_backup_roundtrip (isolated engine — historical KV preserved)
  {
    emit({ phase: 'synthetic_backup_roundtrip', message: 'isolated_engine' });
    const startedAt = new Date().toISOString();
    const session = await openNativeStorageLab('guest', { reset: true, dbName: STORAGE_LAB_MATRIX_DB_NAME, purpose: 'matrix' });
    const kv = createMemoryLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(4)));
    kv.locked = true;
    try {
      const beforeKeys = await kv.getAllKeys();
      const before = await Promise.all(
        beforeKeys.map(async (k) => [k, await kv.getItem(k)] as const),
      );
      await migrateSynthetic({
        owner: 'guest',
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        freeBytes: disk.freeBytes ?? undefined,
        reopen: session.reopen,
      });
      const afterKeys = await kv.getAllKeys();
      const after = await Promise.all(
        afterKeys.map(async (k) => [k, await kv.getItem(k)] as const),
      );
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('historical_mutated');
      if (kv.writes !== 0) throw new Error('historical_writes');
      results = upsert(results, 'synthetic_backup_roundtrip', {
        status: 'passed',
        detail: 'historical KV preserved · isolated_engine',
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'synthetic_backup_roundtrip',
        outcomeKind: 'positive',
      });
    } catch (e) {
      results = upsert(results, 'synthetic_backup_roundtrip', {
        status: 'failed',
        detail: String(e),
        error: e instanceof Error ? e.message : String(e),
        startedAt,
        endedAt: new Date().toISOString(),
        execution: 'android',
        runKey: 'synthetic_backup_roundtrip',
        outcomeKind: 'positive',
      });
    } finally {
      await session.close();
    }
  }

  results = upsert(results, 'resume_after_forced_close', {
    status: 'needs_manual',
    detail:
      'Use Préparer / Reprendre — physical force-stop (AsyncStorage KV); distinct from simulated disk_full',
    startedAt: null,
    endedAt: null,
    execution: 'manual',
    runKey: 'resume_after_forced_close',
    outcomeKind: 'manual',
  });

  // Finalize memory + disk after
  const afterDisk = await readNativeFreeDiskBytes();
  clock.setNativeFreeDiskAfter(afterDisk.freeBytes);
  const afterSqlite = await readLabSqliteFileBytes(STORAGE_LAB_MATRIX_DB_NAME);
  clock.setSqliteSizes(afterSqlite.dbBytes, afterSqlite.journalBytes, {
    walBytes: afterSqlite.walBytes,
    shmBytes: afterSqlite.shmBytes,
  });

  if (memAvail) {
    const stopped = await stopMemorySampling();
    clock.setAndroidPss({
      beforePssKb: beforePss,
      afterPssKb: stopped?.pssKb ?? null,
      observedPeakPssKb: stopped?.peakPssKb ?? null,
      sampleCount: stopped?.sampleCount ?? 0,
      intervalMs: sampleInterval,
      observedIntervalMs: stopped?.observedIntervalMs ?? null,
      firstSampleAtMs: stopped?.firstSampleAtMs ?? null,
      lastSampleAtMs: stopped?.lastSampleAtMs ?? null,
      windowStartedAtMs: stopped?.windowStartedAtMs ?? null,
      windowEndedAtMs: stopped?.windowEndedAtMs ?? null,
      windowMs: stopped?.windowMs ?? null,
      expectedSampleCount: stopped?.expectedSampleCount ?? null,
      missedSampleEstimate: stopped?.missedSampleEstimate ?? null,
      cursorWindowSuspected: cursorWindowHit.suspected,
      cursorWindowEvidence: cursorWindowHit.evidence,
      note:
        stopped?.note ??
        'Observed peak across samples only — not a guaranteed absolute peak',
    });
  } else if (preflight.memoryValidation === 'failed') {
    clock.setAndroidPss(null);
  }

  const requiredAndroid = results.filter(
    (r) =>
      r.execution === 'android' &&
      (r.id === 'migrate_happy' ||
        r.id === 'integrity_after_reopen' ||
        r.id === 'disk_full_preflight' ||
        r.id === 'corrupt_source' ||
        r.id === 'incomplete_source' ||
        r.id === 'owner_switch_aba' ||
        r.id === 'consumer_suspended_under_lock' ||
        r.id === 'synthetic_backup_roundtrip' ||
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
      : `device matrix OK · tested exact sizes=[${sizes.join(',')}] · isolated_engine extras included`,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    execution: 'android',
    runKey: 'automated_matrix',
  });

  emit({ phase: 'done', message: failed ? 'failed' : 'passed' });
  diagnostics.progress = progressLog;

  return {
    results,
    report: buildReport({
      scenarios: results,
      metrics,
      gitSha: readStorageLabGitSha(),
      versionCode: readStorageLabVersionCode(),
      instrumented: opts.instrumented !== false,
      sqlite: lastSqlite,
      diagnostics,
      perf: aggregatedPerf,
      sqliteFilesByPhase,
    }),
  };
}
