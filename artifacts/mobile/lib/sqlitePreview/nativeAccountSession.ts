/**
 * Native SQLite account session for AnyChess Preview and AnyChess Dev.
 * Local fictional accounts stay available to retained tests.
 * Product sign-in binds the SQLite owner to the Supabase user id.
 * Business sync and cloud backup stay closed.
 */
import { SQLITE_PREVIEW_OWNER, SQLITE_PREVIEW_SESSION_DB_NAME } from './constants.ts';
import {
  createSqlitePreviewAccount,
  readActiveOwnerSession,
  resumeSqlitePreviewOwnerTransition,
  openRemoteSqlitePreviewAccount,
  signInSqlitePreviewAccount,
  signOutSqlitePreviewAccount,
  type AccountSessionDeps,
} from './accountSession.ts';
import { databaseNameForOwner } from './ownerFiles.ts';
import {
  admitSqlitePreviewSpace,
  admittedGuestSpace,
  beginSqlitePreviewOwnerTransition,
  bindSqlitePreviewDatabaseOpener,
  closeSharedGuestDatabase,
  endSqlitePreviewOwnerTransition,
} from './guestAccess.ts';
import { publishGuestProductReload } from './guestProductReload.ts';
import { openAccountSpace } from './accountSpace.ts';
import {
  openNativeSqlitePreviewCoordinatorDatabase,
  openNativeSqlitePreviewNamedDatabase,
  removeIncompleteAccountDatabase,
  statNativeSqlitePreviewFile,
} from './nativeRuntime.ts';
import { createNativeSpaceId } from './nativeRuntime.ts';
import { reloadGuestStoresAfterOwnerChange } from './reloadGuestStoresAfterRestore.ts';
import { readLocalAccountEmail, readSessionRow, writeSessionRow } from './accountDirectory.ts';
import { bindGuestProductStorage } from './bindGuestProductStorage.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { inspectNativeIdentity, readNativeIdentity } from './schemaGuard.ts';
import { ownerIdFromSupabaseUser } from './remoteOwner.ts';

let sessionDb: Awaited<ReturnType<typeof openNativeSqlitePreviewCoordinatorDatabase>> | null = null;
let coordinatorDb: Awaited<ReturnType<typeof openNativeSqlitePreviewCoordinatorDatabase>> | null = null;

async function closeCoordinatorDatabase(): Promise<void> {
  const db = coordinatorDb;
  coordinatorDb = null;
  if (db) await db.close();
}

async function nativeSessionDb() {
  if (!sessionDb) sessionDb = await openNativeSqlitePreviewCoordinatorDatabase(SQLITE_PREVIEW_SESSION_DB_NAME);
  return sessionDb;
}

async function nativeDeps(): Promise<AccountSessionDeps> {
  const db = await nativeSessionDb();
  return {
    sessionDb: db,
    async openOwnerDatabase(owner) {
      await closeCoordinatorDatabase();
      const { resumeNativeOwnerRestoreBeforeOpen } = await import('./sqliteCloudBackupResume.ts');
      await resumeNativeOwnerRestoreBeforeOpen(owner);
      coordinatorDb = await openNativeSqlitePreviewCoordinatorDatabase(databaseNameForOwner(owner));
      return coordinatorDb;
    },
    async sealOwnerAccess() {
      await beginSqlitePreviewOwnerTransition();
      await closeCoordinatorDatabase();
    },
    async closeOwnerDatabase() {
      await beginSqlitePreviewOwnerTransition();
      await closeCoordinatorDatabase();
    },
    async removeIncompleteAccountFile(owner) {
      await removeIncompleteAccountDatabase(databaseNameForOwner(owner));
    },
    async databaseExists(owner) {
      return (await statNativeSqlitePreviewFile(databaseNameForOwner(owner))).presence === 'present';
    },
    async copyGuestFileToAccount(owner) {
      await copyNativeGuestFileToAccount(owner);
    },
    createSpaceId: async () => `acctspace-${(await createNativeSpaceId()).replace(/^guest-/, '')}`,
  };
}

/** Copy the guest file into an account file. Both connections close on every failure. */
export async function copyNativeGuestFileToAccount(owner: string): Promise<void> {
  const live = await openNativeSqlitePreviewCoordinatorDatabase(databaseNameForOwner(SQLITE_PREVIEW_OWNER));
  let dest: { closeAsync(): Promise<void> } | null = null;
  try {
    const { loadNativeSqlitePreviewSqlite } = await import('./nativeExpo.ts');
    const sqlite = await loadNativeSqlitePreviewSqlite();
    dest = await sqlite.openDatabaseAsync(databaseNameForOwner(owner), { useNewConnection: true });
    const { ExpoSqlDatabase } = await import('../openingsSqlite/ExpoSqlDatabase.ts');
    if (!(live instanceof ExpoSqlDatabase)) throw new Error('sqlitepreview_backup_online_unavailable');
    await live.backupInto(dest as never);
  } finally {
    if (dest) await dest.closeAsync().catch(() => undefined);
    await live.close();
  }
}

export async function admitNativeSqlitePreviewOwnerForTests(owner: string): Promise<GuestSpaceResult> {
  return admitOwner(owner);
}

async function admitOwner(owner: string): Promise<GuestSpaceResult> {
  bindSqlitePreviewDatabaseOpener(() => openNativeSqlitePreviewNamedDatabase(databaseNameForOwner(owner)));
  const db = await openNativeSqlitePreviewCoordinatorDatabase(databaseNameForOwner(owner));
  const space = await (async () => {
    try {
      if (owner === SQLITE_PREVIEW_OWNER) {
        const identity = await readNativeIdentity(db, SQLITE_PREVIEW_OWNER);
        return {
          status: 'reopened' as const,
          spaceId: identity.spaceId,
          owner: identity.owner,
          origin: identity.origin,
          generation: identity.generation,
          reason: null,
          empty: false,
        };
      }
      return await openAccountSpace(db, owner);
    } finally {
      await db.close();
    }
  })();
  admitSqlitePreviewSpace(space);
  return space;
}

async function afterOwnerChange(space: GuestSpaceResult): Promise<GuestSpaceResult> {
  await closeSharedGuestDatabase();
  await closeCoordinatorDatabase();
  if (space.status === 'protected' || !space.owner) {
    admitSqlitePreviewSpace(space);
    endSqlitePreviewOwnerTransition();
    publishGuestProductReload();
    return space;
  }
  await admitOwner(space.owner);
  endSqlitePreviewOwnerTransition();
  await bindGuestProductStorage({ force: true });
  await reloadGuestStoresAfterOwnerChange();
  return space;
}

function protectedSpace(reason: string): GuestSpaceResult {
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

export async function readNativeSignedInEmail(): Promise<string | null> {
  const session = await readActiveOwnerSession(await nativeDeps());
  if (!session?.owner || session.owner === SQLITE_PREVIEW_OWNER) return null;
  return readLocalAccountEmail(await nativeSessionDb(), session.owner);
}

export async function bootNativeAccountSession(): Promise<void> {
  const deps = await nativeDeps();
  try {
    await resumeSqlitePreviewOwnerTransition(deps);
  } finally {
    endSqlitePreviewOwnerTransition();
  }
}

export async function readBootAccountSession(): Promise<{
  owner: string | null;
  spaceId: string | null;
  generation: string | null;
  status: 'open' | 'protected';
} | null> {
  const session = await readActiveOwnerSession(await nativeDeps());
  if (!session) return null;
  if (session.state === 'protected') {
    return { owner: session.owner, spaceId: session.spaceId, generation: session.generation, status: 'protected' };
  }
  return { owner: session.owner, spaceId: session.spaceId, generation: session.generation, status: 'open' };
}

export async function readBootAccountSpace(): Promise<GuestSpaceResult | null> {
  const session = await readActiveOwnerSession(await nativeDeps());
  if (session?.state === 'protected') {
    const space = protectedSpace(session.intentPhase ?? 'sqlitepreview_logout_guest_unavailable');
    admitSqlitePreviewSpace(space);
    return space;
  }
  if (!session?.owner || session.owner === SQLITE_PREVIEW_OWNER) return null;
  return admitOwner(session.owner);
}

export async function createNativeSqlitePreviewAccount(input: {
  email: string;
  password: string;
  adoptGuest: boolean;
}) {
  try {
    const created = await createSqlitePreviewAccount(await nativeDeps(), input);
    await afterOwnerChange(created.space);
    return created;
  } finally {
    endSqlitePreviewOwnerTransition();
  }
}

export async function signInNativeSqlitePreviewAccount(email: string, password: string) {
  try {
    const signed = await signInSqlitePreviewAccount(await nativeDeps(), email, password);
    await afterOwnerChange(signed.space);
    return signed;
  } finally {
    endSqlitePreviewOwnerTransition();
  }
}

let remoteAdmission: Promise<GuestSpaceResult> | null = null;

export function remoteAccountAdmissionInFlight(): boolean {
  return remoteAdmission != null;
}

/** Bind the local SQLite owner to a Supabase user. Same user id, same owner, on Dev and Preview. */
export async function admitNativeRemoteAccount(userId: string): Promise<GuestSpaceResult> {
  const owner = ownerIdFromSupabaseUser(userId);
  const current = admittedGuestSpace();
  if (current?.status !== 'protected' && current?.owner === owner && current.spaceId) return current;
  if (remoteAdmission) return remoteAdmission;
  remoteAdmission = (async () => {
    try {
      const space = await openRemoteSqlitePreviewAccount(await nativeDeps(), owner, false);
      return await afterOwnerChange(space);
    } finally {
      endSqlitePreviewOwnerTransition();
      remoteAdmission = null;
    }
  })();
  return remoteAdmission;
}

/**
 * After a verified cloud restore, the account file carries the backup space id.
 * The session row is updated only when that file still belongs to the same owner.
 */
export async function adoptRestoredNativeAccountSpace(owner: string, spaceId: string): Promise<void> {
  const db = await nativeSessionDb();
  const current = await readSessionRow(db);
  if (!current || current.owner !== owner || current.state !== 'open') {
    throw new Error('sqlite_cloud_restore_identity_mismatch');
  }
  const account = await openNativeSqlitePreviewCoordinatorDatabase(databaseNameForOwner(owner));
  try {
    const identity = await inspectNativeIdentity(account, owner);
    if (identity.spaceId !== spaceId) throw new Error('sqlite_cloud_restore_identity_mismatch');
    await writeSessionRow(db, {
      ...current,
      spaceId: identity.spaceId,
      generation: identity.generation,
    });
  } finally {
    await account.close();
  }
}

/** After a confirmed remote deletion, drop only that account file. Guest data stays. */
export async function purgeNativeRemoteAccount(userId: string): Promise<void> {
  const owner = ownerIdFromSupabaseUser(userId);
  const current = admittedGuestSpace();
  if (current?.owner === owner) await signOutNativeSqlitePreviewAccount();
  await removeIncompleteAccountDatabase(databaseNameForOwner(owner));
  const native = await import('./nativeBackupRuntime.ts');
  const { clearPurgedSyncReconcile } = await import('./sync/restore.ts');
  await clearPurgedSyncReconcile(
    native.createNativeGenerationBackupRuntime(),
    await native.nativeOwnerBackupRoot(owner),
    await native.nativeOwnerDatabasePath(owner),
  );
}

export async function reconcileNativeAuthOwner(userId: string | null): Promise<void> {
  if (userId) {
    await admitNativeRemoteAccount(userId);
    return;
  }
  const current = admittedGuestSpace();
  if (current?.owner && current.owner !== SQLITE_PREVIEW_OWNER) {
    await signOutNativeSqlitePreviewAccount();
  }
}

export async function signOutNativeSqlitePreviewAccount() {
  try {
    const space = await signOutSqlitePreviewAccount(await nativeDeps());
    if (space.status === 'protected' || !space.spaceId) {
      admitSqlitePreviewSpace(space.status === 'protected' ? space : protectedSpace(space.reason ?? 'sqlitepreview_logout_guest_unavailable'));
      publishGuestProductReload();
      return space.status === 'protected' ? space : protectedSpace(space.reason ?? 'sqlitepreview_logout_guest_unavailable');
    }
    endSqlitePreviewOwnerTransition();
    const { bootSqlitePreviewGuest } = await import('./boot.ts');
    bindSqlitePreviewDatabaseOpener(() => openNativeSqlitePreviewNamedDatabase(databaseNameForOwner(SQLITE_PREVIEW_OWNER)));
    await closeSharedGuestDatabase();
    await closeCoordinatorDatabase();
    let guest: GuestSpaceResult;
    try {
      guest = await bootSqlitePreviewGuest();
    } catch (error) {
      guest = protectedSpace(error instanceof Error ? error.message : 'sqlitepreview_logout_guest_unavailable');
    }
    if (guest.status === 'protected' || !guest.spaceId) {
      const protectedResult = guest.status === 'protected' ? guest : protectedSpace(guest.reason ?? 'sqlitepreview_logout_guest_unavailable');
      admitSqlitePreviewSpace(protectedResult);
      endSqlitePreviewOwnerTransition();
      publishGuestProductReload();
      return protectedResult;
    }
    admitSqlitePreviewSpace(guest);
    endSqlitePreviewOwnerTransition();
    await bindGuestProductStorage({ force: true });
    await reloadGuestStoresAfterOwnerChange();
    return space;
  } finally {
    endSqlitePreviewOwnerTransition();
  }
}
