import { SQLITE_PREVIEW_OWNER, SQLITE_PREVIEW_VALIDATED_FILE } from './constants.ts';
import { openOrCreateGuestSpace, type GuestSpaceResult } from './guestSpace.ts';
import { parseMarker } from './filesystem.ts';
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
import { SqlitePreviewError } from './errors.ts';

let bootFlight: Promise<GuestSpaceResult> | null = null;

async function guestResumeIdentity(session: {
  owner: string | null;
  spaceId: string | null;
  generation: string | null;
} | null): Promise<{ owner: string; spaceId: string; generation: string } | null> {
  if (session?.owner === SQLITE_PREVIEW_OWNER && session.spaceId && session.generation) {
    return { owner: SQLITE_PREVIEW_OWNER, spaceId: session.spaceId, generation: session.generation };
  }
  const fs = await createNativeSqlitePreviewFs({ createDirectory: false });
  const marker = parseMarker(await fs.readText(SQLITE_PREVIEW_VALIDATED_FILE));
  if (!marker) return null;
  if (marker.owner !== SQLITE_PREVIEW_OWNER || !marker.spaceId || !marker.generation) {
    throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
  }
  return { owner: marker.owner, spaceId: marker.spaceId, generation: marker.generation };
}

async function bootOnce(): Promise<GuestSpaceResult> {
  const { bootNativeAccountSession, readBootAccountSession, readBootAccountSpace } = await import(
    './nativeAccountSession.ts'
  );
  await bootNativeAccountSession();
  const session = await readBootAccountSession();
  const { resumeSqlitePreviewBackupState, resumeSqlitePreviewOwnerBackupState } = await import(
    './nativeBackupRuntime.ts'
  );
  if (session?.status === 'protected') {
    return {
      status: 'protected',
      spaceId: null,
      owner: null,
      origin: null,
      generation: null,
      reason: 'sqlitepreview_logout_guest_unavailable',
      empty: false,
    };
  }
  if (session?.owner && session.owner !== SQLITE_PREVIEW_OWNER) {
    if (!session.spaceId || !session.generation) {
      throw new SqlitePreviewError('sqlitepreview_restore_identity_mismatch');
    }
    const { resumeSqliteCloudRestoreState } = await import('./sqliteCloudBackupResume.ts');
    const restoredSpaceId = await resumeSqliteCloudRestoreState({
      owner: session.owner,
      spaceId: session.spaceId,
      generation: session.generation,
    });
    const spaceId = restoredSpaceId ?? session.spaceId;
    await resumeSqlitePreviewOwnerBackupState({
      owner: session.owner,
      spaceId,
      generation: session.generation,
    });
    await resumeSqlitePreviewBackupState(await guestResumeIdentity(session));
    const { resumeSyncReconcileJournal } = await import('./sync/restore.ts');
    const { nativeOwnerDatabasePath } = await import('./nativeBackupRuntime.ts');
    await resumeSyncReconcileJournal(await nativeOwnerDatabasePath(session.owner));
    const accountSpace = await readBootAccountSpace();
    if (accountSpace) return accountSpace;
  }
  const guestIdentity = await guestResumeIdentity(session);
  await resumeSqlitePreviewBackupState(guestIdentity);
  const { resumeSyncReconcileJournal } = await import('./sync/restore.ts');
  const { nativeGuestDatabasePath } = await import('./nativeBackupRuntime.ts');
  await resumeSyncReconcileJournal(await nativeGuestDatabasePath());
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
