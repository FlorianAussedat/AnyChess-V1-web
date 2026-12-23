import {
  SQLITE_PREVIEW_ACCOUNT_DB_PREFIX,
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_FORBIDDEN_DB_NAMES,
  SQLITE_PREVIEW_SESSION_DB_NAME,
} from './constants.ts';
import { SqlitePreviewError } from './errors.ts';

const forbidden = new Set<string>(SQLITE_PREVIEW_FORBIDDEN_DB_NAMES);

/** Refuse any historical or laboratory database name before opening. */
export function assertSqlitePreviewDatabaseName(name: string): void {
  const accountName =
    name.startsWith(SQLITE_PREVIEW_ACCOUNT_DB_PREFIX) &&
    name.endsWith('.db') &&
    /^sqlitepreview-account-[a-z0-9-]+\.db$/.test(name);
  if (forbidden.has(name) || (name !== SQLITE_PREVIEW_DB_NAME && name !== SQLITE_PREVIEW_SESSION_DB_NAME && !accountName)) {
    throw new SqlitePreviewError('sqlitepreview_historical_path_refused');
  }
}

export function isForbiddenSqlitePreviewPath(name: string): boolean {
  return forbidden.has(name) || /RKStorage|asyncstorage|anychess_openings/i.test(name);
}
