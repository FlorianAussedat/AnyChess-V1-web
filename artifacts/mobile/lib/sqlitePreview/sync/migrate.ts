/**
 * Additive migration from product schema 1 to schema 2.
 * A failed migration rolls back. It never replaces the database with an empty file.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { randomBackupHex } from '../backupDigest.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import {
  SQLITE_PREVIEW_SCHEMA_V1,
  SQLITE_PREVIEW_SCHEMA_V2,
  SYNC_FOUNDATION_COLUMNS,
  SYNC_FOUNDATION_INDEXES,
  SYNC_FOUNDATION_SQL,
  SYNC_FOUNDATION_TABLES,
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
  SYNC_OUTBOX_STATUSES,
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

export async function readSyncMeta(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM sync_meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function writeSyncMeta(db: OpeningsSqlDatabase, key: string, value: string): Promise<void> {
  await db.run(
    `INSERT INTO sync_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

async function columnNames(db: OpeningsSqlDatabase, table: string): Promise<Set<string>> {
  const rows = await db.getAll<{ name: string }>(`PRAGMA table_info(${table})`);
  return new Set(rows.map((row) => row.name));
}

export async function newInstallId(): Promise<string> {
  return `install-${await randomBackupHex(16)}`;
}

export function storageFailure(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (/database or disk is full|disk is full|SQLITE_FULL|ENOSPC|quota/i.test(message)) {
    return new SqlitePreviewError('sqlitepreview_storage_full');
  }
  return error;
}

async function stampSyncMeta(db: OpeningsSqlDatabase): Promise<void> {
  const appId = syncAppIdFromEnv();
  const existingApp = await readSyncMeta(db, SYNC_META_APP_ID);
  if (existingApp == null) await writeSyncMeta(db, SYNC_META_APP_ID, appId);
  else if (existingApp !== appId) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  if ((await readSyncMeta(db, SYNC_META_INSTALL_ID)) == null) {
    await writeSyncMeta(db, SYNC_META_INSTALL_ID, await newInstallId());
  }
  if ((await readSyncMeta(db, SYNC_META_ARMED)) == null) await writeSyncMeta(db, SYNC_META_ARMED, '0');
  if ((await readSyncMeta(db, SYNC_META_NEXT_SEQ)) == null) await writeSyncMeta(db, SYNC_META_NEXT_SEQ, '1');
}

async function ensureAnnotationRevision(db: OpeningsSqlDatabase): Promise<void> {
  const columns = await columnNames(db, 'game_annotations');
  if (!columns.has('revision')) {
    await db.run('ALTER TABLE game_annotations ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  }
}

async function foundationComplete(db: OpeningsSqlDatabase): Promise<boolean> {
  const objects = await db.getAll<{ type: string; name: string }>(
    "SELECT type, name FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'",
  );
  const tables = new Set(objects.filter((row) => row.type === 'table').map((row) => row.name));
  const indexes = new Set(objects.filter((row) => row.type === 'index').map((row) => row.name));
  if (!SYNC_FOUNDATION_TABLES.every((name) => tables.has(name))) return false;
  if (!SYNC_FOUNDATION_INDEXES.every((name) => indexes.has(name))) return false;
  const columns = await columnNames(db, 'game_annotations');
  return columns.has('revision');
}

/** Refuse a sync foundation that belongs to another owner or application, or is malformed. */
export async function assertSyncFoundationScope(db: OpeningsSqlDatabase, owner: string): Promise<void> {
  for (const table of SYNC_FOUNDATION_TABLES) {
    const columns = await columnNames(db, table);
    for (const column of SYNC_FOUNDATION_COLUMNS[table]) {
      if (!columns.has(column)) throw new SqlitePreviewError('sqlitepreview_schema_column_missing');
    }
  }
  const appId = await readSyncMeta(db, SYNC_META_APP_ID);
  if (appId !== syncAppIdFromEnv()) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  if (!(await readSyncMeta(db, SYNC_META_INSTALL_ID))) throw new SqlitePreviewError('sqlitepreview_sync_install_missing');
  const armed = await readSyncMeta(db, SYNC_META_ARMED);
  if (armed !== '0' && armed !== '1') throw new SqlitePreviewError('sqlitepreview_sync_meta_invalid');
  const next = Number(await readSyncMeta(db, SYNC_META_NEXT_SEQ));
  if (!Number.isSafeInteger(next) || next < 1) throw new SqlitePreviewError('sqlitepreview_sync_seq_invalid');
  for (const table of SYNC_FOUNDATION_TABLES) {
    if (table === 'sync_meta') continue;
    const foreign = await db.getFirst<{ n: number }>(
      `SELECT 1 AS n FROM ${table} WHERE owner_id != ? OR app_id != ? LIMIT 1`,
      [owner, appId],
    );
    if (foreign) throw new SqlitePreviewError('sqlitepreview_sync_foreign_rows');
  }
  const unproven = await db.getFirst<{ n: number }>(
    `SELECT 1 AS n FROM sync_outbox
     WHERE (status = 'acked' AND ack_proof IS NOT ('ack:' || op_id || ':' || digest))
        OR (status != 'acked' AND ack_proof IS NOT NULL) LIMIT 1`,
  );
  if (unproven) throw new SqlitePreviewError('sqlitepreview_sync_ack_unproven');
  const statuses = await db.getAll<{ status: string }>('SELECT DISTINCT status FROM sync_outbox');
  for (const { status } of statuses) {
    if (!(SYNC_OUTBOX_STATUSES as readonly string[]).includes(status)) {
      throw new SqlitePreviewError('sqlitepreview_sync_status_invalid');
    }
  }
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
    throw storageFailure(error);
  }
  return 'migrated';
}

/** Fresh databases are created directly at schema 2. */
export async function installSyncFoundation(db: OpeningsSqlDatabase): Promise<void> {
  await ensureAnnotationRevision(db);
  await db.exec(SYNC_FOUNDATION_SQL);
  await stampSyncMeta(db);
}

/** A copied guest file starts the account with no guest sync history or identity. */
export async function resetSyncFoundationForNewOwner(db: OpeningsSqlDatabase): Promise<void> {
  for (const table of SYNC_FOUNDATION_TABLES) await db.run(`DELETE FROM ${table}`);
  await stampSyncMeta(db);
}
