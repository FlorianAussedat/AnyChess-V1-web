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

const DIAGNOSTIC_TIMEOUT_MS = 2000;

const UNKNOWN: SqlitePreviewFileStat = {
  present: false,
  bytes: null,
  readable: false,
  presence: 'unknown',
};

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('sqlitepreview_diagnostic_timeout')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * File-level diagnostic. Does not open SQLite, create a database, create a
 * directory, or read rows. Safe when normal startup is blocked.
 */
export async function readSqlitePreviewDiagnostic(input: {
  fs: SqlitePreviewFs;
  statDatabaseFile: (name: string) => Promise<SqlitePreviewFileStat>;
  timeoutMs?: number;
}): Promise<SqlitePreviewDiagnostic> {
  const timeoutMs = input.timeoutMs ?? DIAGNOSTIC_TIMEOUT_MS;
  const database = await withTimeout(input.statDatabaseFile(SQLITE_PREVIEW_DB_NAME), timeoutMs);
  const wal = await withTimeout(input.statDatabaseFile(`${SQLITE_PREVIEW_DB_NAME}-wal`), timeoutMs);
  const shm = await withTimeout(input.statDatabaseFile(`${SQLITE_PREVIEW_DB_NAME}-shm`), timeoutMs);
  const journal = await withTimeout(
    input.statDatabaseFile(`${SQLITE_PREVIEW_DB_NAME}-journal`),
    timeoutMs,
  );
  const intent = await withTimeout(input.fs.stat(SQLITE_PREVIEW_INTENT_FILE), timeoutMs);
  const validated = await withTimeout(input.fs.stat(SQLITE_PREVIEW_VALIDATED_FILE), timeoutMs);
  return {
    engine: 'sqlite-preview',
    databaseName: SQLITE_PREVIEW_DB_NAME,
    database,
    wal,
    shm,
    journal,
    intentPresent: intent.presence === 'present',
    validatedPresent: validated.presence === 'present',
    openedBusinessConnection: false,
    note: 'File sizes only. No personal content, no schema repair, no historical storage.',
  };
}

export function unknownSqlitePreviewDiagnostic(): SqlitePreviewDiagnostic {
  return {
    engine: 'sqlite-preview',
    databaseName: SQLITE_PREVIEW_DB_NAME,
    database: UNKNOWN,
    wal: UNKNOWN,
    shm: UNKNOWN,
    journal: UNKNOWN,
    intentPresent: false,
    validatedPresent: false,
    openedBusinessConnection: false,
    note: 'Diagnostic timed out or storage was unreadable. No file was created.',
  };
}

export function formatSqlitePreviewDiagnostic(report: SqlitePreviewDiagnostic): string {
  const size = (stat: SqlitePreviewFileStat) =>
    stat.presence === 'unknown' || !stat.readable
      ? 'unreadable'
      : stat.presence === 'present'
        ? String(stat.bytes ?? 'unknown')
        : 'absent';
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
