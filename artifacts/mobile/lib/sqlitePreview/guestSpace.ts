import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureOpeningsSchema } from '../openingsSqlite/installOpeningsDdl.ts';
import { ensureGameLibrarySchema } from '../gameLibrary/sqlite/ensureGameLibrarySchema.ts';
import {
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_BACKEND_SQLITE,
} from '../gameLibrary/sqlite/schema.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_INTENT_FILE,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
  SQLITE_PREVIEW_SCHEMA_V1,
  SQLITE_PREVIEW_VALIDATED_FILE,
} from './constants.ts';
import { installSyncFoundation } from './sync/migrate.ts';
import { SqlitePreviewError, sqlitePreviewCode } from './errors.ts';
import {
  markersEqual,
  readMarker,
  type SqlitePreviewFs,
  type SqlitePreviewMarkers,
  type SqlitePreviewPresence,
} from './filesystem.ts';
import { assertSqlitePreviewDatabaseName } from './historicalGuard.ts';
import {
  assertEmptyGuest,
  assertSpaceRowsBelong,
  businessIsEmpty,
  readNativeIdentity,
} from './schemaGuard.ts';

export type GuestSpaceStatus = 'created' | 'reopened' | 'resumed' | 'protected';

export type GuestSpaceResult = {
  status: GuestSpaceStatus;
  spaceId: string | null;
  owner: string | null;
  origin: string | null;
  generation: string | null;
  reason: string | null;
  empty: boolean;
};

export type GuestSpaceFaults = {
  beforeCommit?: () => Promise<void> | void;
  afterCommit?: () => Promise<void> | void;
  beforeValidatedMarker?: () => Promise<void> | void;
};

export type GuestSpaceDeps = {
  fs: SqlitePreviewFs;
  databaseName?: string;
  databasePresence: () => Promise<SqlitePreviewPresence>;
  sidecarPresence?: (suffix: '-wal' | '-shm' | '-journal') => Promise<SqlitePreviewPresence>;
  openDatabase: () => Promise<OpeningsSqlDatabase>;
  createSpaceId?: () => string | Promise<string>;
  faults?: GuestSpaceFaults;
};

function markerJson(markers: SqlitePreviewMarkers): string {
  return `${JSON.stringify(markers)}\n`;
}

function newMarkers(spaceId: string): SqlitePreviewMarkers {
  return {
    spaceId,
    origin: SQLITE_PREVIEW_ORIGIN,
    owner: SQLITE_PREVIEW_OWNER,
    generation: SQLITE_PREVIEW_GENERATION,
    schema: SQLITE_PREVIEW_SCHEMA,
  };
}

function expectedMarkers(markers: SqlitePreviewMarkers): boolean {
  return (
    markers.origin === SQLITE_PREVIEW_ORIGIN &&
    markers.owner === SQLITE_PREVIEW_OWNER &&
    markers.generation === SQLITE_PREVIEW_GENERATION &&
    (markers.schema === SQLITE_PREVIEW_SCHEMA || markers.schema === SQLITE_PREVIEW_SCHEMA_V1) &&
    markers.spaceId.length > 0
  );
}

async function upsertMeta(db: OpeningsSqlDatabase, key: string, value: string): Promise<void> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  if (row?.value == null) {
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', [key, value]);
  } else if (row.value !== value) {
    throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
  }
}

async function stampNativeOrigin(db: OpeningsSqlDatabase, markers: SqlitePreviewMarkers): Promise<void> {
  await upsertMeta(db, SQLITE_PREVIEW_META.origin, markers.origin);
  await upsertMeta(db, SQLITE_PREVIEW_META.spaceId, markers.spaceId);
  await upsertMeta(db, SQLITE_PREVIEW_META.owner, markers.owner);
  await upsertMeta(db, SQLITE_PREVIEW_META.generation, markers.generation);
  await upsertMeta(db, SQLITE_PREVIEW_META.schema, markers.schema);
  await db.run('UPDATE meta SET value = ? WHERE key = ?', [
    GAME_LIBRARY_BACKEND_SQLITE,
    GAME_LIBRARY_BACKEND_META_KEY,
  ]);
  const backend = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
    GAME_LIBRARY_BACKEND_META_KEY,
  ]);
  if (backend?.value !== GAME_LIBRARY_BACKEND_SQLITE) {
    throw new SqlitePreviewError('sqlitepreview_backend_not_native');
  }
}

async function createNativeBlank(
  db: OpeningsSqlDatabase,
  markers: SqlitePreviewMarkers,
  faults?: GuestSpaceFaults,
): Promise<void> {
  await db.withTransaction(async (tx) => {
    await ensureOpeningsSchema(tx);
    await ensureGameLibrarySchema(tx);
    await installSyncFoundation(tx);
    await stampNativeOrigin(tx, { ...markers, schema: SQLITE_PREVIEW_SCHEMA });
    await assertEmptyGuest(tx);
    await faults?.beforeCommit?.();
  });
  await faults?.afterCommit?.();
}

async function verifyOpened(
  db: OpeningsSqlDatabase,
  expected: SqlitePreviewMarkers | null,
  options: { requireEmpty: boolean },
): Promise<{ identity: SqlitePreviewMarkers; empty: boolean }> {
  const identity = await readNativeIdentity(db);
  const comparable = expected
    ? { ...expected, schema: identity.schema === SQLITE_PREVIEW_SCHEMA ? SQLITE_PREVIEW_SCHEMA : expected.schema }
    : null;
  if (comparable && !markersEqual(identity, comparable) && !(expected?.schema === SQLITE_PREVIEW_SCHEMA_V1 && identity.schema === SQLITE_PREVIEW_SCHEMA && expected.spaceId === identity.spaceId && expected.owner === identity.owner && expected.generation === identity.generation && expected.origin === identity.origin)) {
    throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
  }
  await assertSpaceRowsBelong(db, identity.spaceId);
  if (options.requireEmpty) await assertEmptyGuest(db);
  return { identity, empty: await businessIsEmpty(db) };
}

function protectedResult(reason: string): GuestSpaceResult {
  return {
    status: 'protected',
    spaceId: null,
    owner: null,
    origin: null,
    generation: null,
    reason,
    empty: false,
  };
}

function okResult(
  status: Exclude<GuestSpaceStatus, 'protected'>,
  markers: SqlitePreviewMarkers,
  empty: boolean,
): GuestSpaceResult {
  return {
    status,
    spaceId: markers.spaceId,
    owner: markers.owner,
    origin: markers.origin,
    generation: markers.generation,
    reason: null,
    empty,
  };
}

async function markerState(fs: SqlitePreviewFs, name: string) {
  const stat = await fs.stat(name);
  if (!stat.readable || stat.presence === 'unknown') return { state: 'unknown' as const };
  const raw = await fs.readText(name);
  return readMarker(raw);
}

/**
 * Create or reopen the native guest SQLite space.
 * Unknown presence, empty markers, and contradictory sidecars never create,
 * rewrite, or delete. A missing file after validation is protection.
 */
let admissionChain: Promise<void> = Promise.resolve();

export function openOrCreateGuestSpace(deps: GuestSpaceDeps): Promise<GuestSpaceResult> {
  const run = admissionChain.then(() => openOrCreateGuestSpaceUnlocked(deps));
  admissionChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function openOrCreateGuestSpaceUnlocked(deps: GuestSpaceDeps): Promise<GuestSpaceResult> {
  const databaseName = deps.databaseName ?? SQLITE_PREVIEW_DB_NAME;
  assertSqlitePreviewDatabaseName(databaseName);

  const presence = await deps.databasePresence();
  if (presence === 'unknown') return protectedResult('sqlitepreview_database_unknown');

  for (const suffix of ['-wal', '-shm', '-journal'] as const) {
    const side = deps.sidecarPresence ? await deps.sidecarPresence(suffix) : 'absent';
    if (side === 'unknown') return protectedResult('sqlitepreview_sidecar_unknown');
    if (side === 'present' && presence === 'absent') {
      return protectedResult('sqlitepreview_orphan_sidecar');
    }
  }

  const validated = await markerState(deps.fs, SQLITE_PREVIEW_VALIDATED_FILE);
  const intent = await markerState(deps.fs, SQLITE_PREVIEW_INTENT_FILE);
  if (validated.state === 'unknown' || intent.state === 'unknown') {
    return protectedResult('sqlitepreview_marker_unknown');
  }
  if (validated.state === 'empty') return protectedResult('sqlitepreview_validated_marker_empty');
  if (intent.state === 'empty') return protectedResult('sqlitepreview_intent_empty');
  if (validated.state === 'invalid') return protectedResult('sqlitepreview_validated_marker_invalid');
  if (intent.state === 'invalid') return protectedResult('sqlitepreview_intent_invalid');
  if (validated.state === 'ok' && !expectedMarkers(validated.markers)) {
    return protectedResult('sqlitepreview_validated_marker_mismatch');
  }
  if (intent.state === 'ok' && !expectedMarkers(intent.markers)) {
    return protectedResult('sqlitepreview_intent_mismatch');
  }
  if (
    validated.state === 'ok' &&
    intent.state === 'ok' &&
    !markersEqual(validated.markers, intent.markers)
  ) {
    return protectedResult('sqlitepreview_marker_conflict');
  }

  if (validated.state === 'ok' && presence === 'absent') {
    return protectedResult('sqlitepreview_validated_database_missing');
  }

  if (validated.state === 'absent' && intent.state === 'absent' && presence === 'absent') {
    return createFresh(deps);
  }

  if (presence === 'absent' && intent.state === 'ok') {
    return resumeCreation(deps, intent.markers, 'resumed');
  }

  if (presence === 'absent') {
    return protectedResult('sqlitepreview_database_absent');
  }

  let db: OpeningsSqlDatabase | null = null;
  try {
    db = await deps.openDatabase();
    if (validated.state === 'absent' && intent.state === 'ok') {
      const tables = await db.getAll<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      );
      if (!tables.length) {
        await db.close();
        db = null;
        return resumeCreation(deps, intent.markers, 'resumed');
      }
    }

    const expected =
      validated.state === 'ok'
        ? validated.markers
        : intent.state === 'ok'
          ? intent.markers
          : null;
    if (!expected) {
      await db.close();
      return protectedResult('sqlitepreview_unmarked_database');
    }
    const verified = await verifyOpened(db, expected, {
      requireEmpty: validated.state !== 'ok',
    });
    await db.close();
    db = null;

    if (validated.state === 'ok' && validated.markers.schema === SQLITE_PREVIEW_SCHEMA_V1) {
      await deps.fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, markerJson(verified.identity));
    }
    if (validated.state !== 'ok') {
      await deps.faults?.beforeValidatedMarker?.();
      await deps.fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, markerJson(verified.identity));
      if (intent.state === 'ok') await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
      return okResult(intent.state === 'ok' ? 'resumed' : 'reopened', verified.identity, verified.empty);
    }
    if (intent.state === 'ok') {
      const intentComparable = { ...intent.markers, schema: verified.identity.schema };
      if (!markersEqual(intentComparable, verified.identity)) {
        return protectedResult('sqlitepreview_intent_mismatch');
      }
      await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
    }
    return okResult('reopened', verified.identity, verified.empty);
  } catch (error) {
    if (db) await db.close().catch(() => {});
    return protectedResult(sqlitePreviewCode(error));
  }
}

async function createFresh(deps: GuestSpaceDeps): Promise<GuestSpaceResult> {
  if (!deps.createSpaceId) return protectedResult('sqlitepreview_uuid_unavailable');
  let spaceId: string;
  try {
    spaceId = await deps.createSpaceId();
  } catch {
    return protectedResult('sqlitepreview_uuid_unavailable');
  }
  if (!spaceId) return protectedResult('sqlitepreview_uuid_unavailable');
  const markers = newMarkers(spaceId);
  await deps.fs.writeText(SQLITE_PREVIEW_INTENT_FILE, markerJson(markers));
  return resumeCreation(deps, markers, 'created');
}

async function resumeCreation(
  deps: GuestSpaceDeps,
  markers: SqlitePreviewMarkers,
  status: 'created' | 'resumed',
): Promise<GuestSpaceResult> {
  let db: OpeningsSqlDatabase | null = null;
  try {
    db = await deps.openDatabase();
    const tables = await db.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    if (!tables.length) {
      await createNativeBlank(db, markers, deps.faults);
    } else {
      const existing = await readNativeIdentity(db);
      if (!markersEqual(existing, markers)) {
        throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
      }
      await assertEmptyGuest(db);
    }
    await db.close();
    db = null;

    db = await deps.openDatabase();
    const verified = await verifyOpened(db, markers, { requireEmpty: true });
    await db.close();
    db = null;

    await deps.faults?.beforeValidatedMarker?.();
    await deps.fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, markerJson(verified.identity));
    await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
    return okResult(status, verified.identity, verified.empty);
  } catch (error) {
    if (db) await db.close().catch(() => {});
    return protectedResult(sqlitePreviewCode(error));
  }
}
