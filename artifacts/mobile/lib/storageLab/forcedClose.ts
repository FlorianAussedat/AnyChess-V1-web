/**
 * Physical force-stop recipe helpers. Uses durable AsyncStorage KV so journal
 * and source survive process death. Simulated disk_full is separate.
 *
 * CRITICAL (vc8): never query the outer SQLite handle from a `point` callback
 * that runs inside `db.withTransaction` (inside_batch / before_commit /
 * before_publish / publishing) — Expo's serial queue deadlocks. Never query
 * after close and before reopen (`closed`). Durable proofs are written only
 * after commit (`after_commit`).
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../cloud/syncableKeys.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import {
  migrateSynthetic,
  libraryRoute,
  type LabFailureCapture,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import { createAsyncStorageLabKv } from './asyncLabKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { isStorageLabRuntime } from './environment.ts';
import { evaluateIntegrityAfterReopen } from './integrityAfterReopen.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  pointAllowsDurableProof,
  pointAllowsOuterDbRead,
  pointIsInsideTransaction,
  pointIsPostClose,
} from './pointDbAccess.ts';
import { readPublishedDigests } from './publishedDigests.ts';
import {
  classifyForcedCloseResume,
  type ResumeKind,
} from './resumeClassification.ts';

export const FORCED_CLOSE_OWNER = 'guest';
export const FORCED_CLOSE_SIZE = 202;
const ARM_FLAG = 'anychess.storagelab.forced_close.armed';
const STAGE_FLAG = 'anychess.storagelab.forced_close.stage';
const CURSOR_FLAG = 'anychess.storagelab.forced_close.cursor';
const OP_FLAG = 'anychess.storagelab.forced_close.operation_id';
const PROOF_FLAG = 'anychess.storagelab.forced_close.pre_interrupt_proof';
const REPORT_FLAG = 'anychess.storagelab.forced_close.report';
const INTERRUPT_COUNT_FLAG = 'anychess.storagelab.forced_close.interrupt_count';
const STALL_FLAG = 'anychess.storagelab.forced_close.stall';
/** Failed resume/prepare attempts (durable) — distinct from successful resumes. */
const ATTEMPTS_FLAG = 'anychess.storagelab.forced_close.failed_attempts';

// A proof restored in the same JS session cannot demonstrate process death.
const sessionId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
type Origin = { gitSha?: string | null; versionCode?: number | null; size?: number };

async function captureOrigin(): Promise<Origin> {
  const info = await import('./buildInfo.ts');
  return { gitSha: info.readStorageLabGitSha(), versionCode: info.readStorageLabVersionCode(), size: FORCED_CLOSE_SIZE };
}

export type ForcedCloseProof = Origin & {
  journalState?: string;
  sessionId?: string;
  capturedAt: string;
  stage: string;
  cursor: number;
  operationId: string | null;
  games: number | null;
  counters: unknown | null;
  digests: { source: string | null; target: string | null };
  interruptIndex: number;
  /** True when snapshot was read after commit on a safe outer handle. */
  postCommitVerified: boolean;
};

export type ForcedCloseResumeResult = Origin & {
  backend: string;
  games: number | null;
  integrityCheck: string | null;
  digests: { source: string | null; target: string | null };
  operationId: string | null;
  resumeStartCursor: number | null;
  preInterruptCursor: number | null;
  sameOperationId: boolean;
  resumedNotFromZero: boolean;
  noDuplication: boolean;
  integrityAfterReopen: {
    passed: boolean;
    detail: string;
    failingIds?: string[];
  } | null;
  interruptCount: number;
  preInterruptProof: ForcedCloseProof | null;
  preInterruptProofs: ForcedCloseProof[];
  resumeKind: ResumeKind;
  physicalInterruptValidated: boolean;
  resumeClassificationDetail: string;
  /** True only when mandatory checks for this resume kind all passed. */
  resumeOk: boolean;
  /** Journal state observed before migrateSynthetic on this resume. */
  journalStateBeforeResume?: string | null;
  /** True when copy already finished (validating/published) before this resume. */
  copyCompleteBeforeResume?: boolean;
  /** Note: validating resume cursor must not be sold as a new physical proof. */
  resumeRoleNote?: string;
  labCapture?: LabFailureCapture | null;
  error?: string;
};

export type ForcedCloseFailedAttempt = Origin & {
  at: string;
  kind: 'prepare' | 'resume';
  operationId: string | null;
  journalState: string | null;
  cursor: number | null;
  safeFailureCode: string | null;
  labCapture: LabFailureCapture | null;
  connectionId: string | null;
  detail: string;
};

export type ForcedCloseReport = {
  kind: 'anychess.storage_lab.forced_close.v1';
  failureKind: 'physical_force_stop';
  distinctFromSimulated: true;
  size: number;
  owner: string;
  generatedAt: string;
  preInterruptProofs: ForcedCloseProof[];
  lastResume: ForcedCloseResumeResult | null;
  /** Failed prepare/resume attempts (vc11) — exported even when resume incomplete. */
  failedAttempts: ForcedCloseFailedAttempt[];
  status: ForcedCloseStatus;
  stall: ForcedCloseStallDiagnosis | null;
};

export type ForcedCloseStatus = {
  armed: boolean;
  lastStage: string | null;
  lastCursor: number | null;
  operationId: string | null;
  interruptCount: number;
  backend: string | null;
  games: number | null;
  integrityCheck: string | null;
  digests: { source: string | null; target: string | null };
  journalState: string | null;
};

export type ForcedCloseStallDiagnosis = {
  stalled: boolean;
  reason: string | null;
  detail: string;
  canResumeWithoutReset: boolean;
  /** Do not start a second concurrent migrateSynthetic while this is true. */
  concurrentMigrationForbidden: true;
  status: ForcedCloseStatus;
};

async function flagKv() {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  return {
    async get(key: string) {
      return AsyncStorage.getItem(key);
    },
    async set(key: string, value: string) {
      await AsyncStorage.setItem(key, value);
    },
    async clearFlags() {
      await AsyncStorage.multiRemove([
        ARM_FLAG,
        STAGE_FLAG,
        CURSOR_FLAG,
        OP_FLAG,
        INTERRUPT_COUNT_FLAG,
        STALL_FLAG,
      ]);
    },
  };
}

async function readJsonFlag<T>(key: string): Promise<T | null> {
  const flags = await flagKv();
  const raw = await flags.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function appendProof(proof: ForcedCloseProof): Promise<ForcedCloseProof[]> {
  const flags = await flagKv();
  const prev = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? [];
  const next = [...prev, proof];
  await flags.set(PROOF_FLAG, JSON.stringify(next));
  return next;
}

async function appendFailedAttempt(
  attempt: ForcedCloseFailedAttempt,
): Promise<ForcedCloseFailedAttempt[]> {
  const flags = await flagKv();
  const prev = (await readJsonFlag<ForcedCloseFailedAttempt[]>(ATTEMPTS_FLAG)) ?? [];
  const next = [...prev, attempt].slice(-20);
  await flags.set(ATTEMPTS_FLAG, JSON.stringify(next));
  return next;
}

export async function readForcedCloseFailedAttempts(): Promise<ForcedCloseFailedAttempt[]> {
  return (await readJsonFlag<ForcedCloseFailedAttempt[]>(ATTEMPTS_FLAG)) ?? [];
}

export async function readOperationSnapshot(db: OpeningsSqlDatabase): Promise<{
  operationId: string | null;
  cursor: number | null;
  state: string | null;
  counters: unknown | null;
  digests: { source: string | null; target: string | null };
  games: number | null;
}> {
  if (db.usable === false) {
    throw new Error('sqlite_handle_expired');
  }
  const row = await db.getFirst<{
    operation_id: string;
    progress_cursor: string | number;
    state: string;
    counters_json: string;
    digests_json: string;
  }>(
    `SELECT operation_id, progress_cursor, state, counters_json, digests_json
     FROM migration_operations WHERE owner_id=? ORDER BY updated_at DESC LIMIT 1`,
    [FORCED_CLOSE_OWNER],
  );
  const games =
    (await db.getFirst<{ n: number }>(
      'SELECT COUNT(*) n FROM games WHERE workspace_id=? AND generation=(SELECT target_generation FROM migration_operations WHERE operation_id=?)',
      [FORCED_CLOSE_OWNER, row?.operation_id ?? null],
    ))?.n ?? null;
  let digests = { source: null as string | null, target: null as string | null };
  let counters: unknown | null = null;
  if (row?.digests_json) {
    try {
      const parsed = JSON.parse(row.digests_json) as {
        sourceDocumentSha256?: string;
        targetGenerationSha256?: string;
      };
      digests = {
        source: parsed.sourceDocumentSha256 ?? null,
        target: parsed.targetGenerationSha256 ?? null,
      };
    } catch {
      /* ignore */
    }
  }
  if (row?.counters_json) {
    try {
      counters = JSON.parse(row.counters_json);
    } catch {
      counters = null;
    }
  }
  return {
    operationId: row?.operation_id ?? null,
    cursor: row?.progress_cursor != null ? Number(row.progress_cursor) : null,
    state: row?.state ?? null,
    counters,
    digests,
    games,
  };
}

export function isCommittedPartialCopy(snap: Awaited<ReturnType<typeof readOperationSnapshot>>, cursor: number) {
  return snap.state === 'copying' && !!snap.operationId && cursor > 0 && cursor === snap.cursor &&
    snap.games != null && snap.games > 0 && snap.games < FORCED_CLOSE_SIZE &&
    (snap.counters as {gamesCopied?: number} | null)?.gamesCopied === snap.games &&
    [snap.digests.source, snap.digests.target].every(d => d && /^[a-f0-9]{64}$/.test(d));
}

/**
 * TX-safe point handler factory. Flags always update; outer DB reads only on
 * safe stages. Hold + durable proof only after commit.
 */
export function createForcedClosePointHandler(opts: {
  /** Live handle or getter — must follow NativeLabSession.db after reopen (vc11). */
  db: OpeningsSqlDatabase | (() => OpeningsSqlDatabase);
  onStage?: (stage: Point, cursor: number) => void;
  holdAt?: Point;
  holdMs?: number;
  /** Known operation id (captured at prepared / after_commit). */
  operationIdRef: { current: string | null };
  /** First hold only when undefined/null heldAt tracker. */
  heldRef?: { current: Point | null };
  /** Invoked after a durable post-commit proof is persisted. */
  onProof?: (proof: ForcedCloseProof, status: ForcedCloseStatus) => void;
}): (stage: Point, cursor: number) => Promise<void> {
  const getDb = typeof opts.db === 'function' ? opts.db : () => opts.db as OpeningsSqlDatabase;
  return async (stage, cursor) => {
    const flags = await flagKv();
    opts.onStage?.(stage, cursor);
    await flags.set(STAGE_FLAG, stage);
    await flags.set(CURSOR_FLAG, String(cursor));

    // Never touch outer DB inside a TX or after close.
    if (pointIsInsideTransaction(stage) || pointIsPostClose(stage)) {
      return;
    }

    if (!pointAllowsOuterDbRead(stage)) return;

    // Safe outer read — prepared / after_commit / validating / published / before_prepare.
    let snap: Awaited<ReturnType<typeof readOperationSnapshot>> | null = null;
    try {
      const db = getDb();
      if (db.usable === false) {
        await flags.set(
          STALL_FLAG,
          JSON.stringify({
            at: new Date().toISOString(),
            stage,
            reason: 'sqlite_handle_expired_on_safe_stage',
          }),
        );
        return;
      }
      snap = await readOperationSnapshot(db);
      if (snap.operationId) {
        opts.operationIdRef.current = snap.operationId;
        await flags.set(OP_FLAG, snap.operationId);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await flags.set(
        STALL_FLAG,
        JSON.stringify({ at: new Date().toISOString(), stage, reason: msg }),
      );
      // Do not rethrow on diagnostic read failure during non-hold stages —
      // migration must continue. Hold path requires a successful proof.
      if (!(opts.holdAt && stage === opts.holdAt) && stage !== 'after_commit') {
        return;
      }
      throw e;
    }

    const shouldHold =
      opts.holdAt != null &&
      stage === opts.holdAt &&
      pointAllowsDurableProof(stage) &&
      (opts.heldRef == null || opts.heldRef.current == null);

    if (!shouldHold) return;

    if (snap?.state === 'validating') return; // no partial batch left to interrupt
    if (!snap || !isCommittedPartialCopy(snap, cursor)) throw Error('partial_copy_not_verified');
    if (opts.heldRef) opts.heldRef.current = stage;
    const interruptIndex = Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0') + 1;
    await flags.set(INTERRUPT_COUNT_FLAG, String(interruptIndex));
    const proof: ForcedCloseProof = {
      ...await captureOrigin(),
      journalState: 'copying',
      sessionId,
      capturedAt: new Date().toISOString(),
      stage,
      cursor,
      operationId: snap?.operationId ?? opts.operationIdRef.current,
      games: snap?.games ?? null,
      counters: snap?.counters ?? null,
      digests: snap?.digests ?? { source: null, target: null },
      interruptIndex,
      postCommitVerified: true,
    };
    await appendProof(proof);
    // Persist report from flags + proof only — do not open a second lab session
    // while this migration connection is still live.
    await persistForcedCloseReportLight({ statusHint: null });
    const status = await readForcedCloseStatus({ flagsOnly: true });
    const proofs = await readForcedCloseProofs();
    const saved = proofs[proofs.length - 1];
    if (!status.armed || status.lastStage !== 'after_commit' || status.lastCursor !== cursor ||
        status.operationId !== proof.operationId || JSON.stringify(saved) !== JSON.stringify(proof)) {
      throw Error('hold_proof_not_durable');
    }
    opts.onProof?.(proof, status);
    await new Promise((r) => setTimeout(r, opts.holdMs ?? 120_000));
  };
}

export async function readForcedCloseStatus(opts?: {
  /** When true, skip SQLite and return flags only (safe concurrent with live migration). */
  flagsOnly?: boolean;
}): Promise<ForcedCloseStatus> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  const armed = (await flags.get(ARM_FLAG)) === '1';
  const lastStage = await flags.get(STAGE_FLAG);
  const cursorRaw = await flags.get(CURSOR_FLAG);
  const operationId = await flags.get(OP_FLAG);
  const interruptRaw = await flags.get(INTERRUPT_COUNT_FLAG);
  let backend: string | null = null;
  let games: number | null = null;
  let integrityCheck: string | null = null;
  let digests = { source: null as string | null, target: null as string | null };
  let journalState: string | null = null;
  if (!opts?.flagsOnly) {
    try {
      const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, {
        reset: false,
        purpose: 'forced-close-status',
      });
      try {
        const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER).catch(() => null);
        backend = route?.backend ?? null;
        const snap = await readOperationSnapshot(session.db);
        games = snap.games;
        digests = snap.digests;
        journalState = snap.state;
        integrityCheck =
          (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
            ?.integrity_check ?? null;
      } finally {
        await session.close();
      }
    } catch {
      // DB may not exist yet before prepare.
    }
  }
  return {
    armed,
    lastStage,
    lastCursor: cursorRaw != null ? Number(cursorRaw) : null,
    operationId,
    interruptCount: interruptRaw != null ? Number(interruptRaw) : 0,
    backend,
    games,
    integrityCheck,
    digests,
    journalState,
  };
}

/**
 * vc9 left armed=1 after prepare failed at deleteDatabaseAsync, without after_commit
 * proof. Clear that false armed state so a new prepare can run; do not touch source.
 */
export async function clearStaleArmedFromFailedPrepare(): Promise<{
  cleared: boolean;
  detail: string;
}> {
  const flags = await flagKv();
  const armed = (await flags.get(ARM_FLAG)) === '1';
  if (!armed) return { cleared: false, detail: 'not_armed' };
  const proofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? [];
  const stage = await flags.get(STAGE_FLAG);
  const durable = proofs.some((p) => p.postCommitVerified);
  if (durable || stage === 'after_commit') {
    return {
      cleared: false,
      detail: 'armed_with_durable_proof_or_after_commit — use resume, do not clear',
    };
  }
  // Armed without durable after_commit proof → failed prepare / early abort (vc9).
  await flags.clearFlags();
  return {
    cleared: true,
    detail: `cleared_stale_armed stage=${stage ?? 'null'} proofs=${proofs.length}`,
  };
}

export async function readForcedCloseReport(): Promise<ForcedCloseReport | null> {
  return readJsonFlag<ForcedCloseReport>(REPORT_FLAG);
}

/** Persist report without opening a second SQLite session (safe mid-migration). */
async function persistForcedCloseReportLight(opts: {
  statusHint: ForcedCloseStatus | null;
  lastResume?: ForcedCloseResumeResult | null;
  stall?: ForcedCloseStallDiagnosis | null;
}): Promise<ForcedCloseReport> {
  const flags = await flagKv();
  const prev = (await readForcedCloseReport()) ?? null;
  const proofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? prev?.preInterruptProofs ?? [];
  const cursorRaw = await flags.get(CURSOR_FLAG);
  const statusFromFlags: ForcedCloseStatus = {
    armed: (await flags.get(ARM_FLAG)) === '1',
    lastStage: (await flags.get(STAGE_FLAG)) ?? opts.statusHint?.lastStage ?? null,
    lastCursor:
      cursorRaw != null
        ? Number(cursorRaw)
        : (opts.statusHint?.lastCursor ?? prev?.status.lastCursor ?? null),
    operationId:
      (await flags.get(OP_FLAG)) ??
      opts.statusHint?.operationId ??
      prev?.status.operationId ??
      null,
    interruptCount: Number(
      (await flags.get(INTERRUPT_COUNT_FLAG)) ??
        opts.statusHint?.interruptCount ??
        prev?.status.interruptCount ??
        0,
    ),
    backend: opts.statusHint?.backend ?? prev?.status.backend ?? null,
    games: opts.statusHint?.games ?? prev?.status.games ?? null,
    integrityCheck:
      opts.statusHint?.integrityCheck ?? prev?.status.integrityCheck ?? null,
    digests:
      opts.statusHint?.digests ?? prev?.status.digests ?? { source: null, target: null },
    journalState: opts.statusHint?.journalState ?? prev?.status.journalState ?? null,
  };

  const attempts =
    (await readJsonFlag<ForcedCloseFailedAttempt[]>(ATTEMPTS_FLAG)) ??
    prev?.failedAttempts ??
    [];
  const next: ForcedCloseReport = {
    kind: 'anychess.storage_lab.forced_close.v1',
    failureKind: 'physical_force_stop',
    distinctFromSimulated: true,
    size: FORCED_CLOSE_SIZE,
    owner: FORCED_CLOSE_OWNER,
    generatedAt: new Date().toISOString(),
    preInterruptProofs: proofs,
    lastResume:
      opts.lastResume !== undefined ? opts.lastResume : (prev?.lastResume ?? null),
    failedAttempts: attempts,
    status: statusFromFlags,
    stall: opts.stall !== undefined ? opts.stall : (prev?.stall ?? null),
  };
  await flags.set(REPORT_FLAG, JSON.stringify(next));
  return next;
}

async function persistForcedCloseReport(
  patch: Partial<ForcedCloseReport> & { lastResume?: ForcedCloseResumeResult | null },
): Promise<ForcedCloseReport> {
  const status = await readForcedCloseStatus();
  return persistForcedCloseReportLight({
    statusHint: status,
    lastResume: patch.lastResume,
    stall: patch.stall,
  });
}

/**
 * Diagnose a stuck armed force-close without starting another migration.
 * vc7 Pixel: armed + inside_batch + cursor 0 + interrupts 0 + games 0.
 */
export async function diagnoseForcedCloseStall(opts?: {
  /** Prefer flags-only when a migration connection may already be live. */
  flagsOnly?: boolean;
}): Promise<ForcedCloseStallDiagnosis> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const status = await readForcedCloseStatus({ flagsOnly: opts?.flagsOnly });
  const stallRaw = await (await flagKv()).get(STALL_FLAG);
  let reason: string | null = null;
  let detail = '';
  let stalled = false;
  let canResumeWithoutReset = false;

  if (!status.armed) {
    return {
      stalled: false,
      reason: null,
      detail: 'not_armed',
      canResumeWithoutReset: false,
      concurrentMigrationForbidden: true,
      status,
    };
  }

  const stage = status.lastStage;
  if (
    stage === 'inside_batch' ||
    stage === 'before_commit' ||
    stage === 'before_publish' ||
    stage === 'publishing'
  ) {
    stalled = true;
    reason = 'point_callback_outer_db_in_transaction';
    detail =
      'Stage recorded inside an open SQLite transaction. vc7 queried the outer handle from point() and deadlocked the Expo write queue. Do not start a second migration. Resume without reset after installing vc8.';
    canResumeWithoutReset = true;
  } else if (stage === 'closed') {
    stalled = true;
    reason = 'closed_handle_query_risk';
    detail =
      'Last stage is closed (handle expired before reopen). Resume without reset; do not query the closed handle.';
    canResumeWithoutReset = true;
  } else if (stage === 'after_commit' && status.interruptCount > 0) {
    // Normal force-stop hold window — not a deadlock stall.
    stalled = false;
    reason = null;
    detail = 'armed_after_commit_awaiting_or_after_force_stop';
    canResumeWithoutReset = true;
  } else if (status.games === 0 && status.backend !== 'sqlite_v1' && status.interruptCount === 0) {
    stalled = true;
    reason = 'armed_incomplete_no_progress';
    detail =
      'Armed migration with no published progress and no interrupt proof. Likely interrupted before after_commit (vc7 deadlock). Resume without reset.';
    canResumeWithoutReset = true;
  }

  if (stallRaw) {
    try {
      const parsed = JSON.parse(stallRaw) as { reason?: string };
      if (parsed.reason) {
        reason = reason ?? parsed.reason;
        detail = `${detail} · stall_flag=${stallRaw}`;
      }
    } catch {
      detail = `${detail} · stall_flag_raw`;
    }
  }

  const diagnosis: ForcedCloseStallDiagnosis = {
    stalled,
    reason,
    detail,
    canResumeWithoutReset,
    concurrentMigrationForbidden: true,
    status,
  };
  await persistForcedCloseReportLight({ statusHint: status, stall: diagnosis });
  return diagnosis;
}

/**
 * Arms a 202-game migration and holds at after_commit so the operator can
 * force-stop. Journal + source live in AsyncStorage. Proof is written only
 * after commit (safe outer read).
 *
 * vc10 order (critical):
 * 1. Clear stale armed left by a failed vc9 prepare (no durable proof).
 * 2. Reset/init SQLite successfully (close-all → delete → create) — no arm yet.
 * 3. Only then arm flags + inject synthetic source.
 * Never replace source or set armed before reset succeeds.
 */
export async function prepareAndHoldForcedClose(opts: {
  holdMs?: number;
  onStage?: (stage: Point, cursor: number) => void;
  /** Fired once the durable after_commit proof is persisted — operator may force-stop. */
  onProofReady?: (proof: ForcedCloseProof, status: ForcedCloseStatus) => void;
}): Promise<{
  heldAt: Point;
  cursor: number;
  operationId: string | null;
  proof: ForcedCloseProof;
  staleArmedCleared: boolean;
}> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();

  // Refuse to clobber a recoverable stalled migration (vc7 deadlock resume path).
  const prior = await diagnoseForcedCloseStall({ flagsOnly: true });
  if (
    prior.stalled &&
    prior.canResumeWithoutReset &&
    prior.reason === 'point_callback_outer_db_in_transaction'
  ) {
    throw new Error(
      'storage_lab_prepare_refused_stalled_armed: use resume without reset',
    );
  }

  const stale = await clearStaleArmedFromFailedPrepare();
  if ((await flags.get(ARM_FLAG)) === '1' && (await readForcedCloseProofs()).length) {
    throw Error('storage_lab_prepare_refused_armed: resume without reset');
  }

  // Reset FIRST — no ARM_FLAG, no source inject until workspace is ready.
  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, {
    reset: true,
    purpose: 'forced-close-prepare-reset',
  });

  let armed = false;
  const operationIdRef = { current: null as string | null };
  const heldRef = { current: null as Point | null };
  let heldProof: ForcedCloseProof | null = null;
  let heldCursor = 0;
  const holdMs = opts.holdMs ?? 120_000;

  try {
    // Init succeeded — now arm and replace synthetic source.
    await flags.clearFlags();
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.multiRemove([PROOF_FLAG, REPORT_FLAG, ATTEMPTS_FLAG]);
    await flags.set(ARM_FLAG, '1');
    await flags.set(INTERRUPT_COUNT_FLAG, '0');
    armed = true;

    const kv = await createAsyncStorageLabKv();
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, FORCED_CLOSE_OWNER);
    await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(FORCED_CLOSE_SIZE)));
    kv.locked = true;

    const prepareCapture: { current: LabFailureCapture | null } = { current: null };
    try {
      await migrateSynthetic({
        owner: FORCED_CLOSE_OWNER,
        kv,
        db: session.db,
        labKind: 'android_storage_lab',
        reopen: session.reopen,
        labCapture: (info) => {
          prepareCapture.current = { ...info, connectionId: session.connectionId };
        },
        point: createForcedClosePointHandler({
          db: () => session.db,
          onStage: opts.onStage,
          holdAt: 'after_commit',
          holdMs,
          operationIdRef,
          heldRef,
          onProof: (proof, status) => {
            heldProof = proof;
            heldCursor = proof.cursor;
            opts.onProofReady?.(proof, status);
          },
        }),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      await appendFailedAttempt({
        at: new Date().toISOString(),
        ...await captureOrigin(),
        kind: 'prepare',
        operationId: operationIdRef.current,
        journalState: null,
        cursor: heldCursor || null,
        safeFailureCode: code,
        labCapture: prepareCapture.current,
        connectionId: session.connectionId,
        detail: prepareCapture.current
          ? `${prepareCapture.current.phase}/${prepareCapture.current.functionName}: ${prepareCapture.current.originalMessage}`
          : code,
      });
      await persistForcedCloseReportLight({ statusHint: null }).catch(() => {});
      throw error;
    }
    // The operator missed the hold. Publication after timeout is not a kill.
    await flags.set(ARM_FLAG, '0');
    await persistForcedCloseReportLight({ statusHint: null });
    return {
      heldAt: heldRef.current ?? 'after_commit',
      cursor: heldCursor,
      operationId: operationIdRef.current,
      proof: heldProof ?? {
        capturedAt: new Date().toISOString(),
        stage: 'after_commit',
        cursor: heldCursor,
        operationId: operationIdRef.current,
        games: null,
        counters: null,
        digests: { source: null, target: null },
        interruptIndex: 1,
        postCommitVerified: false,
      },
      staleArmedCleared: stale.cleared,
    };
  } catch (error) {
    // Reset failed or migrate failed before durable proof → do not leave false armed.
    if (armed && !heldProof) {
      await flags.clearFlags().catch(() => {});
    }
    throw error;
  } finally {
    // Critical close — never swallow; leave handle registered if close fails.
    await session.close();
  }
}

/**
 * Resume after force-stop / relaunch. Never resets the DB.
 * Optionally holds again at after_commit for successive physical interrupts.
 */
export async function resumeForcedCloseMigration(opts: {
  onStage?: (stage: Point, cursor: number) => void;
  holdAt?: Point;
  onProofReady?: (proof: ForcedCloseProof, status: ForcedCloseStatus) => void;
  holdMs?: number;
} = {}): Promise<ForcedCloseResumeResult> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');

  // Refuse to start a concurrent migration while diagnosing a live stall with
  // an already-running prepare — callers must not invoke prepare+resume together.
  const prior = await diagnoseForcedCloseStall();
  if (prior.stalled && prior.reason === 'point_callback_outer_db_in_transaction') {
    // Safe to resume: the deadlocked process is gone after force-stop/relaunch.
    // Clear the stall flag so UI unlocks; keep armed + journal.
    const flags = await flagKv();
    await flags.set(
      STALL_FLAG,
      JSON.stringify({
        at: new Date().toISOString(),
        clearedBy: 'resume_without_reset',
        priorReason: prior.reason,
      }),
    );
  }

  const flags = await flagKv();
  const kv = await createAsyncStorageLabKv();
  kv.locked = true;
  const sourceText = await kv.getItem(sourceKey);
  const independentSourceDigest = sourceText ? await sha256Hex(sourceText) : null;
  const preProofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? [];
  const lastProof = preProofs.length ? preProofs[preProofs.length - 1]! : null;
  const expectedOp = (await flags.get(OP_FLAG)) ?? lastProof?.operationId ?? null;
  const preInterruptCursor = lastProof?.cursor ?? null;

  // reset: false — preserve existing journal / recipe / proofs / DB (vc10 op).
  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, {
    reset: false,
    purpose: 'forced-close-resume',
  });
  const operationIdRef = { current: expectedOp };
  const heldRef = { current: null as Point | null };
  let resumeStartCursor: number | null = null;
  let firstStageSeen = false;
  const labCaptureRef: { current: LabFailureCapture | null } = { current: null };
  let journalStateBeforeResume: string | null = null;
  let copyCompleteBeforeResume = false;
  let resumeRoleNote = '';

  try {
    const beforeSnap = await readOperationSnapshot(session.db);
    resumeStartCursor = beforeSnap.cursor;
    journalStateBeforeResume = beforeSnap.state;
    copyCompleteBeforeResume =
      beforeSnap.state === 'validating' || beforeSnap.state === 'published';
    if (copyCompleteBeforeResume) {
      resumeRoleNote =
        `Journal already ${beforeSnap.state} at cursor=${beforeSnap.cursor} before resume — ` +
        `this is validation/publish continuation, not a new physical interrupt proof ` +
        `(durable physical proof stays at cursor=${preInterruptCursor ?? 'n/a'}).`;
    } else {
      resumeRoleNote =
        `Journal ${beforeSnap.state ?? 'unknown'} at cursor=${beforeSnap.cursor}; ` +
        `physical proof cursor=${preInterruptCursor ?? 'n/a'} kept separate.`;
    }
    if (beforeSnap.operationId) {
      operationIdRef.current = beforeSnap.operationId;
      await flags.set(OP_FLAG, beforeSnap.operationId);
    }

    await migrateSynthetic({
      owner: FORCED_CLOSE_OWNER,
      kv,
      db: session.db,
      labKind: 'android_storage_lab',
      reopen: session.reopen,
      labCapture: (info) => {
        labCaptureRef.current = { ...info, connectionId: session.connectionId };
      },
      point: createForcedClosePointHandler({
        db: () => session.db,
        onStage: (stage, cursor) => {
          if (!firstStageSeen) {
            firstStageSeen = true;
            if (resumeStartCursor == null) resumeStartCursor = cursor;
          }
          opts.onStage?.(stage, cursor);
        },
        holdAt: opts.holdAt,
        onProof: opts.onProofReady,
        holdMs: opts.holdMs,
        operationIdRef,
        heldRef: opts.holdAt ? heldRef : undefined,
      }),
    });

    const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER);
    const snap = await readOperationSnapshot(session.db);
    const integrityCheck =
      (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
        ?.integrity_check ?? null;

    const sameOperationId =
      expectedOp != null && snap.operationId != null
        ? expectedOp === snap.operationId
        : snap.operationId != null;
    const noDuplication = snap.games === FORCED_CLOSE_SIZE;

    let integrityAfterReopen: ForcedCloseResumeResult['integrityAfterReopen'] = null;
    // Re-read published digests after physical close/reopen — never pass null generation/lastBatch.
    if (sourceText && independentSourceDigest) {
      await session.close();
      const reopened = await openNativeStorageLab(FORCED_CLOSE_OWNER, {
        reset: false,
        purpose: 'forced-close-integrity-reopen',
      });
      try {
        const published = await readPublishedDigests(reopened.db, FORCED_CLOSE_OWNER);
        const evaluated = await evaluateIntegrityAfterReopen({
          db: reopened.db,
          owner: FORCED_CLOSE_OWNER,
          expectedGames: FORCED_CLOSE_SIZE,
          sourceDocumentText: sourceText,
          independentSourceDigest,
          published: {
            source: published.source,
            target: published.target,
            counters: published.counters,
            generation: published.generation,
            lastBatch: published.lastBatch,
          },
          priorTargetDigest: published.target ?? snap.digests.target,
        });
        integrityAfterReopen = {
          passed: evaluated.passed,
          detail: evaluated.detail,
          failingIds: evaluated.failingIds,
        };
        if (published.source) snap.digests.source = published.source;
        if (published.target) snap.digests.target = published.target;
      } finally {
        await reopened.close();
      }
    }

    const allProofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? preProofs;
    const interruptCount = Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0');
    const published =
      route.backend === 'sqlite_v1' &&
      snap.games === FORCED_CLOSE_SIZE &&
      integrityCheck === 'ok' &&
      !!snap.digests.source &&
      !!snap.digests.target;
    const classification = classifyForcedCloseResume({
      resumeStartCursor,
      preInterruptCursor,
      interruptCount,
      preInterruptProofs: allProofs,
      published,
      games: snap.games,
      expectedGames: FORCED_CLOSE_SIZE,
    });
    if (lastProof?.sessionId && (
      lastProof.sessionId === sessionId || !prior.status.armed ||
      !isCommittedPartialCopy(beforeSnap, lastProof.cursor) ||
      beforeSnap.operationId !== lastProof.operationId || beforeSnap.games !== lastProof.games ||
      beforeSnap.digests.source !== independentSourceDigest ||
      beforeSnap.digests.source !== lastProof.digests.source ||
      beforeSnap.digests.target !== lastProof.digests.target
    )) {
      classification.physicalInterruptValidated = false;
      classification.detail = 'No matching committed partial copy from a previous session';
    }
    // recovery_blocked_before_first_commit: integrity OK is enough (not a physical claim).
    // physical_* kinds: require durable proof + resumedNotFromZero.
    // published_without_sufficient_physical_proof: never resumeOk for physical recipe.
    const resumeOkFinal =
      classification.kind === 'recovery_blocked_before_first_commit'
        ? published &&
          sameOperationId &&
          noDuplication &&
          (integrityAfterReopen?.passed ?? false)
        : classification.kind === 'published_without_sufficient_physical_proof'
          ? false
          : published &&
            sameOperationId &&
            noDuplication &&
            (integrityAfterReopen?.passed ?? false) &&
            classification.physicalInterruptValidated &&
            classification.resumedNotFromZero;

    const result: ForcedCloseResumeResult = {
      ...await captureOrigin(),
      backend: route.backend,
      games: snap.games,
      integrityCheck,
      digests: snap.digests,
      operationId: snap.operationId,
      resumeStartCursor,
      preInterruptCursor,
      sameOperationId,
      resumedNotFromZero: classification.resumedNotFromZero,
      noDuplication,
      integrityAfterReopen,
      interruptCount,
      preInterruptProof: allProofs.length ? allProofs[allProofs.length - 1]! : lastProof,
      preInterruptProofs: allProofs,
      resumeKind: classification.kind,
      physicalInterruptValidated: resumeOkFinal && classification.physicalInterruptValidated,
      resumeClassificationDetail: classification.detail,
      resumeOk: resumeOkFinal,
      journalStateBeforeResume,
      copyCompleteBeforeResume,
      resumeRoleNote,
      labCapture: labCaptureRef.current,
      error: resumeOkFinal
        ? undefined
        : [
            !(integrityAfterReopen?.passed ?? false)
              ? `integrity:${integrityAfterReopen?.detail ?? 'missing'}`
              : null,
            !classification.physicalInterruptValidated &&
            classification.kind !== 'recovery_blocked_before_first_commit'
              ? `physical_proof:${classification.detail}`
              : null,
            !sameOperationId ? 'operation_id_mismatch' : null,
            !noDuplication ? 'duplication_or_count' : null,
          ]
            .filter(Boolean)
            .join(' · ') || classification.detail,
    };

    if (published) {
      await flags.clearFlags();
    }

    await persistForcedCloseReport({ lastResume: result, stall: null });
    return result;
  } catch (error) {
    const code = error instanceof Error ? error.message : String(error);
    const cap = labCaptureRef.current;
    await appendFailedAttempt({
      at: new Date().toISOString(),
      ...await captureOrigin(),
      kind: 'resume',
      operationId: operationIdRef.current ?? expectedOp,
      journalState: journalStateBeforeResume,
      cursor: resumeStartCursor,
      safeFailureCode: code,
      labCapture: cap,
      connectionId: session.connectionId,
      detail: cap
        ? `${cap.phase}/${cap.functionName} cursor=${cap.cursor}: ${cap.originalMessage}`
        : code,
    });
    // Preserve source, journal, proofs, DB — only record the failed attempt.
    await persistForcedCloseReportLight({
      statusHint: null,
      lastResume: {
        ...await captureOrigin(),
        backend: 'async_v1',
        games: null,
        integrityCheck: null,
        digests: { source: null, target: null },
        operationId: operationIdRef.current ?? expectedOp,
        resumeStartCursor,
        preInterruptCursor,
        sameOperationId: false,
        resumedNotFromZero: false,
        noDuplication: false,
        integrityAfterReopen: null,
        interruptCount: Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0'),
        preInterruptProof: lastProof,
        preInterruptProofs: preProofs,
        resumeKind: 'published_without_sufficient_physical_proof',
        physicalInterruptValidated: false,
        resumeClassificationDetail: resumeRoleNote || 'resume_failed',
        resumeOk: false,
        journalStateBeforeResume,
        copyCompleteBeforeResume,
        resumeRoleNote,
        labCapture: cap,
        error: cap
          ? `labCapture:${cap.phase}/${cap.functionName}:${cap.originalMessage}`
          : code,
      },
    }).catch(() => {});
    throw error;
  } finally {
    // Session may already be closed before integrity reopen — only close if still usable.
    if (session.db.usable !== false) {
      await session.close();
    }
  }
}

/** Latest consolidated proofs for share/export (multiple successive interrupts). */
export async function readForcedCloseProofs(): Promise<ForcedCloseProof[]> {
  return (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? [];
}
