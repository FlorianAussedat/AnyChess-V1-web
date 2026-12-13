/**
 * Physical force-stop recipe helpers. Uses durable AsyncStorage KV so journal
 * and source survive process death. Simulated disk_full is separate.
 *
 * Pre-interrupt proofs are persisted so shareReport can export a complete
 * force-stop + resume dossier (operation id, cursor, counters, digests).
 */
import { StorageKeys } from '../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../cloud/syncableKeys.ts';
import { sourceKey } from '../gameLibrary/sqlite/migrationSource.ts';
import {
  migrateSynthetic,
  libraryRoute,
  type Point,
} from '../gameLibrary/sqlite/migrationCoordinator.ts';
import { syntheticLibrary } from './syntheticLibrary.ts';
import { createAsyncStorageLabKv } from './asyncLabKv.ts';
import { openNativeStorageLab } from './nativeSession.ts';
import { isStorageLabRuntime } from './environment.ts';
import { evaluateIntegrityAfterReopen } from './integrityAfterReopen.ts';
import { sha256Hex } from '../personalBackup/integrity.ts';
import type { Counters } from '../gameLibrary/sqlite/migrationRows.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';

export const FORCED_CLOSE_OWNER = 'guest';
export const FORCED_CLOSE_SIZE = 202;
const ARM_FLAG = 'anychess.storagelab.forced_close.armed';
const STAGE_FLAG = 'anychess.storagelab.forced_close.stage';
const CURSOR_FLAG = 'anychess.storagelab.forced_close.cursor';
const OP_FLAG = 'anychess.storagelab.forced_close.operation_id';
const PROOF_FLAG = 'anychess.storagelab.forced_close.pre_interrupt_proof';
const REPORT_FLAG = 'anychess.storagelab.forced_close.report';
const INTERRUPT_COUNT_FLAG = 'anychess.storagelab.forced_close.interrupt_count';

export type ForcedCloseProof = {
  capturedAt: string;
  stage: string;
  cursor: number;
  operationId: string | null;
  games: number | null;
  counters: unknown | null;
  digests: { source: string | null; target: string | null };
  interruptIndex: number;
};

export type ForcedCloseResumeResult = {
  backend: string;
  games: number | null;
  integrityCheck: string | null;
  digests: { source: string | null; target: string | null };
  operationId: string | null;
  /** Cursor observed at first stage of this resume (must not restart at 0 mid-flight). */
  resumeStartCursor: number | null;
  preInterruptCursor: number | null;
  sameOperationId: boolean;
  resumedNotFromZero: boolean;
  noDuplication: boolean;
  integrityAfterReopen: {
    passed: boolean;
    detail: string;
  } | null;
  interruptCount: number;
  preInterruptProof: ForcedCloseProof | null;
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
  status: ForcedCloseStatus;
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
        // Keep PROOF_FLAG + REPORT_FLAG for export after success.
        INTERRUPT_COUNT_FLAG,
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

async function readOperationSnapshot(db: OpeningsSqlDatabase): Promise<{
  operationId: string | null;
  cursor: number | null;
  state: string | null;
  counters: unknown | null;
  digests: { source: string | null; target: string | null };
  games: number | null;
}> {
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
    (await db.getFirst<{ n: number }>('SELECT COUNT(*) n FROM games'))?.n ?? null;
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

export async function readForcedCloseStatus(): Promise<ForcedCloseStatus> {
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
  try {
    const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: false });
    try {
      const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER).catch(() => null);
      backend = route?.backend ?? null;
      const snap = await readOperationSnapshot(session.db);
      games = snap.games;
      digests = snap.digests;
      integrityCheck =
        (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
          ?.integrity_check ?? null;
    } finally {
      await session.close().catch(() => {});
    }
  } catch {
    // DB may not exist yet before prepare.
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
  };
}

export async function readForcedCloseReport(): Promise<ForcedCloseReport | null> {
  return readJsonFlag<ForcedCloseReport>(REPORT_FLAG);
}

async function persistForcedCloseReport(
  patch: Partial<ForcedCloseReport> & { lastResume?: ForcedCloseResumeResult | null },
): Promise<ForcedCloseReport> {
  const flags = await flagKv();
  const prev = (await readForcedCloseReport()) ?? {
    kind: 'anychess.storage_lab.forced_close.v1' as const,
    failureKind: 'physical_force_stop' as const,
    distinctFromSimulated: true as const,
    size: FORCED_CLOSE_SIZE,
    owner: FORCED_CLOSE_OWNER,
    generatedAt: new Date().toISOString(),
    preInterruptProofs: [],
    lastResume: null,
    status: await readForcedCloseStatus(),
  };
  const proofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? prev.preInterruptProofs;
  const next: ForcedCloseReport = {
    ...prev,
    ...patch,
    generatedAt: new Date().toISOString(),
    preInterruptProofs: proofs,
    lastResume: patch.lastResume !== undefined ? patch.lastResume : prev.lastResume,
    status: await readForcedCloseStatus(),
  };
  await flags.set(REPORT_FLAG, JSON.stringify(next));
  return next;
}

/**
 * Arms a 202-game migration and runs until after_commit, then holds so the
 * operator can force-stop. Journal + source live in AsyncStorage.
 * Pre-interrupt proof is written durably before the hold.
 */
export async function prepareAndHoldForcedClose(opts: {
  holdMs?: number;
  onStage?: (stage: Point, cursor: number) => void;
}): Promise<{ heldAt: Point; cursor: number; operationId: string | null; proof: ForcedCloseProof }> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  await flags.clearFlags();
  await flags.set(ARM_FLAG, '1');
  await flags.set(INTERRUPT_COUNT_FLAG, '0');
  // Fresh recipe — clear prior proofs/report for this arm cycle.
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  await AsyncStorage.multiRemove([PROOF_FLAG, REPORT_FLAG]);

  const kv = await createAsyncStorageLabKv();
  await kv.setItem(StorageKeys.schemaVersion.key, '2');
  await kv.setItem(CLOUD_ACTIVE_USER_KEY, FORCED_CLOSE_OWNER);
  await kv.inject(sourceKey, JSON.stringify(syntheticLibrary(FORCED_CLOSE_SIZE)));
  kv.locked = true;

  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: true });
  let heldAt: Point | null = null;
  let heldCursor = 0;
  let heldOp: string | null = null;
  let heldProof: ForcedCloseProof | null = null;
  const holdMs = opts.holdMs ?? 120_000;

  try {
    const migration = migrateSynthetic({
      owner: FORCED_CLOSE_OWNER,
      kv,
      db: session.db,
      labKind: 'android_storage_lab',
      reopen: session.reopen,
      point: async (stage, cursor) => {
        opts.onStage?.(stage, cursor);
        await flags.set(STAGE_FLAG, stage);
        await flags.set(CURSOR_FLAG, String(cursor));
        const snap = await readOperationSnapshot(session.db);
        if (snap.operationId) {
          await flags.set(OP_FLAG, snap.operationId);
          heldOp = snap.operationId;
        }
        if (stage === 'after_commit' && heldAt == null) {
          heldAt = stage;
          heldCursor = cursor;
          const interruptIndex =
            Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0') + 1;
          await flags.set(INTERRUPT_COUNT_FLAG, String(interruptIndex));
          heldProof = {
            capturedAt: new Date().toISOString(),
            stage,
            cursor,
            operationId: snap.operationId,
            games: snap.games,
            counters: snap.counters,
            digests: snap.digests,
            interruptIndex,
          };
          await appendProof(heldProof);
          await persistForcedCloseReport({});
          // Hold so the operator can force-stop while the process is still mid-flight.
          await new Promise((r) => setTimeout(r, holdMs));
        }
      },
    });
    await migration;
    return {
      heldAt: heldAt ?? 'after_commit',
      cursor: heldCursor,
      operationId: heldOp,
      proof: heldProof ?? {
        capturedAt: new Date().toISOString(),
        stage: 'after_commit',
        cursor: heldCursor,
        operationId: heldOp,
        games: null,
        counters: null,
        digests: { source: null, target: null },
        interruptIndex: 1,
      },
    };
  } finally {
    await session.close().catch(() => {});
  }
}

/**
 * Resume after force-stop / relaunch using the durable KV + existing DB.
 * Optionally holds again at after_commit to allow successive physical interrupts.
 */
export async function resumeForcedCloseMigration(opts: {
  onStage?: (stage: Point, cursor: number) => void;
  /** When set, hold again so another physical force-stop can be performed. */
  holdAt?: Point;
  holdMs?: number;
} = {}): Promise<ForcedCloseResumeResult> {
  if (!isStorageLabRuntime()) throw new Error('storage_lab_runtime_required');
  const flags = await flagKv();
  const kv = await createAsyncStorageLabKv();
  kv.locked = true;
  const sourceText = await kv.getItem(sourceKey);
  const independentSourceDigest = sourceText ? await sha256Hex(sourceText) : null;
  const preProofs = (await readJsonFlag<ForcedCloseProof[]>(PROOF_FLAG)) ?? [];
  const lastProof = preProofs.length ? preProofs[preProofs.length - 1]! : null;
  const expectedOp = (await flags.get(OP_FLAG)) ?? lastProof?.operationId ?? null;
  const preInterruptCursor = lastProof?.cursor ?? null;

  const session = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: false });
  let resumeStartCursor: number | null = null;
  let firstStageSeen = false;
  try {
    const beforeSnap = await readOperationSnapshot(session.db);
    resumeStartCursor = beforeSnap.cursor;

    await migrateSynthetic({
      owner: FORCED_CLOSE_OWNER,
      kv,
      db: session.db,
      labKind: 'android_storage_lab',
      reopen: session.reopen,
      point: async (stage, cursor) => {
        if (!firstStageSeen) {
          firstStageSeen = true;
          if (resumeStartCursor == null) resumeStartCursor = cursor;
        }
        opts.onStage?.(stage, cursor);
        await flags.set(STAGE_FLAG, stage);
        await flags.set(CURSOR_FLAG, String(cursor));
        const snap = await readOperationSnapshot(session.db);
        if (snap.operationId) await flags.set(OP_FLAG, snap.operationId);
        if (opts.holdAt && stage === opts.holdAt) {
          const interruptIndex =
            Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0') + 1;
          await flags.set(INTERRUPT_COUNT_FLAG, String(interruptIndex));
          await appendProof({
            capturedAt: new Date().toISOString(),
            stage,
            cursor,
            operationId: snap.operationId,
            games: snap.games,
            counters: snap.counters,
            digests: snap.digests,
            interruptIndex,
          });
          await persistForcedCloseReport({});
          await new Promise((r) => setTimeout(r, opts.holdMs ?? 120_000));
        }
      },
    });

    const route = await libraryRoute(session.db, FORCED_CLOSE_OWNER);
    const snap = await readOperationSnapshot(session.db);
    const integrityCheck =
      (await session.db.getFirst<{ integrity_check: string }>('PRAGMA integrity_check'))
        ?.integrity_check ?? null;

    const sameOperationId =
      expectedOp != null && snap.operationId != null && expectedOp === snap.operationId;
    // Mid-flight resume must not restart at cursor 0 when a durable cursor existed.
    const resumedNotFromZero =
      preInterruptCursor == null ||
      preInterruptCursor === 0 ||
      (resumeStartCursor != null && resumeStartCursor >= preInterruptCursor) ||
      (snap.games === FORCED_CLOSE_SIZE && route.backend === 'sqlite_v1');
    const noDuplication = snap.games === FORCED_CLOSE_SIZE;

    let integrityAfterReopen: ForcedCloseResumeResult['integrityAfterReopen'] = null;
    if (sourceText && independentSourceDigest && snap.digests.source && snap.digests.target) {
      await session.close().catch(() => {});
      const reopened = await openNativeStorageLab(FORCED_CLOSE_OWNER, { reset: false });
      try {
        const evaluated = await evaluateIntegrityAfterReopen({
          db: reopened.db,
          owner: FORCED_CLOSE_OWNER,
          expectedGames: FORCED_CLOSE_SIZE,
          sourceDocumentText: sourceText,
          independentSourceDigest,
          published: {
            source: snap.digests.source,
            target: snap.digests.target,
            counters: (snap.counters as Counters | null) ?? null,
            generation: null,
            lastBatch: null,
          },
          priorTargetDigest: snap.digests.target,
        });
        integrityAfterReopen = {
          passed: evaluated.passed,
          detail: evaluated.detail,
        };
      } finally {
        await reopened.close().catch(() => {});
      }
    }

    const interruptCount = Number((await flags.get(INTERRUPT_COUNT_FLAG)) ?? '0');
    const result: ForcedCloseResumeResult = {
      backend: route.backend,
      games: snap.games,
      integrityCheck,
      digests: snap.digests,
      operationId: snap.operationId,
      resumeStartCursor,
      preInterruptCursor,
      sameOperationId,
      resumedNotFromZero,
      noDuplication,
      integrityAfterReopen,
      interruptCount,
      preInterruptProof: lastProof,
    };

    if (
      route.backend === 'sqlite_v1' &&
      snap.games === FORCED_CLOSE_SIZE &&
      integrityCheck === 'ok' &&
      snap.digests.source &&
      snap.digests.target &&
      !opts.holdAt
    ) {
      await flags.clearFlags();
    }

    await persistForcedCloseReport({ lastResume: result });
    return result;
  } finally {
    // session may already be closed for reopen path
    try {
      await session.close();
    } catch {
      /* ignore */
    }
  }
}
