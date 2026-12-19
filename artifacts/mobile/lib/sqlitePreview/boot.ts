import { openOrCreateGuestSpace, type GuestSpaceResult } from './guestSpace.ts';
import {
  createNativeSqlitePreviewFs,
  nativeSqlitePreviewDatabasePresent,
  openNativeSqlitePreviewDatabase,
  statNativeSqlitePreviewFile,
} from './nativeRuntime.ts';
import { readSqlitePreviewDiagnostic, type SqlitePreviewDiagnostic } from './diagnostic.ts';

export async function bootSqlitePreviewGuest(): Promise<GuestSpaceResult> {
  const fs = await createNativeSqlitePreviewFs();
  return openOrCreateGuestSpace({
    fs,
    databasePresent: nativeSqlitePreviewDatabasePresent,
    openDatabase: openNativeSqlitePreviewDatabase,
  });
}

export async function diagnoseSqlitePreviewFiles(): Promise<SqlitePreviewDiagnostic> {
  const fs = await createNativeSqlitePreviewFs();
  return readSqlitePreviewDiagnostic({
    fs,
    statDatabaseFile: statNativeSqlitePreviewFile,
  });
}
