/**
 * Isolated product-rehearsal first-boot protocol (vc3).
 *
 * vc2 Pixel residue: product preference keys written before the schema marker
 * were classified as foreign → marker_missing. Recovery accepts only an exact
 * allow-list of preference keys after format validation, never a blind stamp.
 *
 * Boot boundary: detect → inspect → classify → stamp/owner → migrate/publish →
 * preference persistence → product screens.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  CURRENT_STORAGE_SCHEMA_VERSION,
  readStorageSchemaVersion,
  writeStorageSchemaVersion,
} from '../../storage/schemaVersion.ts';
import { StartupBlocked } from '../../storage/runStorageMigrations.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  CLOUD_SESSION_KEY,
} from '../../cloud/syncableKeys.ts';
import { OPENINGS_DB_NAME } from '../../openingsSqlite/schema.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
import {
  PERSONAL_CLOUD_HOLD_KEY,
  PERSONAL_RESTORE_JOURNAL_KEY,
  PERSONAL_RESTORE_STAGING_KEY,
  KEEP_LOCAL_REPLACE_INTENT_KEY,
} from '../../personalBackup/restoreJournal.ts';
import { COMMUNITY_DOWNLOAD_JOURNAL_KEY } from '../../communityRepertoires/downloadJournal.ts';
import {
  ANDROID_REHEARSAL_APPLICATION_ID,
  isProductRehearsalRuntime,
} from './isolatedRuntime.ts';
import { resolveOpeningsDbName } from './productRehearsalRuntime.ts';
import {
  ensureProductRehearsalSession,
  clearProductRehearsalSession,
} from './productRehearsalSession.ts';
import { libraryRoute } from './migrationCoordinator.ts';
import { GAME_LIBRARY_TABLES } from './schema.ts';
import {
  assessPreferenceKeys,
  isRehearsalProductPreferenceKey,
  type PreferenceKeyAssessment,
} from './rehearsalPreferenceKeys.ts';

const REHEARSAL_OWNER = 'guest';
const FIXTURE_SIZE_KEY = 'anychess.rehearsal.fixtureSize.v1';
/** Keys the isolated recipe itself may leave without a marker (vc1 crash). */
const REHEARSAL_KNOWN_KEYS = new Set([
  StorageKeys.schemaVersion.key,
  CLOUD_ACTIVE_USER_KEY,
  FIXTURE_SIZE_KEY,
  StorageKeys.gameLibrary.key,
]);

/** Hard blockers — never treat as recoverable preference residue. */
const REHEARSAL_BLOCKER_KEYS = new Set([
  CLOUD_SESSION_KEY,
  PERSONAL_RESTORE_JOURNAL_KEY,
  PERSONAL_RESTORE_STAGING_KEY,
  PERSONAL_CLOUD_HOLD_KEY,
  KEEP_LOCAL_REPLACE_INTENT_KEY,
  COMMUNITY_DOWNLOAD_JOURNAL_KEY,
  StorageKeys.userProfile.key,
  StorageKeys.gameSession.key,
]);

export type RehearsalBootStage =
  | 'detect'
  | 'inspect'
  | 'classify'
  | 'stamp'
  | 'session'
  | 'verify'
  | 'ready'
  | 'blocked';

export type RehearsalBootClassification =
  | 'virgin'
  | 'stamped'
  | 'blocked_vc1_synthetic'
  | 'blocked_vc2_preferences'
  | 'unknown';

export type RejectedKeyInfo = {
  key: string;
  reason: string;
};

export type SqliteTableProbe = {
  table: string;
  rowCount: number | null;
  error: string | null;
};

export type RehearsalBootReport = {
  kind: 'anychess.product-rehearsal.boot.v1';
  stage: RehearsalBootStage;
  classification: RehearsalBootClassification;
  packageName: string | null;
  variant: string | null;
  productRehearsal: boolean;
  markerPresent: boolean;
  markerValue: string | null;
  kvKeyNames: string[];
  sqliteFileNames: string[];
  sqliteInventoryStatus: 'ok' | 'empty' | 'unreadable' | 'skipped';
  sqliteTables: SqliteTableProbe[];
  syntheticSeal: string | null;
  owner: string | null;
  published: boolean;
  recoveredFromVc1: boolean;
  recoveredFromVc2Preferences: boolean;
  preferenceAssessments: PreferenceKeyAssessment[];
  rejectedKeys: RejectedKeyInfo[];
  blockedBeforeStage: RehearsalBootStage | null;
  error: string | null;
  technicalCause: string | null;
  technicalFunction: string | null;
  technicalStep: string | null;
};

let lastBootReport: RehearsalBootReport | null = null;

export function getLastRehearsalBootReport(): RehearsalBootReport | null {
  return lastBootReport;
}

function formatTechnicalCause(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name && error.name !== 'Error' ? `${error.name}: ` : '';
    return `${name}${error.message}`.slice(0, 500);
  }
  return String(error).slice(0, 500);
}

function formatTechnicalFunction(error: unknown): string | null {
  if (!(error instanceof Error) || !error.stack) return null;
  const line = error.stack
    .split('\n')
    .map((row) => row.trim())
    .find((row) => row.startsWith('at ') && !row.includes('node:internal'));
  return line ? line.slice(0, 240) : null;
}

/** Persist a boot failure so blocked diagnostics never show reason/cause as null/unknown-only. */
export function recordRehearsalBootFailure(
  error: unknown,
  opts?: { stage?: RehearsalBootStage; function?: string | null; step?: string | null },
): void {
  const cause = formatTechnicalCause(error);
  const technicalFunction = opts?.function ?? formatTechnicalFunction(error);
  const technicalStep = opts?.step ?? opts?.stage ?? lastBootReport?.stage ?? null;
  const stage = opts?.stage ?? lastBootReport?.stage ?? 'blocked';
  reportPatch({
    stage: 'blocked',
    blockedBeforeStage: stage === 'blocked' ? lastBootReport?.blockedBeforeStage ?? stage : stage,
    error: cause,
    technicalCause: cause,
    technicalFunction,
    technicalStep,
  });
  void import('./productRehearsalBootProgress.ts').then((mod) => {
    mod.noteRehearsalBootDetail(`failure ${technicalStep ?? 'boot'}: ${cause}`);
    if (technicalFunction) mod.noteRehearsalBootDetail(`at ${technicalFunction}`);
  });
}

function reportPatch(patch: Partial<RehearsalBootReport>): void {
  lastBootReport = {
    ...(lastBootReport ?? {
      kind: 'anychess.product-rehearsal.boot.v1',
      stage: 'blocked',
      classification: 'unknown',
      packageName: null,
      variant: null,
      productRehearsal: true,
      markerPresent: false,
      markerValue: null,
      kvKeyNames: [],
      sqliteFileNames: [],
      sqliteInventoryStatus: 'skipped',
      sqliteTables: [],
      syntheticSeal: null,
      owner: null,
      published: false,
      recoveredFromVc1: false,
      recoveredFromVc2Preferences: false,
      preferenceAssessments: [],
      rejectedKeys: [],
      blockedBeforeStage: null,
      error: null,
      technicalCause: null,
      technicalFunction: null,
      technicalStep: null,
    }),
    ...patch,
  };
}

function isRehearsalRecipeKey(key: string): boolean {
  if (REHEARSAL_KNOWN_KEYS.has(key)) return true;
  if (key.startsWith('anychess.rehearsal.')) return true;
  return false;
}

function readBakedIdentity(): {
  packageName: string | null;
  variant: string | null;
  productRehearsal: boolean;
} {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: {
        expoConfig?: {
          android?: { package?: string };
          extra?: { productRehearsal?: boolean; anychessVariant?: string };
        };
      };
      expoConfig?: {
        android?: { package?: string };
        extra?: { productRehearsal?: boolean; anychessVariant?: string };
      };
    };
    const Constants = mod?.default ?? mod;
    const cfg = Constants?.expoConfig;
    return {
      packageName: cfg?.android?.package ?? null,
      variant: typeof cfg?.extra?.anychessVariant === 'string' ? cfg.extra.anychessVariant : null,
      productRehearsal: cfg?.extra?.productRehearsal === true,
    };
  } catch {
    return { packageName: null, variant: null, productRehearsal: false };
  }
}

async function listSqliteNames(): Promise<{
  names: string[];
  status: 'ok' | 'empty' | 'unreadable' | 'skipped';
}> {
  if (typeof navigator === 'undefined' || navigator.product !== 'ReactNative') {
    return { names: [], status: 'skipped' };
  }
  try {
    const { defaultDatabaseDirectory } = await import('expo-sqlite');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require('expo-file-system/legacy') as {
      getInfoAsync?: (uri: string, opts?: object) => Promise<{ exists?: boolean }>;
      readDirectoryAsync?: (uri: string) => Promise<string[]>;
    };
    if (!defaultDatabaseDirectory || !FileSystem?.getInfoAsync || !FileSystem.readDirectoryAsync) {
      return { names: [], status: 'unreadable' };
    }
    const uri = defaultDatabaseDirectory.startsWith('file:')
      ? defaultDatabaseDirectory
      : `file://${defaultDatabaseDirectory}`;
    const info = await FileSystem.getInfoAsync(uri, {});
    if (!info?.exists) return { names: [], status: 'empty' };
    const names = await FileSystem.readDirectoryAsync(uri);
    return { names, status: names.length ? 'ok' : 'empty' };
  } catch {
    return { names: [], status: 'unreadable' };
  }
}

function inventoryAllowsFresh(names: readonly string[], openingsDb: string): boolean {
  const allowed = new Set([
    openingsDb,
    `${openingsDb}-wal`,
    `${openingsDb}-shm`,
    `${openingsDb}-journal`,
    OPENINGS_DB_NAME,
    `${OPENINGS_DB_NAME}-wal`,
    `${OPENINGS_DB_NAME}-shm`,
    `${OPENINGS_DB_NAME}-journal`,
  ]);
  for (const name of names) {
    if (allowed.has(name)) continue;
    if (name.startsWith('rehearsal-score-') && name.endsWith('.db')) continue;
    if (name.startsWith('rehearsal-score-') && /-(wal|shm|journal)$/.test(name)) continue;
    if (name.startsWith('anychess-opening-score-')) continue;
    if (name.startsWith('anychess')) return false;
  }
  return true;
}

async function probeSqliteTables(
  db: import('../../openingsSqlite/OpeningsSqliteDatabase.ts').OpeningsSqlDatabase,
): Promise<{ tables: SqliteTableProbe[]; syntheticSeal: string | null; gameRows: number | null }> {
  const tables: SqliteTableProbe[] = [];
  let syntheticSeal: string | null = null;
  let gameRows: number | null = null;
  try {
    const fixture = await db.getFirst<{ value: string }>(
      "SELECT value FROM meta WHERE key='fixture.02c'",
    );
    syntheticSeal = fixture?.value ?? null;
  } catch (error) {
    tables.push({
      table: 'meta',
      rowCount: null,
      error: error instanceof Error ? error.message : 'meta_unreadable',
    });
  }
  for (const table of GAME_LIBRARY_TABLES) {
    try {
      const row = await db.getFirst<{ c: number }>(`SELECT COUNT(*) AS c FROM ${table}`);
      const count = typeof row?.c === 'number' ? row.c : Number(row?.c ?? 0);
      tables.push({ table, rowCount: Number.isFinite(count) ? count : null, error: null });
      if (table === 'games') gameRows = Number.isFinite(count) ? count : null;
    } catch (error) {
      tables.push({
        table,
        rowCount: null,
        error: error instanceof Error ? error.message : 'unreadable',
      });
    }
  }
  return { tables, syntheticSeal, gameRows };
}

async function classify(
  storage: KeyValueStorage,
  open: () => Promise<import('../../openingsSqlite/OpeningsSqliteDatabase.ts').OpeningsSqlDatabase>,
): Promise<{
  classification: RehearsalBootClassification;
  keys: string[];
  markerValue: string | null;
  owner: string | null;
  published: boolean;
  sqliteFileNames: string[];
  sqliteInventoryStatus: RehearsalBootReport['sqliteInventoryStatus'];
  sqliteTables: SqliteTableProbe[];
  syntheticSeal: string | null;
  preferenceAssessments: PreferenceKeyAssessment[];
  rejectedKeys: RejectedKeyInfo[];
  technicalCause: string | null;
}> {
  if (!storage.getAllKeys) throw new StartupBlocked('unavailable');
  const keys = [...(await storage.getAllKeys())];
  const markerRaw = await storage.getItem(StorageKeys.schemaVersion.key);
  const from = await readStorageSchemaVersion(storage);
  const markerValue = markerRaw;
  const openingsDb = resolveOpeningsDbName(OPENINGS_DB_NAME);
  const inventory = await listSqliteNames();
  const sqliteFileNames = inventory.names;
  const db = await open();
  const probe = await probeSqliteTables(db);
  const control = await readControl(db).catch(() => null);
  let published = false;
  let owner: string | null = control?.owner ?? null;
  try {
    const route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
    published = route.backend === 'sqlite_v1';
    if (!owner) owner = REHEARSAL_OWNER;
  } catch {
    published = false;
  }

  const preferenceAssessments = await assessPreferenceKeys(storage, keys);
  const rejectedKeys: RejectedKeyInfo[] = [];

  const emptyBase = {
    keys,
    markerValue,
    owner,
    published,
    sqliteFileNames,
    sqliteInventoryStatus: inventory.status,
    sqliteTables: probe.tables,
    syntheticSeal: probe.syntheticSeal,
    preferenceAssessments,
    rejectedKeys,
    technicalCause: null as string | null,
  };

  if (from === CURRENT_STORAGE_SCHEMA_VERSION) {
    return { classification: 'stamped', ...emptyBase };
  }

  for (const key of keys) {
    if (key === StorageKeys.schemaVersion.key) continue;
    if (REHEARSAL_BLOCKER_KEYS.has(key)) {
      rejectedKeys.push({ key, reason: 'blocker_key' });
    } else if (isRehearsalRecipeKey(key)) {
      continue;
    } else if (isRehearsalProductPreferenceKey(key)) {
      const assessment = preferenceAssessments.find((row) => row.key === key);
      if (!assessment?.accepted) {
        rejectedKeys.push({
          key,
          reason: assessment?.reason ?? 'preference_format_rejected',
        });
      }
    } else {
      rejectedKeys.push({ key, reason: 'unknown_key' });
    }
  }

  const unexpectedGames =
    probe.gameRows != null && probe.gameRows > 0 && probe.syntheticSeal !== 'isolated' && !published;
  if (unexpectedGames) {
    rejectedKeys.push({
      key: 'sqlite:games',
      reason: 'unexpected_game_rows_without_seal',
    });
  }
  if (control?.pending) {
    rejectedKeys.push({ key: 'sqlite:workspace.control', reason: 'pending_owner_switch' });
  }
  if (control && control.owner !== REHEARSAL_OWNER) {
    rejectedKeys.push({
      key: 'sqlite:workspace.control',
      reason: `owner_mismatch:${control.owner}`,
    });
  }
  if (!inventoryAllowsFresh(sqliteFileNames, openingsDb)) {
    rejectedKeys.push({ key: 'sqlite:inventory', reason: 'foreign_sqlite_file' });
  }

  if (rejectedKeys.length > 0) {
    return {
      classification: 'unknown',
      ...emptyBase,
      rejectedKeys,
      technicalCause: rejectedKeys.map((row) => `${row.key}:${row.reason}`).join(';'),
    };
  }

  const hasPreferenceResidue = preferenceAssessments.some((row) => row.accepted);
  const syntheticEvidence =
    probe.syntheticSeal === 'isolated' ||
    published ||
    keys.some((k) => k.startsWith('anychess.rehearsal.') || isRehearsalRecipeKey(k)) ||
    sqliteFileNames.some((n) => n.startsWith('rehearsal-'));

  if (from === null && inventoryAllowsFresh(sqliteFileNames, openingsDb)) {
    if (hasPreferenceResidue) {
      return {
        classification: 'blocked_vc2_preferences',
        ...emptyBase,
        owner: owner ?? REHEARSAL_OWNER,
      };
    }
    if (
      syntheticEvidence ||
      keys.length > 0 ||
      control?.owner === REHEARSAL_OWNER ||
      probe.syntheticSeal === 'isolated'
    ) {
      return {
        classification: 'blocked_vc1_synthetic',
        ...emptyBase,
        owner: owner ?? REHEARSAL_OWNER,
      };
    }
    if (!control && !published) {
      return { classification: 'virgin', ...emptyBase };
    }
  }

  return {
    classification: 'unknown',
    ...emptyBase,
    technicalCause: 'unclassified_storage_state',
  };
}

/**
 * First-boot / relaunch entry for the rehearsal package only.
 * Idempotent. Does not reset or purge. Unknown storage stays blocked.
 */
export async function bootstrapProductRehearsalWorkspace(opts?: {
  kv?: KeyValueStorage;
  openDb?: () => Promise<import('../../openingsSqlite/OpeningsSqliteDatabase.ts').OpeningsSqlDatabase>;
  reopen?: () => Promise<import('../../openingsSqlite/OpeningsSqliteDatabase.ts').OpeningsSqlDatabase>;
}): Promise<RehearsalBootReport> {
  const identity = readBakedIdentity();
  const base = (): RehearsalBootReport => ({
    kind: 'anychess.product-rehearsal.boot.v1',
    stage: 'detect',
    classification: 'unknown',
    packageName: identity.packageName,
    variant:
      identity.variant ??
      (String(process.env.EXPO_PUBLIC_APP_CLIENT ?? '').trim() || null),
    productRehearsal: isProductRehearsalRuntime(),
    markerPresent: false,
    markerValue: null,
    kvKeyNames: [],
    sqliteFileNames: [],
    sqliteInventoryStatus: 'skipped',
    sqliteTables: [],
    syntheticSeal: null,
    owner: null,
    published: false,
    recoveredFromVc1: false,
    recoveredFromVc2Preferences: false,
    preferenceAssessments: [],
    rejectedKeys: [],
    blockedBeforeStage: null,
    error: null,
    technicalCause: null,
    technicalFunction: null,
    technicalStep: null,
  });

  let report = base();
  lastBootReport = report;

  const {
    resetRehearsalBootProgress,
    beginRehearsalBootStep,
    endRehearsalBootStep,
  } = await import('./productRehearsalBootProgress.ts');
  resetRehearsalBootProgress({ enableWatchdog: true });
  beginRehearsalBootStep('detect', 'Détection de la variante rehearsal');

  if (!isProductRehearsalRuntime()) {
    endRehearsalBootStep('detect', 'error', 'not_product_rehearsal_runtime');
    report = {
      ...report,
      stage: 'blocked',
      blockedBeforeStage: 'detect',
      error: 'not_product_rehearsal_runtime',
      technicalCause: 'runtime_not_rehearsal',
    };
    lastBootReport = report;
    throw new StartupBlocked('interrupted');
  }
  endRehearsalBootStep('detect');

  const { rawAsyncKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  const { resolveMigrationKeyValueStorage } = await import('./migrationKv.ts');
  const { getOpeningsSqliteDb } = await import('../../openingsSqlite/openingsDbSingleton.ts');
  // Prefer raw AsyncStorage for boot classification / stamp — never the corpus facade.
  const storage = resolveMigrationKeyValueStorage(opts?.kv ?? rawAsyncKeyValueStorage);
  const open = opts?.openDb ?? getOpeningsSqliteDb;

  beginRehearsalBootStep('inspect', 'Inspection du stockage');
  report = { ...report, stage: 'inspect' };
  lastBootReport = report;

  beginRehearsalBootStep('classify', 'Classification de l’installation');
  report = { ...report, stage: 'classify' };
  lastBootReport = report;

  const classified = await classify(storage, open);
  endRehearsalBootStep('inspect');
  endRehearsalBootStep('classify', 'done', classified.classification);
  report = {
    ...report,
    classification: classified.classification,
    markerPresent: classified.markerValue != null,
    markerValue: classified.markerValue,
    kvKeyNames: classified.keys.slice().sort(),
    sqliteFileNames: classified.sqliteFileNames.slice().sort(),
    sqliteInventoryStatus: classified.sqliteInventoryStatus,
    sqliteTables: classified.sqliteTables,
    syntheticSeal: classified.syntheticSeal,
    owner: classified.owner,
    published: classified.published,
    preferenceAssessments: classified.preferenceAssessments,
    rejectedKeys: classified.rejectedKeys,
    technicalCause: classified.technicalCause,
  };
  lastBootReport = report;

  if (classified.classification === 'unknown') {
    beginRehearsalBootStep('blocked', 'Stockage protégé', classified.technicalCause);
    report = {
      ...report,
      stage: 'blocked',
      blockedBeforeStage: 'classify',
      error: 'marker_missing_unknown_storage',
      technicalCause: classified.technicalCause ?? 'unknown_storage',
    };
    lastBootReport = report;
    throw new StartupBlocked('marker_missing');
  }

  if (
    classified.classification === 'virgin' ||
    classified.classification === 'blocked_vc1_synthetic' ||
    classified.classification === 'blocked_vc2_preferences'
  ) {
    beginRehearsalBootStep('stamp_marker', 'Initialisation du marqueur de version');
    report = { ...report, stage: 'stamp' };
    lastBootReport = report;
    const from = await readStorageSchemaVersion(storage);
    if (from !== null && from !== CURRENT_STORAGE_SCHEMA_VERSION) {
      throw new StartupBlocked(from === 0 ? 'version_0' : from === 1 ? 'version_1' : 'future');
    }
    if (from === null) {
      // Re-check: never stamp if foreign / invalid keys appeared.
      const keysNow = storage.getAllKeys ? await storage.getAllKeys() : [];
      const reassess = await assessPreferenceKeys(storage, keysNow);
      const foreign: RejectedKeyInfo[] = [];
      for (const key of keysNow) {
        if (key === StorageKeys.schemaVersion.key) continue;
        if (REHEARSAL_BLOCKER_KEYS.has(key)) {
          foreign.push({ key, reason: 'blocker_key' });
        } else if (isRehearsalRecipeKey(key)) {
          continue;
        } else if (isRehearsalProductPreferenceKey(key)) {
          const row = reassess.find((item) => item.key === key);
          if (!row?.accepted) {
            foreign.push({ key, reason: row?.reason ?? 'preference_format_rejected' });
          }
        } else {
          foreign.push({ key, reason: 'unknown_key' });
        }
      }
      if (foreign.length) {
        report = {
          ...report,
          stage: 'blocked',
          blockedBeforeStage: 'stamp',
          classification: 'unknown',
          kvKeyNames: [...keysNow].sort(),
          rejectedKeys: foreign,
          preferenceAssessments: reassess,
          error: 'foreign_keys_before_stamp',
          technicalCause: foreign.map((row) => `${row.key}:${row.reason}`).join(';'),
        };
        lastBootReport = report;
        throw new StartupBlocked('marker_missing');
      }
      await writeStorageSchemaVersion(storage, CURRENT_STORAGE_SCHEMA_VERSION);
      if ((await readStorageSchemaVersion(storage)) !== CURRENT_STORAGE_SCHEMA_VERSION) {
        throw new StartupBlocked('marker_unreadable');
      }
    }
    endRehearsalBootStep('stamp_marker');
    beginRehearsalBootStep('stamp_owner', 'Initialisation du propriétaire synthétique');
    if ((await storage.getItem(CLOUD_ACTIVE_USER_KEY)) == null) {
      await storage.setItem(CLOUD_ACTIVE_USER_KEY, REHEARSAL_OWNER);
    }
    const db = await open();
    const control = await readControl(db);
    if (!control) {
      await db.withTransaction(async (tx) => {
        await recordWorkspace(tx, null, REHEARSAL_OWNER, null);
      });
    } else if (control.owner !== REHEARSAL_OWNER || control.pending) {
      endRehearsalBootStep('stamp_owner', 'error', 'owner');
      throw new StartupBlocked('owner');
    }
    endRehearsalBootStep('stamp_owner');
    report = {
      ...report,
      recoveredFromVc1: classified.classification === 'blocked_vc1_synthetic',
      recoveredFromVc2Preferences: classified.classification === 'blocked_vc2_preferences',
      markerPresent: true,
      markerValue: String(CURRENT_STORAGE_SCHEMA_VERSION),
      owner: REHEARSAL_OWNER,
    };
    lastBootReport = report;
  }

  beginRehearsalBootStep('read_source', 'Lecture de la source / session rehearsal');
  report = { ...report, stage: 'session', technicalStep: 'ensureProductRehearsalSession' };
  lastBootReport = report;
  clearProductRehearsalSession();
  let session;
  try {
    session = await ensureProductRehearsalSession({
      kv: storage,
      openDb: open,
      reopen: opts?.reopen,
    });
  } catch (error) {
    const cause = formatTechnicalCause(error);
    endRehearsalBootStep('read_source', 'error', cause);
    report = {
      ...report,
      stage: 'blocked',
      blockedBeforeStage: 'session',
      error: cause,
      technicalCause: cause,
      technicalFunction:
        formatTechnicalFunction(error) ??
        'ensureProductRehearsalSession→createPublishedStorageBundle→openPublishedStore',
      technicalStep: 'openPublishedStore',
    };
    lastBootReport = report;
    throw new StartupBlocked('interrupted', undefined, {
      cause,
      function: report.technicalFunction,
      step: 'openPublishedStore',
    });
  }
  if (!session.attached) {
    endRehearsalBootStep('read_source', 'error', session.skippedReason);
    report = {
      ...report,
      stage: 'blocked',
      blockedBeforeStage: 'session',
      error: session.skippedReason ?? 'session_not_attached',
      technicalCause: session.skippedReason ?? 'session_not_attached',
      technicalFunction: 'ensureProductRehearsalSession',
      technicalStep: 'attach_session',
    };
    lastBootReport = report;
    throw new StartupBlocked('interrupted', undefined, {
      cause: session.skippedReason ?? 'session_not_attached',
      function: 'ensureProductRehearsalSession',
      step: 'attach_session',
    });
  }
  endRehearsalBootStep('read_source', 'done', session.migrated ? 'migrated' : 'already_published');

  beginRehearsalBootStep('validate', 'Validation de la publication SQLite');
  report = { ...report, stage: 'verify', technicalStep: 'libraryRoute' };
  lastBootReport = report;
  const db = await open();
  const route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  if (route.backend !== 'sqlite_v1') {
    endRehearsalBootStep('validate', 'error', 'not_published');
    report = {
      ...report,
      stage: 'blocked',
      blockedBeforeStage: 'verify',
      error: 'not_published',
      published: false,
      technicalCause: 'library_not_sqlite_v1',
      technicalFunction: 'libraryRoute',
      technicalStep: 'verify_published',
    };
    lastBootReport = report;
    throw new StartupBlocked('interrupted', undefined, {
      cause: 'library_not_sqlite_v1',
      function: 'libraryRoute',
      step: 'verify_published',
    });
  }
  endRehearsalBootStep('validate');
  beginRehearsalBootStep('inject_store', 'Injection du store actif');
  endRehearsalBootStep('inject_store');
  beginRehearsalBootStep('ready', 'Démarrage prêt');
  endRehearsalBootStep('ready');

  report = {
    ...report,
    stage: 'ready',
    published: true,
    owner: REHEARSAL_OWNER,
    markerPresent: true,
    error: null,
    technicalCause: null,
    technicalFunction: null,
    technicalStep: null,
    blockedBeforeStage: null,
  };
  lastBootReport = report;
  return report;
}

/** Read-only anonymized diagnostic for the protected-storage screen. */
export async function buildRehearsalBlockedDiagnostic(opts?: {
  reason?: string;
  kv?: KeyValueStorage;
}): Promise<string> {
  const identity = readBakedIdentity();
  let kvKeyNames: string[] = [];
  let markerValue: string | null = null;
  let preferenceAssessments: PreferenceKeyAssessment[] = [];
  try {
    const { defaultKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
    const storage = opts?.kv ?? defaultKeyValueStorage;
    if (storage.getAllKeys) kvKeyNames = [...(await storage.getAllKeys())].sort();
    markerValue = await storage.getItem(StorageKeys.schemaVersion.key);
    preferenceAssessments = await assessPreferenceKeys(storage, kvKeyNames);
  } catch {
    /* keep empty */
  }
  let sqliteFileNames: string[] = [];
  let sqliteInventoryStatus: RehearsalBootReport['sqliteInventoryStatus'] = 'skipped';
  try {
    const inventory = await listSqliteNames();
    sqliteFileNames = inventory.names.sort();
    sqliteInventoryStatus = inventory.status;
  } catch {
    sqliteInventoryStatus = 'unreadable';
  }
  const last = lastBootReport;
  const payload = {
    kind: 'anychess.product-rehearsal.blocked-diagnostic.v1',
    generatedAtIso: new Date().toISOString(),
    reason: opts?.reason ?? last?.error ?? null,
    version: '0.0.9',
    gitSha: (() => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require('expo-constants') as {
          default?: { expoConfig?: { extra?: { gitSha?: string } } };
          expoConfig?: { extra?: { gitSha?: string } };
        };
        const Constants = mod?.default ?? mod;
        return Constants?.expoConfig?.extra?.gitSha ?? null;
      } catch {
        return null;
      }
    })(),
    packageName: identity.packageName ?? ANDROID_REHEARSAL_APPLICATION_ID,
    variant: identity.variant,
    productRehearsalDetected: isProductRehearsalRuntime(),
    bootStage: last?.stage ?? null,
    blockedBeforeStage: last?.blockedBeforeStage ?? null,
    classification: last?.classification ?? null,
    markerPresent: markerValue != null,
    markerValue,
    kvKeyNames,
    sqliteFileNames,
    sqliteInventoryStatus: last?.sqliteInventoryStatus ?? sqliteInventoryStatus,
    sqliteTables: last?.sqliteTables ?? [],
    syntheticSeal: last?.syntheticSeal ?? null,
    owner: last?.owner ?? null,
    published: last?.published ?? null,
    preferenceAssessments: last?.preferenceAssessments?.length
      ? last.preferenceAssessments
      : preferenceAssessments,
    rejectedKeys: last?.rejectedKeys ?? [],
    technicalCause: last?.technicalCause ?? null,
    technicalFunction: last?.technicalFunction ?? null,
    technicalStep: last?.technicalStep ?? null,
    bootProgress: await (async () => {
      try {
        const { getRehearsalBootProgress } = await import('./productRehearsalBootProgress.ts');
        return getRehearsalBootProgress();
      } catch {
        return null;
      }
    })(),
    note: 'Read-only. No PGN, emails, tokens or absolute paths. technicalCause retains the original exception.',
  };
  return JSON.stringify(payload, null, 2);
}
