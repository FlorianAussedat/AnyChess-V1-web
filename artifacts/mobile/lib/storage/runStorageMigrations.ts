import { assertLegacyLibrary } from '../gameLibrary/sqlite/legacyAccess.ts';
import type { KeyValueStorage } from './KeyValueStorage.ts';
import { nativeStartupStorage } from './AsyncKeyValueStorage.ts';
import {
  CURRENT_STORAGE_SCHEMA_VERSION,
  readStorageSchemaVersion,
  writeStorageSchemaVersion,
} from './schemaVersion.ts';
import { StorageKeys } from './StorageKeys.ts';
import {
  CLOUD_ACTIVE_USER_KEY,
  CLOUD_SESSION_KEY,
  GUEST_OWNER_ID,
  cloudWorkspaceKey,
  isExtendedSyncableStorageKey,
} from '../cloud/syncableKeys.ts';
import { nativeFiles } from '../files/nativeFiles.ts';
import { OPENINGS_DB_NAME } from '../openingsSqlite/schema.ts';
import { getOpeningsSqliteDb, openedCorpus } from '../openingsSqlite/openingsDbSingleton.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { isOpeningsCorpusStorageKey, readKvDoc } from '../openingsSqlite/openingsCorpus.ts';
import { readControl, recordWorkspace } from '../openingsSqlite/workspaceControl.ts';
import {
  isRepertoireBodyKey,
  repertoireBodyKey,
} from '../repertoire/storage/repertoireBodyShards.ts';
import { readSharedDocument } from './sharedDocuments.ts';
import {
  PERSONAL_RESTORE_JOURNAL_KEY,
  PERSONAL_RESTORE_STAGING_KEY,
  PERSONAL_CLOUD_HOLD_KEY,
  KEEP_LOCAL_REPLACE_INTENT_KEY,
  readKeepLocalReplaceIntent,
} from '../personalBackup/restoreJournal.ts';
import { COMMUNITY_DOWNLOAD_JOURNAL_KEY } from '../communityRepertoires/downloadJournal.ts';

export type RunMigrationsResult = {
  from: number | null;
  to: number;
  restoring: boolean;
  stepsApplied: number;
  assertOwner: () => Promise<void>;
};

const reasons = {
  marker_invalid: 'Marqueur de version invalide',
  marker_unreadable: 'Marqueur illisible',
  marker_missing: 'Données antérieures sans version',
  version_0: 'Ancienne installation v0',
  version_1: 'Ancienne installation v1',
  future: 'Version plus récente',
  legacy: 'Ancien corpus détecté dans AsyncStorage',
  owner: 'Propriétaire non confirmé',
  interrupted: 'Opération interrompue ou journal incohérent',
  invalid: 'Données locales incohérentes',
  sqlite: 'Schéma ou intégrité SQLite à vérifier',
  quota: 'Quota AsyncStorage atteint',
  full: 'Disque plein',
  capacity: 'Base ou disque plein, origine à confirmer',
  large: 'Valeur trop grande pour être lue',
  locked: 'Base SQLite verrouillée',
  memory: 'Mémoire insuffisante',
  read: 'Lecture locale impossible',
  unavailable: 'Stockage inaccessible',
  unknown: 'État du stockage inconnu',
};
export type Reason = keyof typeof reasons;
const english: Record<Reason, string> = {
  marker_invalid: 'Invalid storage version',
  marker_unreadable: 'Storage version could not be read',
  marker_missing: 'Existing data without a version',
  version_0: 'Older installation (v0)',
  version_1: 'Older installation (v1)',
  future: 'Newer storage version',
  legacy: 'Older opening data in AsyncStorage',
  owner: 'Workspace owner not confirmed',
  interrupted: 'Unfinished operation or inconsistent recovery journal',
  invalid: 'Inconsistent local data',
  sqlite: 'SQLite schema or integrity needs checking',
  quota: 'AsyncStorage quota reached',
  full: 'Disk full',
  capacity: 'Database or disk full',
  large: 'Value too large to read',
  locked: 'SQLite database locked',
  memory: 'Not enough memory',
  read: 'Local read failed',
  unavailable: 'Storage unavailable',
  unknown: 'Storage state unknown',
};
export function recoveryReason(reason: Reason, language: 'fr' | 'en') {
  return (language === 'fr' ? reasons : english)[reason];
}
export class StartupBlocked extends Error {
  readonly reason: Reason;
  /** Optional durable coordination diagnosis (never implies auto-reset). */
  readonly diagnosis?: import('./storageCoordination.ts').StorageBarrierDiagnosis;
  /** Original technical exception / code — never drop this into opaque "unknown". */
  readonly technicalCause: string | null;
  readonly technicalFunction: string | null;
  readonly technicalStep: string | null;
  constructor(
    reason: Reason,
    diagnosis?: import('./storageCoordination.ts').StorageBarrierDiagnosis,
    technical?: {
      cause?: string | null;
      function?: string | null;
      step?: string | null;
    },
  ) {
    super(reasons[reason]);
    this.reason = reason;
    this.diagnosis = diagnosis;
    this.technicalCause = technical?.cause ?? null;
    this.technicalFunction = technical?.function ?? null;
    this.technicalStep = technical?.step ?? null;
  }
}
export function startupFailure(error: unknown, fallback: Reason = 'unknown'): StartupBlocked {
  if (error instanceof StartupBlocked) return error;
  const message = error instanceof Error ? error.message : String(error);
  const patterns: [RegExp, Reason][] = [
    [/SQLITE_BUSY|SQLITE_LOCKED|database is locked/i, 'locked'],
    [/SQLITE_NOMEM|out of memory|OutOfMemory/i, 'memory'],
    [/CursorWindow|SQLITE_TOOBIG|too (large|big)|local_size_limit/i, 'large'],
    [/ENOSPC|no space left/i, 'full'],
    [/quota/i, 'quota'],
    [/SQLITE_FULL|disk is full/i, 'capacity'],
    [/marker_invalid/, 'marker_invalid'],
    [/workspace_/, 'owner'],
    [/SQLITE_CANTOPEN|EACCES/i, 'unavailable'],
    [/sqlite_/i, 'sqlite'],
    // Product rehearsal / published-store gates — must not collapse to opaque "unknown".
    [/synthetic_only|consumer_suspended|stale_library|storage_busy/, 'interrupted'],
  ];
  const reason = patterns.find(([pattern]) => pattern.test(message))?.[1] ?? fallback;
  return new StartupBlocked(reason, undefined, {
    cause: message || null,
    function: error instanceof Error && error.stack ? error.stack.split('\n')[1]?.trim() ?? null : null,
  });
}

function parse(text: string) {
  try {
    return JSON.parse(text);
  } catch {
    throw new StartupBlocked('invalid');
  }
}

async function identity(storage: KeyValueStorage) {
  const active = await storage.getItem(CLOUD_ACTIVE_USER_KEY);
  const raw = await storage.getItem(CLOUD_SESSION_KEY);
  const session = raw === null ? null : parse(raw);
  const owner = active ?? GUEST_OWNER_ID;
  if (
    !owner.trim() ||
    (raw === null
      ? owner !== GUEST_OWNER_ID
      : owner === GUEST_OWNER_ID ||
        session?.user?.id !== owner ||
        typeof session.user.email !== 'string' ||
        typeof session.accessToken !== 'string' ||
        !session.accessToken.trim())
  )
    throw new StartupBlocked('owner');
  return active;
}

async function checkRecovery(storage: KeyValueStorage, owner: string, keys: readonly string[]) {
  const read = async (key: string) => {
    const raw = await storage.getItem(key);
    if ((raw !== null) !== keys.includes(key)) throw new StartupBlocked('interrupted');
    return raw;
  };
  const journal = await read(PERSONAL_RESTORE_JOURNAL_KEY);
  for (const key of [
    PERSONAL_CLOUD_HOLD_KEY,
    PERSONAL_RESTORE_JOURNAL_KEY,
    KEEP_LOCAL_REPLACE_INTENT_KEY,
  ]) {
    const raw = key === PERSONAL_RESTORE_JOURNAL_KEY ? journal : await read(key);
    if (raw === null) continue;
    const doc = parse(raw);
    if (doc?.version !== 1 || doc.ownerId !== owner) throw new StartupBlocked('interrupted');
    if (
      key === PERSONAL_RESTORE_JOURNAL_KEY &&
      (![
        'safety',
        'staged',
        'committing',
        'verifying',
        'reloading',
        'completed',
        'rolling_back',
      ].includes(doc.phase) ||
        !doc.backupId ||
        !doc.previousDocsDigest ||
        !doc.targetDocsDigest ||
        doc.holdPersisted !== true)
    )
      throw new StartupBlocked('interrupted');
    if (
      key === PERSONAL_CLOUD_HOLD_KEY &&
      !['restore', 'restore-interrupted', 'rollback-failed'].includes(doc.reason)
    )
      throw new StartupBlocked('interrupted');
    if (key === KEEP_LOCAL_REPLACE_INTENT_KEY && !(await readKeepLocalReplaceIntent(storage)))
      throw new StartupBlocked('interrupted');
  }
  const staging = await read(PERSONAL_RESTORE_STAGING_KEY);
  if (staging !== null) {
    const doc = parse(staging);
    if (
      !journal ||
      doc?.version !== 1 ||
      !doc.docs ||
      typeof doc.docs !== 'object' ||
      Array.isArray(doc.docs)
    )
      throw new StartupBlocked('interrupted');
  }
  const community = await read(COMMUNITY_DOWNLOAD_JOURNAL_KEY);
  if (community !== null && parse(community)?.active !== null)
    throw new StartupBlocked('interrupted');
  return journal !== null;
}

export async function inspectCorpus(db: OpeningsSqlDatabase) {
  const keys = await db.getAll<{ key: string }>('SELECT key FROM kv_docs');
  const folders = await db.getAll<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM folders',
  );
  const files = await db.getAll<{ id: string; folder_id: string }>(
    'SELECT id, folder_id FROM files',
  );
  const deleted = await db.getAll<{ id: string }>('SELECT id FROM sync_deleted');
  const parents = new Set(folders.map((f) => f.id));
  const links = new Map(folders.map((f) => [f.id, f.parent_id]));
  const visited = new Set<string>();
  for (const folder of folders) {
    let id: string | null = folder.id;
    const path = new Set<string>();
    while (id !== null && !visited.has(id)) {
      if (path.has(id)) throw new StartupBlocked('invalid');
      path.add(id);
      id = links.get(id) ?? null;
    }
    for (const ancestor of path) visited.add(ancestor);
  }
  if (
    folders.some((f) => f.parent_id !== null && !parents.has(f.parent_id)) ||
    files.some((f) => !parents.has(f.folder_id))
  )
    throw new StartupBlocked('invalid');
  const index = await readKvDoc(db, StorageKeys.repertoires.key);
  if ((files.length || folders.length || deleted.length) && !index)
    throw new StartupBlocked('invalid');
  if (index !== null) {
    const doc = parse(index);
    const ids = new Set(files.map((f) => f.id));
    const removed = new Set(deleted.map((row) => row.id));
    const tombstones = doc?.syncDeletedIds ?? [];
    if (
      doc?.version !== 2 ||
      !Array.isArray(tombstones) ||
      tombstones.length !== removed.size ||
      tombstones.some((id: string) => !removed.delete(id)) ||
      !Array.isArray(doc.files) ||
      !Array.isArray(doc.folders) ||
      doc.files.length !== files.length ||
      doc.folders.length !== folders.length ||
      doc.files.some((f: { id: string }) => !ids.delete(f?.id)) ||
      doc.folders.some((f: { id: string }) => !parents.delete(f?.id))
    )
      throw new StartupBlocked('invalid');
  }
  const bodies = new Map(files.map((file) => [repertoireBodyKey(file.id), file.id]));
  for (const { key } of keys) {
    const value = await readKvDoc(db, key);
    const doc = value === null ? null : parse(value);
    if (!doc || key === StorageKeys.repertoiresLegacyV1.key) throw new StartupBlocked('invalid');
    if (isRepertoireBodyKey(key)) {
      const id = bodies.get(key);
      if (!id || doc.version !== 1) throw new StartupBlocked('invalid');
      const file = await db.getFirst<{ pgn_text: string; summary_json: string }>(
        'SELECT pgn_text, summary_json FROM files WHERE id = ?',
        [id],
      );
      if (!file || file.pgn_text !== doc.pgnText || !parse(file.summary_json))
        throw new StartupBlocked('invalid');
      bodies.delete(key);
    }
  }
  if (bodies.size) throw new StartupBlocked('invalid');
  files.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { present: keys.length > 0, files };
}

// vc30 did not have a SQL binding. Never infer a guest from a missing token.
// An explicit guest snapshot must cover the active business documents, including
// detached PGNs. Device defaults alone are not a personal corpus.
async function verifyLegacyGuest(
  storage: KeyValueStorage,
  db: OpeningsSqlDatabase,
  keys: readonly string[],
  active: string | null,
) {
  const sqlKeys = (await db.getAll<{ key: string }>('SELECT key FROM kv_docs')).map(
    (row) => row.key,
  );
  const localKeys = keys.filter(
    (key) => isExtendedSyncableStorageKey(key) && key !== StorageKeys.userPreferences.key,
  );
  const guestKey = cloudWorkspaceKey(GUEST_OWNER_ID);
  const accountTrace = keys.some(
    (key) =>
      (key.startsWith('anychess.cloud.workspace.') && key.endsWith('.v1') && key !== guestKey) ||
      key === 'anychess.cloud.legacyGuest.v1' ||
      key === 'anychess.cloud.lastBackup.v1' ||
      key === 'anychess.account.deletion.pending.v1',
  );
  if (!sqlKeys.length && !localKeys.length && (!accountTrace || active === GUEST_OWNER_ID)) return;
  if (!keys.includes(guestKey)) {
    if (active === GUEST_OWNER_ID && !accountTrace) return;
    throw new StartupBlocked('owner');
  }
  const raw = await readSharedDocument(storage, guestKey);
  const parked = raw && parse(raw);
  if (
    parked?.origin !== 'guest' ||
    parked.ownerId !== GUEST_OWNER_ID ||
    !parked.docs ||
    typeof parked.docs !== 'object' ||
    Array.isArray(parked.docs)
  )
    throw new StartupBlocked('owner');
  // Reject a guest mirror that could just as well be a parked account copy.
  for (const key of keys.filter(
    (k) => k.startsWith('anychess.cloud.workspace.') && k.endsWith('.v1') && k !== guestKey,
  )) {
    const account = await readSharedDocument(storage, key);
    const docs = account && parse(account)?.docs;
    if (!docs || [...sqlKeys, ...localKeys].every((k) => docs[k] === parked.docs[k]))
      throw new StartupBlocked('owner');
  }
  for (const key of sqlKeys) {
    if (parked.docs[key] !== (await readKvDoc(db, key))) throw new StartupBlocked('owner');
  }
  for (const key of localKeys) {
    if (parked.docs[key] !== (await readSharedDocument(storage, key)))
      throw new StartupBlocked('owner');
  }
}

// Never create a DB or run a migration from the recovery screen. Each requested
// page is checked against the live binding and both copies of the PGN.
export async function readRescuePage(
  index: number,
  storage: KeyValueStorage = nativeStartupStorage,
  db: OpeningsSqlDatabase | null = openedCorpus(),
) {
  if (!db || !storage.getAllKeys || !Number.isSafeInteger(index) || index < 0)
    throw new StartupBlocked('unavailable');
  const check = async () => {
    const keys = await storage.getAllKeys!();
    const active = await identity(storage);
    const owner = active ?? GUEST_OWNER_ID;
    const generation = 'anychess.cloud.workspaceGeneration.v1';
    if (
      (active !== null) !== keys.includes(CLOUD_ACTIVE_USER_KEY) ||
      (keys.includes(CLOUD_SESSION_KEY) && owner === GUEST_OWNER_ID) ||
      (keys.includes(generation) &&
        parse((await readSharedDocument(storage, generation)) ?? 'null')?.ownerId !== owner)
    )
      throw new StartupBlocked('owner');
    if (
      (await readStorageSchemaVersion(storage)) !== CURRENT_STORAGE_SCHEMA_VERSION ||
      keys.some(isOpeningsCorpusStorageKey) ||
      (await checkRecovery(storage, owner, keys))
    )
      throw new StartupBlocked('interrupted');
    return owner;
  };
  const owner = await check();
  return db.withTransaction(async (tx) => {
    const control = await readControl(tx);
    if (!control || control.pending || control.owner !== owner) throw new StartupBlocked('owner');
    const { files } = await inspectCorpus(tx);
    const file = files[index];
    if (!file) throw new StartupBlocked('unavailable');
    const row = await tx.getFirst<{ pgn_text: string }>('SELECT pgn_text FROM files WHERE id = ?', [
      file.id,
    ]);
    if (!row || (await check()) !== owner) throw new StartupBlocked('owner');
    return { index, total: files.length, pgn: row.pgn_text };
  });
}

/** Opening SQLite itself can create an empty file. Check the native directory first. */
export function verifyDatabaseInventory(
  names: readonly string[],
  fresh: boolean,
  openingsDbName: string = OPENINGS_DB_NAME,
) {
  const allowed = [
    openingsDbName,
    ...['-wal', '-shm', '-journal'].map((ext) => openingsDbName + ext),
  ];
  // Product path still recognizes the historical default name during transition.
  if (openingsDbName !== OPENINGS_DB_NAME) {
    allowed.push(
      OPENINGS_DB_NAME,
      ...['-wal', '-shm', '-journal'].map((ext) => OPENINGS_DB_NAME + ext),
    );
  }
  if (!fresh && !names.includes(openingsDbName) && !names.includes(OPENINGS_DB_NAME)) {
    throw new StartupBlocked('sqlite');
  }
  if (
    fresh &&
    names.some((name) => {
      if (allowed.includes(name)) return false;
      // Rehearsal crash window may leave score siblings before the marker stamp.
      if (
        openingsDbName !== OPENINGS_DB_NAME &&
        (name.startsWith('rehearsal-score-') || name.startsWith('anychess-opening-score-'))
      ) {
        return false;
      }
      return name.startsWith('anychess');
    })
  )
    throw new StartupBlocked('marker_missing');
  if (
    !names.includes(openingsDbName) &&
    names.some((name) => name.startsWith(openingsDbName + '-'))
  )
    throw new StartupBlocked('sqlite');
  if (
    openingsDbName === OPENINGS_DB_NAME &&
    !names.includes(OPENINGS_DB_NAME) &&
    names.some((name) => name.startsWith(OPENINGS_DB_NAME + '-'))
  )
    throw new StartupBlocked('sqlite');
}

async function inspectNativeDirectory(fresh: boolean) {
  if (typeof navigator === 'undefined' || navigator.product !== 'ReactNative') return;
  const { defaultDatabaseDirectory } = await import('expo-sqlite');
  const fs = nativeFiles();
  if (!defaultDatabaseDirectory || !fs?.getInfoAsync || !fs.readDirectoryAsync)
    throw new StartupBlocked('unavailable');
  const uri = defaultDatabaseDirectory.startsWith('file:')
    ? defaultDatabaseDirectory
    : 'file://' + defaultDatabaseDirectory;
  const info = await fs.getInfoAsync(uri, {});
  if (typeof info?.exists !== 'boolean') throw new StartupBlocked('unavailable');
  const names = info.exists ? await fs.readDirectoryAsync(uri) : [];
  const { resolveOpeningsDbName } = await import(
    '../gameLibrary/sqlite/productRehearsalRuntime.ts'
  );
  const dbName = resolveOpeningsDbName(OPENINGS_DB_NAME);
  verifyDatabaseInventory(names, fresh, dbName);
  if (!fresh) {
    const primary = names.includes(dbName) ? dbName : OPENINGS_DB_NAME;
    const file = await fs.getInfoAsync(uri.replace(/\/$/, '') + '/' + primary, {});
    if (!file.exists || !file.size) throw new StartupBlocked('sqlite');
  }
}

/** Only a provably empty install may receive an initial stamp. No upgrade runs here. */
export async function runStorageMigrations(
  storage: KeyValueStorage = nativeStartupStorage,
  open: () => Promise<OpeningsSqlDatabase> = getOpeningsSqliteDb,
): Promise<RunMigrationsResult> {
  let stage: Reason = 'unavailable';
  try {
    if (!storage.getAllKeys) throw new StartupBlocked('unavailable');
    const keys = await storage.getAllKeys();
    stage = 'marker_unreadable';
    const from = await readStorageSchemaVersion(storage);
    if (from === null && keys.includes(StorageKeys.schemaVersion.key))
      throw new StartupBlocked('marker_unreadable');
    if (from === 0 || from === 1) throw new StartupBlocked(from === 0 ? 'version_0' : 'version_1');
    if (from !== null && from !== CURRENT_STORAGE_SCHEMA_VERSION)
      throw new StartupBlocked('future');
    if (from === null && keys.length) throw new StartupBlocked('marker_missing');
    if (keys.some(isOpeningsCorpusStorageKey)) throw new StartupBlocked('legacy');

    stage = 'read';
    const active = await identity(storage);
    if (
      (active !== null) !== keys.includes(CLOUD_ACTIVE_USER_KEY) ||
      (keys.includes(CLOUD_SESSION_KEY) && (!active || active === GUEST_OWNER_ID))
    )
      throw new StartupBlocked('owner');
    const owner = active ?? GUEST_OWNER_ID;
    const restoring = await checkRecovery(storage, owner, keys);
    stage = 'sqlite';
    if (storage === nativeStartupStorage && open === getOpeningsSqliteDb)
      await inspectNativeDirectory(from === null);
    const db = await open();
    // 02C synthetic databases must never enter the normal UI / sync lifecycle,
    // except on the isolated product-rehearsal package (real screens + synthetic seal).
    if (await db.getFirst('SELECT value FROM meta WHERE key = ?', ['fixture.02c'])) {
      const { isProductRehearsalRuntime } = await import(
        '../gameLibrary/sqlite/productRehearsalRuntime.ts'
      );
      if (!isProductRehearsalRuntime()) throw new StartupBlocked('interrupted');
    }
    const control = await readControl(db);
    if (control && (control.pending || control.owner !== owner)) throw new StartupBlocked('owner');
    // Until activation is authorized, never bootstrap stores or sync from a stale KV copy.
    // Inspect durable barriers first so an interrupted restore is diagnosed, never reset.
    {
      const { inspectDurableStorageBarrier, storageBarrierCopy } = await import(
        './storageCoordination.ts'
      );
      const barrier = await inspectDurableStorageBarrier(db, owner);
      if (barrier.reason !== 'none' && barrier.reason !== 'busy') {
        const detail = `${storageBarrierCopy(barrier.reason, 'fr')} / ${storageBarrierCopy(barrier.reason, 'en')}`;
        throw new StartupBlocked(
          barrier.reason === 'owner_mismatch'
            ? 'owner'
            : barrier.reason === 'sqlite_locked'
              ? 'locked'
              : barrier.reason === 'async_quota'
                ? 'quota'
                : barrier.reason === 'disk_full'
                  ? 'full'
                  : 'interrupted',
          { ...barrier, detail: barrier.detail ?? detail },
        );
      }
    }
    // Rehearsal only: a valid published SQLite library uses the real store path and
    // must not re-enter the historical document consumer. Distributed variants keep
    // assertLegacyLibrary so suspended consumers stay blocked (product02c).
    let skipLegacyAssert = false;
    try {
      const { isProductRehearsalRuntime } = await import(
        '../gameLibrary/sqlite/productRehearsalRuntime.ts'
      );
      if (isProductRehearsalRuntime()) {
        const { libraryRoute } = await import('../gameLibrary/sqlite/migrationCoordinator.ts');
        const route = await db.withTransaction((tx) => libraryRoute(tx, owner));
        skipLegacyAssert = route.backend === 'sqlite_v1';
      } else {
        const { isPreviewPublishedLibraryRuntime } = await import(
          '../gameLibrary/sqlite/publishedAdmission.ts'
        );
        if (isPreviewPublishedLibraryRuntime()) {
          const { libraryRoute } = await import('../gameLibrary/sqlite/migrationCoordinator.ts');
          const route = await db.withTransaction((tx) => libraryRoute(tx, owner));
          skipLegacyAssert = route.backend === 'sqlite_v1';
        }
      }
    } catch {
      skipLegacyAssert = false;
    }
    if (!skipLegacyAssert) {
      try {
        await assertLegacyLibrary(db);
      } catch (error) {
        if (error instanceof Error && error.message === 'consumer_suspended') {
          const { inspectDurableStorageBarrier } = await import('./storageCoordination.ts');
          throw new StartupBlocked(
            'interrupted',
            await inspectDurableStorageBarrier(db, owner),
          );
        }
        throw error;
      }
    }
    if (!control && restoring && !active) throw new StartupBlocked('owner');
    const corpus = restoring ? null : await db.withTransaction(inspectCorpus);
    if (from === null && (control || corpus?.present || restoring || active !== null))
      throw new StartupBlocked('marker_missing');
    if (!control && owner === GUEST_OWNER_ID) {
      if (restoring) throw new StartupBlocked('owner');
      await verifyLegacyGuest(storage, db, keys, active);
    }
    stage = 'read';
    if (!restoring) {
      if (keys.includes(StorageKeys.activitySessions.key)) {
        const raw = await storage.getItem(StorageKeys.activitySessions.key);
        if (raw === null || !parse(raw)?.sessions) throw new StartupBlocked('invalid');
      }
      for (const key of keys.filter(isExtendedSyncableStorageKey)) {
        const raw = await readSharedDocument(storage, key);
        const doc = raw === null ? null : parse(raw);
        if (!doc || typeof doc !== 'object') throw new StartupBlocked('invalid');
        if (key === 'anychess.cloud.workspaceGeneration.v1' && doc.ownerId !== owner)
          throw new StartupBlocked('owner');
        if (
          key === StorageKeys.gameLibrary.key &&
          (![1, 2].includes(doc.version) ||
            !Array.isArray(doc.games) ||
            doc.games.some((game: { id: string }) => typeof game?.id !== 'string') ||
            (doc.version === 2 &&
              (!Array.isArray(doc.folders) ||
                doc.folders.some(
                  (f: { id: string; name: string }) =>
                    typeof f?.id !== 'string' || typeof f.name !== 'string',
                ))))
        )
          throw new StartupBlocked('invalid');
      }
    }
    const assertOwner = async () => {
      if ((await identity(storage)) !== active) throw new StartupBlocked('owner');
    };
    await assertOwner();
    if ((await readStorageSchemaVersion(storage)) !== from)
      throw new StartupBlocked('marker_unreadable');
    if (from === null) {
      if ((await storage.getAllKeys()).length) throw new StartupBlocked('marker_missing');
      await writeStorageSchemaVersion(storage, CURRENT_STORAGE_SCHEMA_VERSION);
      if ((await readStorageSchemaVersion(storage)) !== CURRENT_STORAGE_SCHEMA_VERSION)
        throw new StartupBlocked('marker_unreadable');
    }
    if (!control)
      await db.withTransaction(async (tx) => {
        await recordWorkspace(tx, null, owner, null);
        await assertOwner();
      });
    await assertOwner();
    const assertBound = async () => {
      await assertOwner();
      const latest = await readControl(db);
      if (!latest || latest.owner !== owner || latest.pending) throw new StartupBlocked('owner');
    };
    return {
      from,
      to: CURRENT_STORAGE_SCHEMA_VERSION,
      restoring,
      stepsApplied: from === null ? 1 : 0,
      assertOwner: assertBound,
    };
  } catch (error) {
    throw startupFailure(error, stage);
  }
}

/** Shared by first mount and manual retry. Nothing downstream runs after a rejected step. */
export async function startLocalWorkspace(steps: {
  inspect: () => Promise<RunMigrationsResult>;
  recover: () => Promise<{ status: string }>;
  load: () => Promise<void>;
  enable: () => void;
  cancelled: () => boolean;
  /**
   * Optional Preview SQLite migrate hook (PREVIEW_LIBRARY_SQLITE_MIGRATE, default OFF).
   * Runs after owner assert and before preference/UI load.
   */
  maybeMigratePreviewLibrary?: () => Promise<void>;
}) {
  const first = await steps.inspect();
  if (steps.cancelled()) return;
  const recovery = await steps.recover();
  if (steps.cancelled()) return;
  if (recovery.status !== 'ready') throw new StartupBlocked('interrupted');
  await first.assertOwner();
  if (steps.maybeMigratePreviewLibrary) {
    await steps.maybeMigratePreviewLibrary();
    if (steps.cancelled()) return;
  }
  // A recovered journal may have replaced both the index and its PGN projections.
  const checked = first.restoring ? await steps.inspect() : first;
  if (checked.restoring) throw new StartupBlocked('interrupted');
  if (steps.cancelled()) return;
  await steps.load();
  await checked.assertOwner();
  if (!steps.cancelled()) steps.enable();
}
