/**
 * Lot 02C — boot the isolated product-rehearsal package onto real AnyChess screens.
 *
 * Never runs on Stable / Preview / Dev. Does not flip ANDROID_PRODUCT_REHEARSAL.
 * Does not build an APK, touch Storage Lab, or talk to Supabase.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { createSqliteGameLibraryRepository } from './createSqliteGameLibrary.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import {
  libraryRoute,
  migrateSynthetic,
  restorePublishedLibraryFixture,
} from './migrationCoordinator.ts';
import { sourceKey } from './migrationSource.ts';
import { isProductRehearsalRuntime, rehearsalKind } from './isolatedRuntime.ts';
import {
  createPublishedStorageBundle,
  type ProductStorageBundle,
} from '../../storage/productStorageServices.ts';
import {
  buildAnonymizedRehearsalReport,
  rememberVerify,
  verifyIndependentlyAfterReopen,
} from './physicalRehearsal.ts';
import { buildRehearsalLibraryJson } from './productRehearsalFixtures.ts';
import type { RecoveryPort, ScorePort } from './workspaceRecovery.ts';
import { control } from './recoveryBlobs.ts';

const REHEARSAL_OWNER = 'guest';
const FIXTURE_SIZE_KEY = 'anychess.rehearsal.fixtureSize.v1';

export type RehearsalRestoreRecoveryView = {
  state: 'none' | 'resumed' | 'aborted' | 'blocked';
  detail: string;
};

let lastRecovery: RehearsalRestoreRecoveryView = {
  state: 'none',
  detail: 'aucune récupération au dernier attachement',
};

export function getLastRehearsalRestoreRecovery(): RehearsalRestoreRecoveryView {
  return lastRecovery;
}

export type RehearsalRestoreDiagnostics = {
  recovery: RehearsalRestoreRecoveryView;
  pending: boolean | null;
  phase: string | null;
  cursor: number | null;
  source: number | null;
  target: number | null;
  detail: string;
};

function liveMarker(value: string | null | undefined): string | null {
  return value != null && value !== '' ? value : null;
}

async function noteSession(id: string, label: string, detail?: string | null) {
  try {
    const { noteRehearsalSessionSubstep } = await import('./productRehearsalBootProgress.ts');
    noteRehearsalSessionSubstep(id, label, detail);
  } catch {
    /* boot UI is optional outside the rehearsal package */
  }
}

let diagnosticInflight: Promise<RehearsalRestoreDiagnostics> | null = null;
let lastDiagnostic: RehearsalRestoreDiagnostics | null = null;
let diagnosticStartedAtMs: number | null = null;

export function getRehearsalRestoreDiagnosticSample(): {
  sample: RehearsalRestoreDiagnostics | null;
  inFlight: boolean;
  inFlightMs: number | null;
} {
  return {
    sample: lastDiagnostic,
    inFlight: diagnosticInflight != null,
    inFlightMs:
      diagnosticInflight && diagnosticStartedAtMs != null
        ? Date.now() - diagnosticStartedAtMs
        : null,
  };
}

/**
 * Read-only recovery sample. Never resumes, aborts, or invents a pending state.
 * Readable even when product libraryRoute is blocked by restore_intent.
 */
export async function readRehearsalRestoreDiagnostics(
  port?: RecoveryPort | null,
): Promise<RehearsalRestoreDiagnostics> {
  // Boot screen polls without a port. Share one in-flight read so a slow
  // workspaceRestoreStatus cannot enqueue another full archive recovery.
  if (!port && diagnosticInflight) return diagnosticInflight;
  const work = readRehearsalRestoreDiagnosticsNow(port);
  if (!port) {
    diagnosticStartedAtMs = Date.now();
    // finally() returns a new promise. Compare against that promise, otherwise
    // the in-flight slot is never cleared and later polls replay the first sample.
    const pending = work.finally(() => {
      if (diagnosticInflight === pending) {
        diagnosticInflight = null;
        diagnosticStartedAtMs = null;
      }
    });
    diagnosticInflight = pending;
    return pending;
  }
  return work;
}

async function readRehearsalRestoreDiagnosticsNow(
  port?: RecoveryPort | null,
): Promise<RehearsalRestoreDiagnostics> {
  const recovery = lastRecovery;
  let resolved = port ?? sessionPort;
  if (!resolved) {
    try {
      const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
      const { resolveMigrationKeyValueStorage } = await import('./migrationKv.ts');
      const { getOpeningsSqliteDb } = await import('../../openingsSqlite/openingsDbSingleton.ts');
      const db = await getOpeningsSqliteDb();
      const kv = resolveMigrationKeyValueStorage(rawAsyncKeyValueStorage);
      resolved = {
        owner: REHEARSAL_OWNER,
        kv,
        get db() {
          return db;
        },
        reopen: async () => db,
        score: scorePort(),
      };
    } catch {
      resolved = null;
    }
  }
  if (!resolved) {
    const unavailable = {
      recovery,
      pending: null,
      phase: null,
      cursor: null,
      source: null,
      target: null,
      detail: 'stockage indisponible pour lire l’état de restauration',
    };
    lastDiagnostic = unavailable;
    return unavailable;
  }
  try {
    const { workspaceRestoreStatus } = await import('./workspaceRecovery.ts');
    const status = await workspaceRestoreStatus(resolved);
    if (!status.pending) {
      const idle = {
        recovery,
        pending: false,
        phase: null,
        cursor: null,
        source: null,
        target: null,
        detail: recovery.detail,
      };
      lastDiagnostic = idle;
      return idle;
    }
    const pending = {
      recovery,
      pending: true,
      phase: status.phase,
      cursor: status.cursor,
      source: status.source,
      target: status.target,
      detail: `restauration en attente, phase ${status.phase}, curseur ${status.cursor}, génération ${status.source}→${status.target}`,
    };
    lastDiagnostic = pending;
    return pending;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    let pending: boolean | null = null;
    try {
      const intent = liveMarker(
        await resolved.db.withTransaction((tx) =>
          control(tx, resolved.owner, 'restore_intent'),
        ),
      );
      const lock = liveMarker(
        await resolved.db.withTransaction((tx) =>
          control(tx, resolved.owner, 'restore_lock'),
        ),
      );
      pending = Boolean(intent || lock);
    } catch {
      pending = null;
    }
    const incomplete = {
      recovery,
      pending,
      phase: null,
      cursor: null,
      source: null,
      target: null,
      detail: pending
        ? `restauration en attente, statut incomplet : ${message}`
        : `statut de restauration illisible : ${message}`,
    };
    lastDiagnostic = incomplete;
    return incomplete;
  }
}

export type ProductRehearsalSessionReport = {
  kind: 'anychess.product-rehearsal.session.v1';
  attached: boolean;
  owner: string;
  generation: string | null;
  migrated: boolean;
  gameCountHint: number | null;
  skippedReason: string | null;
  importDigest?: string | null;
  importCursor?: number | null;
  importTotal?: number | null;
};

let sessionBundle: ProductStorageBundle | null = null;
let sessionPort: RecoveryPort | null = null;

export function getProductRehearsalBundle(): ProductStorageBundle | null {
  return sessionBundle;
}

export function getProductRehearsalPort(): RecoveryPort | null {
  return sessionPort;
}

/** Test-only: register a RecoveryPort without full Android rehearsal bootstrap. */
export function __setProductRehearsalPortForTests(port: RecoveryPort | null): void {
  sessionPort = port;
}

async function preferredFixtureSize(kv: KeyValueStorage, fallback: number): Promise<number> {
  const raw = await kv.getItem(FIXTURE_SIZE_KEY);
  const n = raw == null ? fallback : Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 50_000 ? n : fallback;
}

export async function setPreferredRehearsalFixtureSize(
  size: number,
  kv?: KeyValueStorage,
): Promise<void> {
  if (!isProductRehearsalRuntime()) throw new Error('not_product_rehearsal_runtime');
  if (!Number.isInteger(size) || size < 0 || size > 50_000) throw new Error('fixture_size_invalid');
  const { defaultKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  await (kv ?? defaultKeyValueStorage).setItem(FIXTURE_SIZE_KEY, String(size));
}

function scorePort(): ScorePort {
  return {
    snapshot: async (owner) => {
      const { snapshotScoreForBackup } = await import('../../openingScore/store.ts');
      return snapshotScoreForBackup(owner);
    },
    stage: async (owner, id, events) => {
      const { stageScoreRestore } = await import('../../openingScore/store.ts');
      await stageScoreRestore(owner, id, events);
    },
    commit: async (owner, id, generation, expected) => {
      const { commitScoreRestore } = await import('../../openingScore/store.ts');
      await commitScoreRestore(owner, id, generation, expected);
    },
  };
}

async function personalBackupWithLibrary(libraryJson: string, scoreEvents: unknown[] = []) {
  const mem = new MemoryKeyValueStorage();
  await mem.setItem(StorageKeys.schemaVersion.key, '2');
  await mem.setItem(CLOUD_ACTIVE_USER_KEY, REHEARSAL_OWNER);
  await mem.setItem(sourceKey, libraryJson);
  const { createPersonalBackup } = await import('../../personalBackup/createBackup.ts');
  return createPersonalBackup({
    storage: mem,
    omitProfile: true,
    isolatedScoreEvents: scoreEvents as never,
  });
}

/**
 * Attach a published SQLite library to product screens when running inside the
 * isolated rehearsal package. No-op on every distributed variant.
 */
export async function ensureProductRehearsalSession(opts?: {
  kv?: KeyValueStorage;
  openDb?: () => Promise<OpeningsSqlDatabase>;
  reopen?: () => Promise<OpeningsSqlDatabase>;
  gameCount?: number;
}): Promise<ProductRehearsalSessionReport> {
  if (!isProductRehearsalRuntime()) {
    return {
      kind: 'anychess.product-rehearsal.session.v1',
      attached: false,
      owner: REHEARSAL_OWNER,
      generation: null,
      migrated: false,
      gameCountHint: null,
      skippedReason: 'not_product_rehearsal_runtime',
    };
  }

  // Migration identity/source must use raw AsyncStorage — defaultKeyValueStorage is the
  // corpus facade and would re-enter the Expo SQLite queue from inside withTransaction.
  const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  const { resolveMigrationKeyValueStorage } = await import('./migrationKv.ts');
  const { getOpeningsSqliteDb, resetOpeningsSqliteSingletonForTests } = await import(
    '../../openingsSqlite/openingsDbSingleton.ts'
  );
  const kv = resolveMigrationKeyValueStorage(opts?.kv ?? rawAsyncKeyValueStorage);
  const openDb = opts?.openDb ?? getOpeningsSqliteDb;
  await noteSession('session_open_db', 'Ouverture du handle SQLite produit');
  let db = await openDb();
  const reopen =
    opts?.reopen ??
    (async () => {
      await resetOpeningsSqliteSingletonForTests();
      db = await openDb();
      return db;
    });

  const kind = rehearsalKind(kv);
  if (kind !== 'android_product_rehearsal' && kind !== 'node') {
    return {
      kind: 'anychess.product-rehearsal.session.v1',
      attached: false,
      owner: REHEARSAL_OWNER,
      generation: null,
      migrated: false,
      gameCountHint: null,
      skippedReason: `rehearsal_kind_refused:${kind}`,
    };
  }

  const { ensureGameLibrarySchema } = await import('./ensureGameLibrarySchema.ts');
  await noteSession('session_schema', 'Contrôle du schéma bibliothèque');
  await ensureGameLibrarySchema(db);

  const fixture = await db.getFirst<{ value: string }>(
    "SELECT value FROM meta WHERE key='fixture.02c'",
  );
  if (fixture?.value !== 'isolated') {
    await db.run(
      "INSERT INTO meta (key, value) VALUES ('fixture.02c', 'isolated') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    );
  }
  await noteSession('session_owner', 'Lecture du propriétaire synthétique');
  const control = await readControl(db);
  if (!control) {
    await recordWorkspace(db, null, REHEARSAL_OWNER, null);
  } else if (control.owner !== REHEARSAL_OWNER || control.pending) {
    throw Object.assign(new Error('rehearsal_owner_mismatch'), { control });
  }
  if ((await kv.getItem(StorageKeys.schemaVersion.key)) == null) {
    await kv.setItem(StorageKeys.schemaVersion.key, '2');
  }
  if ((await kv.getItem(CLOUD_ACTIVE_USER_KEY)) == null) {
    await kv.setItem(CLOUD_ACTIVE_USER_KEY, REHEARSAL_OWNER);
  }

  const gameCount = opts?.gameCount ?? (await preferredFixtureSize(kv, 100));
  let migrated = false;
  // vc10 can leave restore_intent set after a failed apply. Recover before the
  // product route is opened. Resume when the pending plan still verifies;
  // otherwise abort only after the active generation re-verifies.
  await noteSession('session_read_intent', 'Lecture de restore_intent');
  const pendingIntent = await db.withTransaction(async (tx) => {
    const { control } = await import('./recoveryBlobs.ts');
    return control(tx, REHEARSAL_OWNER, 'restore_intent');
  });
  if (pendingIntent) {
    await noteSession('session_recover_restore', 'Récupération de restore_intent', 'début');
    const { recoverWorkspaceRestore } = await import('./workspaceRecovery.ts');
    try {
      const recovery = await recoverWorkspaceRestore({
        owner: REHEARSAL_OWNER,
        kv,
        get db() {
          return db;
        },
        reopen: async () => {
          await noteSession('session_sqlite_reopen', 'Réouverture du handle SQLite');
          db = await reopen();
          return db;
        },
        score: scorePort(),
        point: async (stage, cursor) => {
          await noteSession(
            'session_restore_progress',
            'Progression de la restauration',
            `${stage} cursor=${cursor}`,
          );
        },
      });
      if (recovery.outcome === 'resumed') {
        lastRecovery = {
          state: 'resumed',
          detail: `reprise validée, génération ${recovery.generation}`,
        };
      } else if (recovery.outcome === 'aborted') {
        lastRecovery = {
          state: 'aborted',
          detail: `abandon après vérification de la génération ${recovery.generation}`,
        };
      } else if (lastRecovery.state === 'none') {
        lastRecovery = { state: 'none', detail: 'intention déjà absente' };
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      lastRecovery = {
        state: 'blocked',
        detail: `récupération non terminée : ${reason}`,
      };
      throw error;
    }
  } else if (lastRecovery.state === 'none') {
    // Boot already resumed this process. The console attaches again after that
    // and must keep the observed resume instead of replacing it with none.
    lastRecovery = {
      state: 'none',
      detail: 'aucune restauration en attente',
    };
  }
  await noteSession('session_library_route', 'Lecture de la route bibliothèque');
  let route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  if (route.backend !== 'sqlite_v1') {
    await createSqliteGameLibraryRepository(db);
    if ((await kv.getItem(sourceKey)) == null) {
      await kv.setItem(sourceKey, buildRehearsalLibraryJson(gameCount));
    }
    const {
      beginRehearsalBootStep,
      endRehearsalBootStep,
      noteRehearsalBootDetail,
    } = await import('./productRehearsalBootProgress.ts');
    beginRehearsalBootStep('prepare_migration', 'Préparation de la migration synthétique');
    await migrateSynthetic({
      owner: REHEARSAL_OWNER,
      kv,
      db,
      reopen: async () => {
        beginRehearsalBootStep('sqlite_reopen', 'Fermeture / réouverture SQLite');
        db = await reopen();
        endRehearsalBootStep('sqlite_reopen');
        return db;
      },
      labKind: 'android_product_rehearsal',
      point: async (stage, cursor) => {
        if (stage === 'before_prepare' || stage === 'prepared') {
          noteRehearsalBootDetail(`${stage} cursor=${cursor}`);
        } else if (stage === 'inside_batch' || stage === 'before_commit' || stage === 'after_commit') {
          beginRehearsalBootStep('copy_progress', `Copie migration (${stage})`, `cursor=${cursor}`);
        } else if (stage === 'validating' || stage === 'before_publish' || stage === 'publishing') {
          beginRehearsalBootStep('publish', `Publication (${stage})`, `cursor=${cursor}`);
        } else if (stage === 'published') {
          endRehearsalBootStep('publish');
          endRehearsalBootStep('prepare_migration');
          endRehearsalBootStep('copy_progress');
        } else {
          noteRehearsalBootDetail(`${stage} cursor=${cursor}`);
        }
      },
    });
    migrated = true;
    route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  }

  // db must be a getter: restore/migration close+reopen updates the local handle.
  // A frozen port.db snapshot is what produced Pixel sqlite_handle_expired after restore.
  const port: RecoveryPort = {
    owner: REHEARSAL_OWNER,
    kv,
    get db() {
      return db;
    },
    reopen: async () => {
      if (db.usable !== false) {
        try {
          await db.close();
        } catch {
          /* already closed / native race */
        }
      }
      db = await reopen();
      return db;
    },
    score: scorePort(),
  };
  sessionPort = port;

  const { readOpenImportJournal } = await import('./importRecovery.ts');
  const pendingImport = await db.withTransaction((tx) => readOpenImportJournal(tx, REHEARSAL_OWNER));
  if (pendingImport) {
    sessionBundle = null;
    await noteSession('session_import_pending', 'Import interrompu, admission consommateur fermée');
    return {
      kind: 'anychess.product-rehearsal.session.v1',
      attached: false,
      owner: REHEARSAL_OWNER,
      generation: route.generation,
      migrated,
      gameCountHint: gameCount,
      skippedReason: 'import_pending',
      importDigest: pendingImport.digest,
      importCursor: pendingImport.cursor,
      importTotal: pendingImport.total,
    };
  }

  await noteSession('session_bundle', 'Injection du bundle produit');
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  sessionBundle = bundle;

  await noteSession('session_verify', 'Vérification après réouverture');
  const verify = await verifyIndependentlyAfterReopen(db, REHEARSAL_OWNER);
  rememberVerify(verify);
  buildAnonymizedRehearsalReport();

  return {
    kind: 'anychess.product-rehearsal.session.v1',
    attached: true,
    owner: REHEARSAL_OWNER,
    generation: route.generation,
    migrated,
    gameCountHint: gameCount,
    skippedReason: null,
  };
}

/**
 * Replace the published synthetic library with a new deterministic size via the
 * real library-restore path (safety = current, target = new fixture).
 */
export async function reloadRehearsalFixture(size: number): Promise<ProductRehearsalSessionReport> {
  if (!isProductRehearsalRuntime()) throw new Error('not_product_rehearsal_runtime');
  await setPreferredRehearsalFixtureSize(size);
  const attached = await ensureProductRehearsalSession({ gameCount: size });
  if (!attached.attached) return attached;

  const port = sessionPort;
  if (!port) throw new Error('rehearsal_port_missing');
  const route = await port.db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  if (route.backend !== 'sqlite_v1') {
    return ensureProductRehearsalSession({ gameCount: size });
  }

  const { workspaceBackup } = await import('./workspaceRecovery.ts');
  const safety = await workspaceBackup(port);
  const target = await personalBackupWithLibrary(buildRehearsalLibraryJson(size));
  clearProductRehearsalSession();
  await restorePublishedLibraryFixture(
    {
      owner: port.owner,
      kv: port.kv,
      db: port.db,
      reopen: port.reopen,
      labKind: 'android_product_rehearsal',
    },
    target.fileText,
    {
      fileText: safety.fileText,
      generation: safety.generation,
      epoch: safety.epoch,
      workspace: safety.workspace,
      operation: safety.operation,
    },
  );
  return ensureProductRehearsalSession({ gameCount: size });
}

/**
 * Reopen the rehearsal port after a simulated restore cut cleared the session.
 * Does not resume or abandon the pending restore. Verify can then read restore_intent.
 */
export async function reattachProductRehearsalPort(): Promise<RecoveryPort> {
  if (!isProductRehearsalRuntime()) throw new Error('not_product_rehearsal_runtime');
  if (sessionPort) return sessionPort;
  const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  const { resolveMigrationKeyValueStorage } = await import('./migrationKv.ts');
  const { getOpeningsSqliteDb, resetOpeningsSqliteSingletonForTests } = await import(
    '../../openingsSqlite/openingsDbSingleton.ts'
  );
  const kv = resolveMigrationKeyValueStorage(rawAsyncKeyValueStorage);
  let db = await getOpeningsSqliteDb();
  if (db.usable === false) {
    await resetOpeningsSqliteSingletonForTests();
    db = await getOpeningsSqliteDb();
  }
  const port: RecoveryPort = {
    owner: REHEARSAL_OWNER,
    kv,
    get db() {
      return db;
    },
    reopen: async () => {
      if (db.usable !== false) {
        try {
          await db.close();
        } catch {
          /* already closed / native race */
        }
      }
      await resetOpeningsSqliteSingletonForTests();
      db = await getOpeningsSqliteDb();
      return db;
    },
    score: scorePort(),
  };
  sessionPort = port;
  return port;
}

/** Drop the injected store — used by tests and session teardown. */
export function clearProductRehearsalSession(): void {
  try {
    sessionBundle?.invalidate();
  } catch {
    /* ignore */
  }
  sessionBundle = null;
  sessionPort = null;
}
