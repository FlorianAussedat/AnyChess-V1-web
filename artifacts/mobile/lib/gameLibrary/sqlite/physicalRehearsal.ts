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
};

/** Read-only verification after cold reopen — never resumes, never resets. */
export async function verifyIndependentlyAfterReopen(
  db: Db,
  owner: string,
): Promise<IndependentVerifyResult> {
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
    return {
      owner,
      backend: null,
      generation: null,
      epoch: 0,
      restorePending: barrier.recoverable,
      barrier: barrier.reason === 'none' ? classifyStorageFailure(error) : barrier,
      busy: busy?.kind ?? null,
      writableBlocked,
      integrityOk: false,
    };
  }
  const intent = await db.withTransaction((tx: Db) => control(tx, owner, 'restore_intent'));
  return {
    owner,
    backend: route.backend,
    generation: route.generation,
    epoch: route.epoch,
    restorePending: Boolean(intent) || barrier.recoverable,
    barrier,
    busy: busy?.kind ?? null,
    writableBlocked: writableBlocked || barrier.recoverable,
    integrityOk: route.backend === 'sqlite_v1' && !intent,
  };
}

export type RehearsalConsoleSnapshot = {
  variant?: string;
  packageName?: string;
  gitSha?: string;
  versionCode?: number | null;
  generation?: string | null;
  gameCount?: number | null;
  folderCount?: number | null;
  backend?: string | null;
  barrier?: string;
  busy?: string | null;
  armed?: string | null;
  integrityOk?: boolean | null;
  freeDiskBytes?: number | null;
  lastMs?: number | null;
  message?: string;
};

export type AnonymizedRehearsalReport = {
  kind: 'anychess.product-rehearsal.report.v1';
  generatedAtIso: string;
  productRehearsalRuntime: boolean;
  console: RehearsalConsoleSnapshot | null;
  frontiers: readonly PhysicalFrontier[];
  armed: Armed | null;
  hits: ReadonlyArray<Armed & { hitAtIso: string }>;
  lastVerify: IndependentVerifyResult | null;
  notes: string[];
};

let lastVerify: IndependentVerifyResult | null = null;
let lastConsole: RehearsalConsoleSnapshot | null = null;

export function rememberVerify(result: IndependentVerifyResult): void {
  lastVerify = result;
}

export function rememberConsoleSnapshot(snapshot: RehearsalConsoleSnapshot | null): void {
  lastConsole = snapshot;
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
    notes: [
      'No real user credentials or network hosts included.',
      'Synthetic rehearsal data only — cloud disabled.',
      'Activation on existing product installs remains refused.',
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
