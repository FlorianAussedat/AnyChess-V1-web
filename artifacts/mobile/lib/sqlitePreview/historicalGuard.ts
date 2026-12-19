import {
  SQLITE_PREVIEW_DB_NAME,
  SQLITE_PREVIEW_FORBIDDEN_DB_NAMES,
} from './constants.ts';
import { SqlitePreviewError } from './errors.ts';

const forbidden = new Set<string>(SQLITE_PREVIEW_FORBIDDEN_DB_NAMES);

/** Refuse any historical or laboratory database name before opening. */
export function assertSqlitePreviewDatabaseName(name: string): void {
  if (forbidden.has(name) || name !== SQLITE_PREVIEW_DB_NAME) {
    throw new SqlitePreviewError('sqlitepreview_historical_path_refused');
  }
}

export function isForbiddenSqlitePreviewPath(name: string): boolean {
  return forbidden.has(name) || /RKStorage|asyncstorage|anychess_openings/i.test(name);
}
