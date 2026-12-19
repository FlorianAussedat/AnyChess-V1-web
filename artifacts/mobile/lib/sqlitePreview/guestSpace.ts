import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { ensureOpeningsSchema } from '../openingsSqlite/openingsCorpus.ts';
import {
  OPENINGS_ENGINE_META_KEY,
  OPENINGS_ENGINE_META_VALUE,
} from '../openingsSqlite/schema.ts';
import { ensureGameLibrarySchema } from '../gameLibrary/sqlite/ensureGameLibrarySchema.ts';
import {
  GAME_LIBRARY_BACKEND_ASYNC,
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_VERSION,
} from '../gameLibrary/sqlite/schema.ts';
import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_INTENT_FILE,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
  SQLITE_PREVIEW_VALIDATED_FILE,
} from './constants.ts';
import { SqlitePreviewError, sqlitePreviewCode } from './errors.ts';
import {
  parseMarker,
  type SqlitePreviewFs,
  type SqlitePreviewMarkers,
} from './filesystem.ts';
import { assertSqlitePreviewDatabaseName } from './historicalGuard.ts';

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
  databasePresent: () => Promise<boolean>;
  openDatabase: () => Promise<OpeningsSqlDatabase>;
  createSpaceId?: () => string;
  faults?: GuestSpaceFaults;
};

const EMPTY_TABLES = [
  'folders',
  'files',
  'sync_deleted',
  'kv_docs',
  'game_folders',
  'games',
  'game_sources',
  'game_annotations',
  'game_deleted_entities',
  'migration_operations',
] as const;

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

async function readMeta(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

async function upsertMeta(db: OpeningsSqlDatabase, key: string, value: string): Promise<void> {
  const existing = await readMeta(db, key);
  if (existing == null) {
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', [key, value]);
  } else if (existing !== value) {
    throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
  }
}

async function countRows(db: OpeningsSqlDatabase, table: string): Promise<number> {
  const row = await db.getFirst<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row?.n ?? 0);
}

async function assertEmptyGuest(db: OpeningsSqlDatabase): Promise<void> {
  for (const table of EMPTY_TABLES) {
    if ((await countRows(db, table)) !== 0) {
      throw new SqlitePreviewError('sqlitepreview_unexpected_user_data');
    }
  }
  const fixture = await readMeta(db, 'fixture.02c');
  if (fixture != null) throw new SqlitePreviewError('sqlitepreview_fixture_refused');
}

async function readNativeIdentity(db: OpeningsSqlDatabase): Promise<SqlitePreviewMarkers> {
  const version = await db.getFirst<{ user_version: number }>('PRAGMA user_version');
  if (version?.user_version !== 0) throw new SqlitePreviewError('sqlite_unknown_version');
  const foreignKeys = await db.getFirst<{ foreign_keys: number }>('PRAGMA foreign_keys');
  if (foreignKeys?.foreign_keys !== 1) throw new SqlitePreviewError('sqlite_foreign_keys');

  const engine = await readMeta(db, OPENINGS_ENGINE_META_KEY);
  if (engine !== OPENINGS_ENGINE_META_VALUE) throw new SqlitePreviewError('sqlite_unknown_engine');

  const librarySchema = await readMeta(db, GAME_LIBRARY_SCHEMA_META_KEY);
  if (librarySchema == null) throw new SqlitePreviewError('library_schema_incomplete');
  if (!/^(0|[1-9][0-9]*)$/.test(librarySchema)) {
    throw new SqlitePreviewError('library_schema_invalid');
  }
  if (Number(librarySchema) > GAME_LIBRARY_SCHEMA_VERSION) {
    throw new SqlitePreviewError('library_schema_future');
  }
  if (librarySchema !== String(GAME_LIBRARY_SCHEMA_VERSION)) {
    throw new SqlitePreviewError('library_schema_invalid');
  }

  const backend = await readMeta(db, GAME_LIBRARY_BACKEND_META_KEY);
  if (backend !== GAME_LIBRARY_BACKEND_ASYNC && backend !== 'sqlite_v1') {
    throw new SqlitePreviewError('library_backend_unknown');
  }

  const markers: SqlitePreviewMarkers = {
    origin: (await readMeta(db, SQLITE_PREVIEW_META.origin)) ?? '',
    spaceId: (await readMeta(db, SQLITE_PREVIEW_META.spaceId)) ?? '',
    owner: (await readMeta(db, SQLITE_PREVIEW_META.owner)) ?? '',
    generation: (await readMeta(db, SQLITE_PREVIEW_META.generation)) ?? '',
    schema: (await readMeta(db, SQLITE_PREVIEW_META.schema)) ?? '',
  };
  if (markers.origin !== SQLITE_PREVIEW_ORIGIN) {
    throw new SqlitePreviewError('sqlitepreview_unrecognized_database');
  }
  if (markers.owner !== SQLITE_PREVIEW_OWNER) {
    throw new SqlitePreviewError('sqlitepreview_unexpected_owner');
  }
  if (markers.schema !== SQLITE_PREVIEW_SCHEMA) {
    throw new SqlitePreviewError(
      markers.schema && Number(markers.schema) > Number(SQLITE_PREVIEW_SCHEMA)
        ? 'sqlitepreview_schema_future'
        : 'sqlitepreview_schema_unknown',
    );
  }
  if (!markers.spaceId || markers.generation !== SQLITE_PREVIEW_GENERATION) {
    throw new SqlitePreviewError('sqlitepreview_identity_incoherent');
  }
  return markers;
}

async function stampNativeOrigin(db: OpeningsSqlDatabase, markers: SqlitePreviewMarkers): Promise<void> {
  await upsertMeta(db, SQLITE_PREVIEW_META.origin, markers.origin);
  await upsertMeta(db, SQLITE_PREVIEW_META.spaceId, markers.spaceId);
  await upsertMeta(db, SQLITE_PREVIEW_META.owner, markers.owner);
  await upsertMeta(db, SQLITE_PREVIEW_META.generation, markers.generation);
  await upsertMeta(db, SQLITE_PREVIEW_META.schema, markers.schema);
}

async function createNativeBlank(
  db: OpeningsSqlDatabase,
  markers: SqlitePreviewMarkers,
  faults?: GuestSpaceFaults,
): Promise<void> {
  await db.withTransaction(async (tx) => {
    await ensureOpeningsSchema(tx);
    await ensureGameLibrarySchema(tx);
    await stampNativeOrigin(tx, markers);
    await assertEmptyGuest(tx);
    await faults?.beforeCommit?.();
  });
  await faults?.afterCommit?.();
}

async function verifyOpened(
  db: OpeningsSqlDatabase,
  expectedSpaceId?: string | null,
): Promise<SqlitePreviewMarkers> {
  const identity = await readNativeIdentity(db);
  if (expectedSpaceId && identity.spaceId !== expectedSpaceId) {
    throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
  }
  await assertEmptyGuest(db);
  return identity;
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
): GuestSpaceResult {
  return {
    status,
    spaceId: markers.spaceId,
    owner: markers.owner,
    origin: markers.origin,
    generation: markers.generation,
    reason: null,
    empty: true,
  };
}

/**
 * Create or reopen the blank guest SQLite space.
 * A missing file after a validated creation is protection, never a fresh start.
 * Failures never delete the database and never fall back to historical storage.
 */
export async function openOrCreateGuestSpace(deps: GuestSpaceDeps): Promise<GuestSpaceResult> {
  const databaseName = deps.databaseName ?? SQLITE_PREVIEW_DB_NAME;
  assertSqlitePreviewDatabaseName(databaseName);

  const validatedRaw = await deps.fs.readText(SQLITE_PREVIEW_VALIDATED_FILE);
  const intentRaw = await deps.fs.readText(SQLITE_PREVIEW_INTENT_FILE);
  const validated = parseMarker(validatedRaw);
  const intent = parseMarker(intentRaw);
  if (validatedRaw && !validated) return protectedResult('sqlitepreview_validated_marker_invalid');
  if (intentRaw && !intent) return protectedResult('sqlitepreview_intent_invalid');

  const present = await deps.databasePresent();

  if (validated && !present) {
    return protectedResult('sqlitepreview_validated_database_missing');
  }

  if (!validated && !intent && !present) {
    return createFresh(deps);
  }

  if (!present && intent) {
    return resumeCreation(deps, intent, 'resumed');
  }

  if (!present) {
    return protectedResult('sqlitepreview_database_absent');
  }

  let db: OpeningsSqlDatabase | null = null;
  try {
    db = await deps.openDatabase();
    if (!validated && intent) {
      const tables = await db.getAll<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      );
      if (!tables.length) {
        await db.close();
        db = null;
        return resumeCreation(deps, intent, 'resumed');
      }
      const origin = await readMeta(db, SQLITE_PREVIEW_META.origin).catch(() => null);
      if (origin == null) {
        await db.close();
        db = null;
        return protectedResult('sqlitepreview_interrupted_unrecognized');
      }
    }

    const identity = await verifyOpened(db, validated?.spaceId ?? intent?.spaceId ?? null);
    if (validated && validated.spaceId !== identity.spaceId) {
      throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
    }
    await db.close();
    db = null;

    if (!validated) {
      await deps.faults?.beforeValidatedMarker?.();
      await deps.fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, markerJson(identity));
      if (intent) await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
      return okResult(intent ? 'resumed' : 'reopened', identity);
    }
    if (intent) await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
    return okResult('reopened', identity);
  } catch (error) {
    if (db) await db.close().catch(() => {});
    return protectedResult(sqlitePreviewCode(error));
  }
}

async function createFresh(deps: GuestSpaceDeps): Promise<GuestSpaceResult> {
  const spaceId = deps.createSpaceId?.() ?? `guest-${crypto.randomUUID()}`;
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
      if (existing.spaceId !== markers.spaceId) {
        throw new SqlitePreviewError('sqlitepreview_identity_mismatch');
      }
      await assertEmptyGuest(db);
    }
    await db.close();
    db = null;

    db = await deps.openDatabase();
    const verified = await verifyOpened(db, markers.spaceId);
    await db.close();
    db = null;

    await deps.faults?.beforeValidatedMarker?.();
    await deps.fs.writeText(SQLITE_PREVIEW_VALIDATED_FILE, markerJson(verified));
    await deps.fs.removeSidecar(SQLITE_PREVIEW_INTENT_FILE);
    return okResult(status, verified);
  } catch (error) {
    if (db) await db.close().catch(() => {});
    return protectedResult(sqlitePreviewCode(error));
  }
}
