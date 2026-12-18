/**
 * Lot 02C pass 6 — physical recipe harness for product-path frontiers.
 *
 * Arms controlled force-close points, verifies state after reopen, and builds
 * an anonymized synthetic report. Does not build an APK or touch Storage Lab.
 */
import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { control } from './recoveryBlobs.ts';
import {
  classifyStorageFailure,
  getCombinedBusyLock,
  inspectDurableStorageBarrier,
  type StorageBarrierDiagnosis,
} from '../../storage/storageCoordination.ts';
import { assertStorageWritable } from '../../storage/productStorageServices.ts';
import { libraryAdmissionBusy } from './legacyAccess.ts';
import { isProductRehearsalRuntime } from './productRehearsalRuntime.ts';

export type PhysicalFrontier =
  | 'before_prepare'
  | 'after_prepare'
  | 'inside_batch'
  | 'before_publish'
  | 'after_publish'
  | 'before_document'
  | 'after_document'
  | 'before_score_commit'
  | 'after_score_commit'
  | 'before_finalize'
  | 'after_finalize';

const FRONTIERS: readonly PhysicalFrontier[] = [
  'before_prepare',
  'after_prepare',
  'inside_batch',
  'before_publish',
  'after_publish',
  'before_document',
  'after_document',
  'before_score_commit',
  'after_score_commit',
  'before_finalize',
  'after_finalize',
];

type Armed = { frontier: PhysicalFrontier; armedAtIso: string; detail?: string };

let armed: Armed | null = null;
const hits: Array<Armed & { hitAtIso: string }> = [];

export function listPhysicalFrontiers(): readonly PhysicalFrontier[] {
  return FRONTIERS;
}

export function armPhysicalBreakpoint(frontier: PhysicalFrontier, detail?: string): void {
  if (!isProductRehearsalRuntime()) throw new Error('rehearsal_only');
  if (!FRONTIERS.includes(frontier)) throw new Error('frontier_unknown');
  armed = { frontier, armedAtIso: new Date().toISOString(), detail };
}

export function clearPhysicalBreakpoint(): void {
  armed = null;
}

export function getArmedPhysicalBreakpoint(): Armed | null {
  return armed;
}

/**
 * Call from restore / mutation frontiers. When armed for this frontier, records
 * a hit and throws so the host process can be force-stopped externally.
 */
export async function maybeForceCloseAt(frontier: PhysicalFrontier): Promise<void> {
  // Simulated frontier only. A real process death is `am force-stop`, not this throw.
  if (!isProductRehearsalRuntime()) return;
  if (!armed || armed.frontier !== frontier) return;
  hits.push({ ...armed, hitAtIso: new Date().toISOString() });
  const payload = JSON.stringify({
    frontier,
    armedAtIso: armed.armedAtIso,
    hitAtIso: hits[hits.length - 1]!.hitAtIso,
    detail: armed.detail ?? null,
  });
  throw Object.assign(new Error(`physical_force_close:${frontier}`), {
    physicalForceClose: true,
    frontier,
    payload,
  });
}

export type IndependentVerifyResult = {
  owner: string;
  backend: string | null;
  generation: string | null;
  epoch: number;
  restorePending: boolean;
  barrier: StorageBarrierDiagnosis;
  busy: string | null;
  writableBlocked: boolean;
  integrityOk: boolean;
  /** Wall-clock of this sample — lastVerify is historical once remembered. */
  capturedAtIso: string;
  /** True when the SQLite handle itself was unusable at sample time. */
  handleExpired: boolean;
};

/** Non-empty durable restore markers only — empty string means cleared. */
function liveRestoreIntent(value: string | null | undefined): string | null {
  return value != null && value !== '' ? value : null;
}

/** Read-only verification after cold reopen — never resumes, never resets. */
export async function verifyIndependentlyAfterReopen(
  db: Db,
  owner: string,
): Promise<IndependentVerifyResult> {
  const capturedAtIso = new Date().toISOString();
  if (db.usable === false) {
    const busy = getCombinedBusyLock();
    return {
      owner,
      backend: null,
      generation: null,
      epoch: 0,
      restorePending: false,
      barrier: classifyStorageFailure(new Error('sqlite_handle_expired')),
      busy: busy?.kind ?? null,
      writableBlocked: true,
      integrityOk: false,
      capturedAtIso,
      handleExpired: true,
    };
  }
  const barrier = await inspectDurableStorageBarrier(db, owner);
  const busy = getCombinedBusyLock();
  let writableBlocked = false;
  try {
    assertStorageWritable('physical_verify');
  } catch {
    writableBlocked = true;
  }
  let route: Awaited<ReturnType<typeof libraryRoute>>;
  try {
    route = await db.withTransaction((tx: Db) => libraryRoute(tx, owner));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const handleExpired = /sqlite_handle_expired/i.test(message);
    return {
      owner,
      backend: null,
      generation: null,
      epoch: 0,
      restorePending: barrier.recoverable,
      barrier: barrier.reason === 'none' ? classifyStorageFailure(error) : barrier,
      busy: busy?.kind ?? null,
      writableBlocked: writableBlocked || barrier.recoverable || handleExpired,
      integrityOk: false,
      capturedAtIso,
      handleExpired,
    };
  }
  const intent = liveRestoreIntent(
    await db.withTransaction((tx: Db) => control(tx, owner, 'restore_intent')),
  );
  return {
    owner,
    backend: route.backend,
    generation: route.generation,
    epoch: route.epoch,
    restorePending: Boolean(intent) || barrier.recoverable,
    barrier,
    busy: busy?.kind ?? null,
    // Live admission only — do not OR historical barrier into writableBlocked
    // when the durable marker is already cleared (empty restore_intent).
    writableBlocked: writableBlocked || barrier.recoverable,
    integrityOk: route.backend === 'sqlite_v1' && !intent && !barrier.recoverable,
    capturedAtIso,
    handleExpired: false,
  };
}

export type RehearsalConsoleSnapshot = {
  variant?: string;
  packageName?: string;
  gitSha?: string;
  versionCode?: number | null;
  nativeVersionCode?: number | null;
  nativeGitSha?: string | null;
  jsGitSha?: string | null;
  jsBundleSha256Packed?: string | null;
  jsBundleSha256Executed?: string | null;
  bundleOrigin?: string | null;
  bundleOriginDetail?: string | null;
  identityMismatch?: boolean | null;
  generation?: string | null;
  gameCount?: number | null;
  folderCount?: number | null;
  backend?: string | null;
  barrier?: string;
  barrierDetail?: string | null;
  barrierReasonFr?: string | null;
  barrierRecoverable?: boolean | null;
  recoveryState?: string | null;
  recoveryDetail?: string | null;
  restorePhase?: string | null;
  restoreCursor?: number | null;
  busy?: string | null;
  restorePending?: boolean | null;
  writableBlocked?: boolean | null;
  handleExpired?: boolean | null;
  verifyCapturedAtIso?: string | null;
  armed?: string | null;
  integrityOk?: boolean | null;
  freeDiskBytes?: number | null;
  lastMs?: number | null;
  message?: string;
};

/** Process-local locks sampled at report build — not the historical lastVerify. */
export type LiveLockSnapshot = {
  sampledAtIso: string;
  processBusy: string | null;
  libraryAdmissionBusy: boolean;
  note: string;
};

export type AnonymizedRehearsalReport = {
  kind: 'anychess.product-rehearsal.report.v1';
  generatedAtIso: string;
  productRehearsalRuntime: boolean;
  console: RehearsalConsoleSnapshot | null;
  frontiers: readonly PhysicalFrontier[];
  armed: Armed | null;
  hits: ReadonlyArray<Armed & { hitAtIso: string }>;
  /** Historical sample from the last explicit Verify / attach — may lag live locks. */
  lastVerify: IndependentVerifyResult | null;
  /** Fresh process-local locks at report build time (not durable SQLite markers). */
  liveLocks: LiveLockSnapshot;
  notes: string[];
};

let lastVerify: IndependentVerifyResult | null = null;
let lastConsole: RehearsalConsoleSnapshot | null = null;

export function rememberVerify(result: IndependentVerifyResult): void {
  lastVerify = result;
}

export function getLastVerify(): IndependentVerifyResult | null {
  return lastVerify;
}

export function rememberConsoleSnapshot(snapshot: RehearsalConsoleSnapshot | null): void {
  lastConsole = snapshot;
}

export function sampleLiveLocks(): LiveLockSnapshot {
  const busy = getCombinedBusyLock();
  return {
    sampledAtIso: new Date().toISOString(),
    processBusy: busy?.kind ?? null,
    libraryAdmissionBusy: libraryAdmissionBusy(),
    note: 'Process-local only. Durable restore_intent/barrier require a fresh Verify on a live db handle.',
  };
}

/** Synthetic anonymized report — no PGN, emails, tokens or absolute paths. */
export function buildAnonymizedRehearsalReport(
  consoleSnapshot?: RehearsalConsoleSnapshot | null,
): AnonymizedRehearsalReport {
  const console = consoleSnapshot === undefined ? lastConsole : consoleSnapshot;
  return {
    kind: 'anychess.product-rehearsal.report.v1',
    generatedAtIso: new Date().toISOString(),
    productRehearsalRuntime: isProductRehearsalRuntime(),
    console,
    frontiers: FRONTIERS,
    armed,
    hits: [...hits],
    lastVerify,
    liveLocks: sampleLiveLocks(),
    notes: [
      'No real user credentials or network hosts included.',
      'Synthetic rehearsal data only — cloud disabled.',
      'Activation on existing product installs remains refused.',
      'lastVerify is historical (last Verify/attach). liveLocks is process-local at export time.',
      'Empty restore_intent after a completed restore is not a live barrier.',
    ],
  };
}

/** Test helper. */
export function __resetPhysicalRehearsalForTests(): void {
  armed = null;
  hits.length = 0;
  lastVerify = null;
  lastConsole = null;
}
