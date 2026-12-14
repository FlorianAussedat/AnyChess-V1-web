/**
 * Isolated product-rehearsal first-boot protocol (vc2).
 *
 * Lessons from Storage Lab vc2/vc3: product `runStorageMigrations` must not be
 * the first gate on the dedicated package — detection and synthetic stamp have
 * to precede Stable/Preview marker protections. Rehearsal keeps real product
 * screens (unlike Lab's dedicated entry), so this bootstrap prepares a safe
 * synthetic workspace then returns into the product UI.
 *
 * Never stamps unknown storage. Never weakens Stable/Preview/Dev.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import {
  CURRENT_STORAGE_SCHEMA_VERSION,
  readStorageSchemaVersion,
  writeStorageSchemaVersion,
} from '../../storage/schemaVersion.ts';
import { StartupBlocked } from '../../storage/runStorageMigrations.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../cloud/syncableKeys.ts';
import { OPENINGS_DB_NAME } from '../../openingsSqlite/schema.ts';
import { readControl, recordWorkspace } from '../../openingsSqlite/workspaceControl.ts';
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

const REHEARSAL_OWNER = 'guest';
const FIXTURE_SIZE_KEY = 'anychess.rehearsal.fixtureSize.v1';
/** Keys the isolated recipe itself may leave without a marker (vc1 crash). */
const REHEARSAL_KNOWN_KEYS = new Set([
  StorageKeys.schemaVersion.key,
  CLOUD_ACTIVE_USER_KEY,
  FIXTURE_SIZE_KEY,
  StorageKeys.gameLibrary.key,
]);

export type RehearsalBootStage =
  | 'detect'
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
  | 'unknown';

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
  owner: string | null;
  published: boolean;
  recoveredFromVc1: boolean;
  error: string | null;
};

let lastBootReport: RehearsalBootReport | null = null;

export function getLastRehearsalBootReport(): RehearsalBootReport | null {
  return lastBootReport;
}

function isRehearsalKnownKey(key: string): boolean {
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

async function listSqliteNames(): Promise<string[]> {
  if (typeof navigator === 'undefined' || navigator.product !== 'ReactNative') return [];
  try {
    const { defaultDatabaseDirectory } = await import('expo-sqlite');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require('expo-file-system/legacy') as {
      getInfoAsync?: (uri: string, opts?: object) => Promise<{ exists?: boolean }>;
      readDirectoryAsync?: (uri: string) => Promise<string[]>;
    };
    if (!defaultDatabaseDirectory || !FileSystem?.getInfoAsync || !FileSystem.readDirectoryAsync) {
      return [];
    }
    const uri = defaultDatabaseDirectory.startsWith('file:')
      ? defaultDatabaseDirectory
      : `file://${defaultDatabaseDirectory}`;
    const info = await FileSystem.getInfoAsync(uri, {});
    if (!info?.exists) return [];
    return await FileSystem.readDirectoryAsync(uri);
  } catch {
    return [];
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
  // Score DBs created mid-session before marker stamp (vc1 crash window).
  for (const name of names) {
    if (allowed.has(name)) continue;
    if (name.startsWith('rehearsal-score-') && name.endsWith('.db')) continue;
    if (name.startsWith('rehearsal-score-') && /-(wal|shm|journal)$/.test(name)) continue;
    if (name.startsWith('anychess-opening-score-')) continue;
    if (name.startsWith('anychess')) return false;
  }
  return true;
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
}> {
  if (!storage.getAllKeys) throw new StartupBlocked('unavailable');
  const keys = [...(await storage.getAllKeys())];
  const markerRaw = await storage.getItem(StorageKeys.schemaVersion.key);
  const from = await readStorageSchemaVersion(storage);
  const markerValue = markerRaw;
  const openingsDb = resolveOpeningsDbName(OPENINGS_DB_NAME);
  const sqliteFileNames = await listSqliteNames();
  const db = await open();
  const fixture = await db.getFirst<{ value: string }>(
    "SELECT value FROM meta WHERE key='fixture.02c'",
  );
  const control = await readControl(db);
  let published = false;
  let owner: string | null = control?.owner ?? null;
  try {
    const route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
    published = route.backend === 'sqlite_v1';
    if (!owner) owner = REHEARSAL_OWNER;
  } catch {
    published = false;
  }

  if (from === CURRENT_STORAGE_SCHEMA_VERSION) {
    return {
      classification: 'stamped',
      keys,
      markerValue,
      owner,
      published,
      sqliteFileNames,
    };
  }

  const foreignKeys = keys.filter((k) => k !== StorageKeys.schemaVersion.key && !isRehearsalKnownKey(k));
  const syntheticEvidence =
    fixture?.value === 'isolated' ||
    published ||
    keys.some((k) => k.startsWith('anychess.rehearsal.')) ||
    sqliteFileNames.some((n) => n.startsWith('rehearsal-'));

  if (from === null && foreignKeys.length === 0 && inventoryAllowsFresh(sqliteFileNames, openingsDb)) {
    // vc1 crash window: known rehearsal keys / synthetic DB / guest control without marker.
    if (
      syntheticEvidence ||
      keys.length > 0 ||
      control?.owner === REHEARSAL_OWNER ||
      fixture?.value === 'isolated'
    ) {
      return {
        classification: 'blocked_vc1_synthetic',
        keys,
        markerValue,
        owner: owner ?? REHEARSAL_OWNER,
        published,
        sqliteFileNames,
      };
    }
    // Truly empty sandbox (or empty openings file only).
    if (!control && !published) {
      return {
        classification: 'virgin',
        keys,
        markerValue,
        owner,
        published,
        sqliteFileNames,
      };
    }
  }

  return {
    classification: 'unknown',
    keys,
    markerValue,
    owner,
    published,
    sqliteFileNames,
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
    owner: null,
    published: false,
    recoveredFromVc1: false,
    error: null,
  });

  let report = base();
  lastBootReport = report;

  if (!isProductRehearsalRuntime()) {
    report = { ...report, stage: 'blocked', error: 'not_product_rehearsal_runtime' };
    lastBootReport = report;
    throw new StartupBlocked('interrupted');
  }

  const { defaultKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
  const { getOpeningsSqliteDb } = await import('../../openingsSqlite/openingsDbSingleton.ts');
  const storage = opts?.kv ?? defaultKeyValueStorage;
  const open = opts?.openDb ?? getOpeningsSqliteDb;

  report = { ...report, stage: 'classify' };
  lastBootReport = report;

  const classified = await classify(storage, open);
  report = {
    ...report,
    classification: classified.classification,
    markerPresent: classified.markerValue != null,
    markerValue: classified.markerValue,
    kvKeyNames: classified.keys.slice().sort(),
    sqliteFileNames: classified.sqliteFileNames.slice().sort(),
    owner: classified.owner,
    published: classified.published,
  };
  lastBootReport = report;

  if (classified.classification === 'unknown') {
    report = {
      ...report,
      stage: 'blocked',
      error: 'marker_missing_unknown_storage',
    };
    lastBootReport = report;
    throw new StartupBlocked('marker_missing');
  }

  if (
    classified.classification === 'virgin' ||
    classified.classification === 'blocked_vc1_synthetic'
  ) {
    report = { ...report, stage: 'stamp' };
    lastBootReport = report;
    const from = await readStorageSchemaVersion(storage);
    if (from !== null && from !== CURRENT_STORAGE_SCHEMA_VERSION) {
      throw new StartupBlocked(from === 0 ? 'version_0' : from === 1 ? 'version_1' : 'future');
    }
    if (from === null) {
      // Re-check: never stamp if foreign keys appeared.
      const keysNow = storage.getAllKeys ? await storage.getAllKeys() : [];
      const foreign = keysNow.filter((k) => k !== StorageKeys.schemaVersion.key && !isRehearsalKnownKey(k));
      if (foreign.length) {
        report = {
          ...report,
          stage: 'blocked',
          classification: 'unknown',
          kvKeyNames: [...keysNow].sort(),
          error: 'foreign_keys_before_stamp',
        };
        lastBootReport = report;
        throw new StartupBlocked('marker_missing');
      }
      await writeStorageSchemaVersion(storage, CURRENT_STORAGE_SCHEMA_VERSION);
      if ((await readStorageSchemaVersion(storage)) !== CURRENT_STORAGE_SCHEMA_VERSION) {
        throw new StartupBlocked('marker_unreadable');
      }
    }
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
      throw new StartupBlocked('owner');
    }
    report = {
      ...report,
      recoveredFromVc1: classified.classification === 'blocked_vc1_synthetic',
      markerPresent: true,
      markerValue: String(CURRENT_STORAGE_SCHEMA_VERSION),
      owner: REHEARSAL_OWNER,
    };
    lastBootReport = report;
  }

  report = { ...report, stage: 'session' };
  lastBootReport = report;
  clearProductRehearsalSession();
  const session = await ensureProductRehearsalSession({
    kv: storage,
    openDb: open,
    reopen: opts?.reopen,
  });
  if (!session.attached) {
    report = {
      ...report,
      stage: 'blocked',
      error: session.skippedReason ?? 'session_not_attached',
    };
    lastBootReport = report;
    throw new StartupBlocked('interrupted');
  }

  report = { ...report, stage: 'verify' };
  lastBootReport = report;
  const db = await open();
  const route = await db.withTransaction((tx) => libraryRoute(tx, REHEARSAL_OWNER));
  if (route.backend !== 'sqlite_v1') {
    report = { ...report, stage: 'blocked', error: 'not_published', published: false };
    lastBootReport = report;
    throw new StartupBlocked('interrupted');
  }

  report = {
    ...report,
    stage: 'ready',
    published: true,
    owner: REHEARSAL_OWNER,
    markerPresent: true,
    error: null,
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
  try {
    const { defaultKeyValueStorage } = await import('../../storage/AsyncKeyValueStorage.ts');
    const storage = opts?.kv ?? defaultKeyValueStorage;
    if (storage.getAllKeys) kvKeyNames = [...(await storage.getAllKeys())].sort();
    markerValue = await storage.getItem(StorageKeys.schemaVersion.key);
  } catch {
    /* keep empty */
  }
  let sqliteFileNames: string[] = [];
  try {
    sqliteFileNames = (await listSqliteNames()).sort();
  } catch {
    /* keep empty */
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
    classification: last?.classification ?? null,
    markerPresent: markerValue != null,
    markerValue,
    kvKeyNames,
    sqliteFileNames,
    owner: last?.owner ?? null,
    published: last?.published ?? null,
    note: 'Read-only. No PGN, emails, tokens or absolute paths.',
  };
  return JSON.stringify(payload, null, 2);
}
