import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_INTENT_FILE,
  SQLITE_PREVIEW_VALIDATED_FILE,
} from './constants.ts';
import type { SqlitePreviewFileStat, SqlitePreviewFs } from './filesystem.ts';

export type SqlitePreviewDiagnostic = {
  engine: 'sqlite-preview';
  databaseName: string;
  database: SqlitePreviewFileStat;
  wal: SqlitePreviewFileStat;
  shm: SqlitePreviewFileStat;
  journal: SqlitePreviewFileStat;
  intentPresent: boolean;
  validatedPresent: boolean;
  openedBusinessConnection: false;
  note: string;
};

async function statBeside(
  statFile: (name: string) => Promise<SqlitePreviewFileStat>,
  name: string,
): Promise<SqlitePreviewFileStat> {
  return statFile(name);
}

/**
 * File-level diagnostic. Does not open SQLite, create a database, or read rows.
 * Safe when normal startup is blocked.
 */
export async function readSqlitePreviewDiagnostic(input: {
  fs: SqlitePreviewFs;
  statDatabaseFile: (name: string) => Promise<SqlitePreviewFileStat>;
}): Promise<SqlitePreviewDiagnostic> {
  const database = await statBeside(input.statDatabaseFile, SQLITE_PREVIEW_DB_NAME);
  return {
    engine: 'sqlite-preview',
    databaseName: SQLITE_PREVIEW_DB_NAME,
    database,
    wal: await statBeside(input.statDatabaseFile, `${SQLITE_PREVIEW_DB_NAME}-wal`),
    shm: await statBeside(input.statDatabaseFile, `${SQLITE_PREVIEW_DB_NAME}-shm`),
    journal: await statBeside(input.statDatabaseFile, `${SQLITE_PREVIEW_DB_NAME}-journal`),
    intentPresent: (await input.fs.stat(SQLITE_PREVIEW_INTENT_FILE)).present,
    validatedPresent: (await input.fs.stat(SQLITE_PREVIEW_VALIDATED_FILE)).present,
    openedBusinessConnection: false,
    note: 'File sizes only. No personal content, no schema repair, no historical storage.',
  };
}

export function formatSqlitePreviewDiagnostic(report: SqlitePreviewDiagnostic): string {
  const size = (stat: SqlitePreviewFileStat) =>
    !stat.readable ? 'unreadable' : stat.present ? String(stat.bytes ?? 'unknown') : 'absent';
  return [
    `engine=${report.engine}`,
    `db=${size(report.database)}`,
    `wal=${size(report.wal)}`,
    `shm=${size(report.shm)}`,
    `journal=${size(report.journal)}`,
    `intent=${report.intentPresent ? 'present' : 'absent'}`,
    `validated=${report.validatedPresent ? 'present' : 'absent'}`,
    'business_connection=closed',
  ].join(' · ');
}
