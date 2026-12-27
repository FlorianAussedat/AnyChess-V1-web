/**
 * Additive migration from product schema 1 to schema 2.
 * A failed migration rolls back. It never replaces the database with an empty file.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import {
  SQLITE_PREVIEW_SCHEMA_V1,
  SQLITE_PREVIEW_SCHEMA_V2,
  SYNC_FOUNDATION_SQL,
  SYNC_FOUNDATION_TABLES,
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
} from './schema.ts';
import { syncAppIdFromEnv } from './appId.ts';

export type SyncMigrationFaults = {
  beforeCommit?: () => Promise<void> | void;
  failWith?: Error;
};

let faults: SyncMigrationFaults | null = null;

export function setSyncMigrationFaultsForTests(next: SyncMigrationFaults | null): void {
  faults = next;
}

async function readMeta(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

async function columnNames(db: OpeningsSqlDatabase, table: string): Promise<Set<string>> {
  const rows = await db.getAll<{ name: string }>(`PRAGMA table_info(${table})`);
  return new Set(rows.map((row) => row.name));
}

function newInstallId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `install-${uuid}`;
  return `install-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function stampSyncMeta(db: OpeningsSqlDatabase): Promise<void> {
  const appId = syncAppIdFromEnv();
  const existingApp = await db.getFirst<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [SYNC_META_APP_ID],
  );
  if (!existingApp) {
    await db.run('INSERT INTO sync_meta (key, value) VALUES (?, ?)', [SYNC_META_APP_ID, appId]);
  } else if (existingApp.value !== appId) {
    throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  }
  const install = await db.getFirst<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [SYNC_META_INSTALL_ID],
  );
  if (!install) {
    await db.run('INSERT INTO sync_meta (key, value) VALUES (?, ?)', [SYNC_META_INSTALL_ID, newInstallId()]);
  }
  const armed = await db.getFirst<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [SYNC_META_ARMED],
  );
  if (!armed) {
    await db.run('INSERT INTO sync_meta (key, value) VALUES (?, ?)', [SYNC_META_ARMED, '0']);
  }
  const seq = await db.getFirst<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?',
    [SYNC_META_NEXT_SEQ],
  );
  if (!seq) {
    await db.run('INSERT INTO sync_meta (key, value) VALUES (?, ?)', [SYNC_META_NEXT_SEQ, '1']);
  }
}

async function ensureAnnotationRevision(db: OpeningsSqlDatabase): Promise<void> {
  const columns = await columnNames(db, 'game_annotations');
  if (!columns.has('revision')) {
    await db.run('ALTER TABLE game_annotations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  }
}

async function foundationComplete(db: OpeningsSqlDatabase): Promise<boolean> {
  const tables = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const names = new Set(tables.map((row) => row.name));
  if (!SYNC_FOUNDATION_TABLES.every((name) => names.has(name))) return false;
  const columns = await columnNames(db, 'game_annotations');
  return columns.has('revision');
}

/** Install schema 2 objects on a database that already has the schema 1 business tables. */
export async function migrateSqlitePreviewSchema(db: OpeningsSqlDatabase): Promise<'unchanged' | 'migrated'> {
  const schema = await readMeta(db, SQLITE_PREVIEW_META.schema);
  if (schema == null) return 'unchanged';
  if (schema !== SQLITE_PREVIEW_SCHEMA_V1 && schema !== SQLITE_PREVIEW_SCHEMA_V2) {
    throw new SqlitePreviewError(
      Number(schema) > Number(SQLITE_PREVIEW_SCHEMA_V2)
        ? 'sqlitepreview_schema_future'
        : 'sqlitepreview_schema_unknown',
    );
  }
  if (schema === SQLITE_PREVIEW_SCHEMA_V2 && (await foundationComplete(db))) {
    await stampSyncMeta(db);
    return 'unchanged';
  }
  try {
    await db.withTransaction(async (tx) => {
      if (faults?.failWith) throw faults.failWith;
      await ensureAnnotationRevision(tx);
      await tx.exec(SYNC_FOUNDATION_SQL);
      await stampSyncMeta(tx);
      await tx.run('UPDATE meta SET value = ? WHERE key = ?', [
        SQLITE_PREVIEW_SCHEMA_V2,
        SQLITE_PREVIEW_META.schema,
      ]);
      const written = await readMeta(tx, SQLITE_PREVIEW_META.schema);
      if (written !== SQLITE_PREVIEW_SCHEMA_V2) {
        throw new SqlitePreviewError('sqlitepreview_schema_unknown');
      }
      if (!(await foundationComplete(tx))) {
        throw new SqlitePreviewError('sqlite_schema_incomplete');
      }
      await faults?.beforeCommit?.();
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/full|disk|quota|ENOSPC/i.test(message)) {
      throw new SqlitePreviewError('sqlitepreview_storage_full');
    }
    throw error;
  }
  return 'migrated';
}

/** Fresh databases are created directly at schema 2. */
export async function installSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await ensureAnnotationRevision(db);
  await db.exec(SYNC_FOUNDATION_SQL);
  await stampSyncMeta(db);
}
