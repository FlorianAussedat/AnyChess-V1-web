import { openOrCreateGuestSpace, type GuestSpaceResult } from './guestSpace.ts';
import {
  createNativeSpaceId,
  createNativeSqlitePreviewFs,
  nativeSqlitePreviewDatabasePresence,
  nativeSqlitePreviewSidecarPresence,
  openNativeSqlitePreviewDatabase,
  statNativeSqlitePreviewFile,
} from './nativeRuntime.ts';
import {
  readSqlitePreviewDiagnostic,
  unknownSqlitePreviewDiagnostic,
  type SqlitePreviewDiagnostic,
} from './diagnostic.ts';

let bootFlight: Promise<GuestSpaceResult> | null = null;

async function bootOnce(): Promise<GuestSpaceResult> {
  const { resumeSqlitePreviewBackupState } = await import('./nativeBackupRuntime.ts');
  await resumeSqlitePreviewBackupState();
  const { bootNativeAccountSession, readBootAccountSpace } = await import('./nativeAccountSession.ts');
  await bootNativeAccountSession();
  const accountSpace = await readBootAccountSpace();
  if (accountSpace) {
    const { resumeSqlitePreviewOwnerBackupState } = await import('./nativeBackupRuntime.ts');
    await resumeSqlitePreviewOwnerBackupState(accountSpace.owner ?? 'guest');
    return accountSpace;
  }
  const fs = await createNativeSqlitePreviewFs({ createDirectory: true });
  return openOrCreateGuestSpace({
    fs,
    databasePresence: nativeSqlitePreviewDatabasePresence,
    sidecarPresence: nativeSqlitePreviewSidecarPresence,
    openDatabase: openNativeSqlitePreviewDatabase,
    createSpaceId: createNativeSpaceId,
  });
}

/** One in-flight native initialization. Concurrent callers share the same result. */
export function bootSqlitePreviewGuest(): Promise<GuestSpaceResult> {
  if (!bootFlight) {
    bootFlight = bootOnce().finally(() => {
      bootFlight = null;
    });
  }
  return bootFlight;
}

export async function diagnoseSqlitePreviewFiles(): Promise<SqlitePreviewDiagnostic> {
  try {
    const fs = await createNativeSqlitePreviewFs({ createDirectory: false });
    return await readSqlitePreviewDiagnostic({
      fs,
      statDatabaseFile: statNativeSqlitePreviewFile,
    });
  } catch {
    return unknownSqlitePreviewDiagnostic();
  }
}
