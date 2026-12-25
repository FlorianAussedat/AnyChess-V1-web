/**
 * Serialized owner transitions for SQLite Essai.
 * A transition writes an intent before closing the previous owner file.
 * Interruption never deletes either file and never opens a mixed owner.
 * A logout that cannot reopen the guest space stays protected.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_OWNER } from './constants.ts';
import {
  authenticateLocalAccount,
  ensureAccountDirectorySchema,
  findLocalAccountByEmail,
  readAccountCreation,
  readAccountCreationPhaseForOwner,
  readAccountFilePhase,
  readSessionRow,
  registerLocalAccountWithCreation,
  writeAccountCreation,
  writeAccountFilePhase,
  writeSessionRow,
  type LocalAccount,
} from './accountDirectory.ts';
import { adoptGuestDatabaseIntoAccount, createAccountSpace, openAccountSpace } from './accountSpace.ts';
import { databaseNameForOwner } from './ownerFiles.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { readNativeIdentity } from './schemaGuard.ts';

export type AccountTransitionFaults = {
  afterIntent?: () => Promise<void> | void;
  afterClose?: () => Promise<void> | void;
  afterOpen?: () => Promise<void> | void;
  afterRegister?: () => Promise<void> | void;
  afterFile?: () => Promise<void> | void;
};

export type AccountSessionDeps = {
  sessionDb: OpeningsSqlDatabase;
  openOwnerDatabase: (owner: string) => Promise<OpeningsSqlDatabase>;
  closeOwnerDatabase: () => Promise<void>;
  databaseExists: (owner: string) => Promise<boolean>;
  copyGuestFileToAccount: (owner: string) => Promise<void>;
  createSpaceId: () => Promise<string>;
  /** Close previous-owner access as soon as the durable intention is written. */
  sealOwnerAccess?: () => Promise<void>;
  /** Remove only an incomplete account file. Never the guest source. */
  removeIncompleteAccountFile?: (owner: string) => Promise<void>;
};

let chain: Promise<void> = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function protectedGuestResult(reason: string): GuestSpaceResult {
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

async function publishOpen(
  deps: AccountSessionDeps,
  owner: string,
  space: GuestSpaceResult,
  epoch: number,
): Promise<void> {
  await writeSessionRow(deps.sessionDb, {
    owner,
    spaceId: space.spaceId,
    generation: space.generation,
    databaseName: databaseNameForOwner(owner),
    epoch,
    state: 'open',
    intentFrom: null,
    intentTo: null,
    intentPhase: null,
  });
}

async function publishProtected(
  deps: AccountSessionDeps,
  current: { owner: string; spaceId: string | null; generation: string | null; epoch: number; intentFrom: string | null; intentTo: string | null },
  reason: string,
): Promise<GuestSpaceResult> {
  await writeSessionRow(deps.sessionDb, {
    owner: current.intentTo ?? SQLITE_PREVIEW_OWNER,
    spaceId: null,
    generation: null,
    databaseName: databaseNameForOwner(current.intentTo ?? SQLITE_PREVIEW_OWNER),
    epoch: current.epoch + 1,
    state: 'protected',
    intentFrom: current.intentFrom,
    intentTo: current.intentTo,
    intentPhase: reason,
  });
  return protectedGuestResult(reason);
}

export async function readActiveOwnerSession(deps: AccountSessionDeps) {
  await ensureAccountDirectorySchema(deps.sessionDb);
  return readSessionRow(deps.sessionDb);
}

async function openOwner(deps: AccountSessionDeps, owner: string): Promise<GuestSpaceResult> {
  const db = await deps.openOwnerDatabase(owner);
  if (owner === SQLITE_PREVIEW_OWNER) {
    const identity = await readNativeIdentity(db, SQLITE_PREVIEW_OWNER);
    return {
      status: 'reopened',
      spaceId: identity.spaceId,
      owner: identity.owner,
      origin: identity.origin,
      generation: identity.generation,
      reason: null,
      empty: false,
    };
  }
  return openAccountSpace(db, owner);
}

async function switchOwnerUnlocked(
  deps: AccountSessionDeps,
  nextOwner: string,
  faults?: AccountTransitionFaults,
): Promise<GuestSpaceResult> {
  await ensureAccountDirectorySchema(deps.sessionDb);
  const current = await readSessionRow(deps.sessionDb);
  if (current?.state === 'transitioning') throw new Error('sqlitepreview_transition_in_progress');
  if (current?.state === 'protected' && nextOwner !== SQLITE_PREVIEW_OWNER) {
    // Explicit sign-in after a protected logout is allowed. Silent reopen is not.
  }
  const from = current?.owner ?? SQLITE_PREVIEW_OWNER;
  const epoch = current?.epoch ?? 0;
  if (from === nextOwner && current?.state === 'open') return openOwner(deps, nextOwner);
  await writeSessionRow(deps.sessionDb, {
    owner: from,
    spaceId: current?.spaceId ?? null,
    generation: current?.generation ?? null,
    databaseName: databaseNameForOwner(from),
    epoch,
    state: 'transitioning',
    intentFrom: from,
    intentTo: nextOwner,
    intentPhase: 'intent',
  });
  await deps.sealOwnerAccess?.();
  await faults?.afterIntent?.();
  await deps.closeOwnerDatabase();
  await writeSessionRow(deps.sessionDb, {
    owner: from,
    spaceId: current?.spaceId ?? null,
    generation: current?.generation ?? null,
    databaseName: databaseNameForOwner(from),
    epoch,
    state: 'transitioning',
    intentFrom: from,
    intentTo: nextOwner,
    intentPhase: 'closed',
  });
  await faults?.afterClose?.();
  let opened: GuestSpaceResult;
  try {
    opened = await openOwner(deps, nextOwner);
  } catch (error) {
    await deps.closeOwnerDatabase();
    if (nextOwner === SQLITE_PREVIEW_OWNER) {
      return publishProtected(
        deps,
        {
          owner: from,
          spaceId: current?.spaceId ?? null,
          generation: current?.generation ?? null,
          epoch,
          intentFrom: from,
          intentTo: nextOwner,
        },
        error instanceof Error ? error.message : 'sqlitepreview_logout_guest_unavailable',
      );
    }
    throw error;
  }
  await faults?.afterOpen?.();
  await publishOpen(deps, nextOwner, opened, epoch + 1);
  return opened;
}

export async function switchSqlitePreviewOwner(
  deps: AccountSessionDeps,
  nextOwner: string,
  faults?: AccountTransitionFaults,
): Promise<GuestSpaceResult> {
  return serialize(() => switchOwnerUnlocked(deps, nextOwner, faults));
}

export async function resumeSqlitePreviewOwnerTransition(deps: AccountSessionDeps): Promise<GuestSpaceResult | null> {
  return serialize(async () => {
    await ensureAccountDirectorySchema(deps.sessionDb);
    const current = await readSessionRow(deps.sessionDb);
    if (!current) return null;
    if (current.state === 'protected') {
      return protectedGuestResult(current.intentPhase ?? 'sqlitepreview_logout_guest_unavailable');
    }
    if (current.state !== 'transitioning') return null;
    const target = current.intentTo;
    const source = current.intentFrom ?? SQLITE_PREVIEW_OWNER;
    if (!target) throw new Error('sqlitepreview_transition_unknown');
    try {
      await deps.closeOwnerDatabase();
      const opened = await openOwner(deps, target);
      await publishOpen(deps, target, opened, current.epoch + 1);
      return opened;
    } catch (error) {
      await deps.closeOwnerDatabase();
      if (target === SQLITE_PREVIEW_OWNER) {
        return publishProtected(
          deps,
          current,
          error instanceof Error ? error.message : 'sqlitepreview_logout_guest_unavailable',
        );
      }
      const restored = await openOwner(deps, source);
      await publishOpen(deps, source, restored, current.epoch + 1);
      return restored;
    }
  });
}

async function validatePreparedAccount(deps: AccountSessionDeps, ownerId: string): Promise<void> {
  const db = await deps.openOwnerDatabase(ownerId);
  try {
    await openAccountSpace(db, ownerId);
  } finally {
    await deps.closeOwnerDatabase();
  }
}

async function discardIncompleteAccountFile(deps: AccountSessionDeps, ownerId: string): Promise<void> {
  if (ownerId === SQLITE_PREVIEW_OWNER) throw new Error('sqlitepreview_refuse_guest_delete');
  await deps.removeIncompleteAccountFile?.(ownerId);
}

async function accountCreationIsIncomplete(deps: AccountSessionDeps, ownerId: string): Promise<boolean> {
  const phase = await readAccountFilePhase(deps.sessionDb, ownerId);
  if (phase === 'creating') return true;
  if (phase === 'ready') return false;
  return (await readAccountCreationPhaseForOwner(deps.sessionDb, ownerId)) === 'started';
}

async function finishAccountFile(
  deps: AccountSessionDeps,
  ownerId: string,
  adoptGuest: boolean,
): Promise<void> {
  const exists = await deps.databaseExists(ownerId);
  if (exists) {
    try {
      await validatePreparedAccount(deps, ownerId);
      await writeAccountFilePhase(deps.sessionDb, ownerId, 'ready');
      return;
    } catch (error) {
      if (!(await accountCreationIsIncomplete(deps, ownerId))) throw error;
      if (adoptGuest) {
        const db = await deps.openOwnerDatabase(ownerId);
        try {
          await adoptGuestDatabaseIntoAccount(db, ownerId);
          await openAccountSpace(db, ownerId);
          await deps.closeOwnerDatabase();
          await writeAccountFilePhase(deps.sessionDb, ownerId, 'ready');
          return;
        } catch {
          await deps.closeOwnerDatabase();
          await discardIncompleteAccountFile(deps, ownerId);
        }
      } else {
        await discardIncompleteAccountFile(deps, ownerId);
      }
    }
  } else if ((await readAccountFilePhase(deps.sessionDb, ownerId)) === 'ready') {
    throw new Error('sqlitepreview_account_file_missing');
  }
  await writeAccountFilePhase(deps.sessionDb, ownerId, 'creating');
  if (adoptGuest) {
    await deps.copyGuestFileToAccount(ownerId);
    const db = await deps.openOwnerDatabase(ownerId);
    try {
      try {
        await readNativeIdentity(db, ownerId);
      } catch {
        await adoptGuestDatabaseIntoAccount(db, ownerId);
      }
      await openAccountSpace(db, ownerId);
    } catch (error) {
      await deps.closeOwnerDatabase();
      await discardIncompleteAccountFile(deps, ownerId);
      throw error;
    }
    await deps.closeOwnerDatabase();
    await validatePreparedAccount(deps, ownerId);
    await writeAccountFilePhase(deps.sessionDb, ownerId, 'ready');
    return;
  }
  const db = await deps.openOwnerDatabase(ownerId);
  try {
    await createAccountSpace(db, ownerId, await deps.createSpaceId());
    await openAccountSpace(db, ownerId);
  } catch (error) {
    await deps.closeOwnerDatabase();
    await discardIncompleteAccountFile(deps, ownerId);
    throw error;
  }
  await deps.closeOwnerDatabase();
  await validatePreparedAccount(deps, ownerId);
  await writeAccountFilePhase(deps.sessionDb, ownerId, 'ready');
}

export async function createSqlitePreviewAccount(
  deps: AccountSessionDeps,
  input: { email: string; password: string; adoptGuest: boolean },
  faults?: AccountTransitionFaults,
): Promise<{ account: LocalAccount; space: GuestSpaceResult }> {
  return serialize(async () => {
    await ensureAccountDirectorySchema(deps.sessionDb);
    const existing = await findLocalAccountByEmail(deps.sessionDb, input.email);
    const pending = await readAccountCreation(deps.sessionDb, input.email);
    let account: LocalAccount;
    if (existing) {
      account = await authenticateLocalAccount(deps.sessionDb, input.email, input.password);
      const creation = pending;
      if (creation?.phase === 'done') throw new Error('sqlitepreview_account_exists');
      if (creation && creation.ownerId !== account.ownerId) throw new Error('sqlitepreview_creation_owner_mismatch');
      if (creation && creation.adoptGuest !== input.adoptGuest) throw new Error('sqlitepreview_creation_adopt_mismatch');
      if (!creation) {
        await writeAccountCreation(deps.sessionDb, {
          email: account.email,
          ownerId: account.ownerId,
          adoptGuest: input.adoptGuest,
          phase: 'started',
        });
      }
    } else if (pending && pending.phase !== 'done') {
      if (pending.adoptGuest !== input.adoptGuest) throw new Error('sqlitepreview_creation_adopt_mismatch');
      account = await registerLocalAccountWithCreation(
        deps.sessionDb,
        input.email,
        input.password,
        input.adoptGuest,
        pending.ownerId,
      );
    } else {
      account = await registerLocalAccountWithCreation(
        deps.sessionDb,
        input.email,
        input.password,
        input.adoptGuest,
      );
    }
    await faults?.afterRegister?.();
    await finishAccountFile(deps, account.ownerId, input.adoptGuest);
    await writeAccountCreation(deps.sessionDb, {
      email: account.email,
      ownerId: account.ownerId,
      adoptGuest: input.adoptGuest,
      phase: 'filed',
    });
    await faults?.afterFile?.();
    const space = await switchOwnerUnlocked(deps, account.ownerId, faults);
    await writeAccountCreation(deps.sessionDb, {
      email: account.email,
      ownerId: account.ownerId,
      adoptGuest: input.adoptGuest,
      phase: 'done',
    });
    return { account, space };
  });
}

export async function signInSqlitePreviewAccount(
  deps: AccountSessionDeps,
  email: string,
  password: string,
  faults?: AccountTransitionFaults,
): Promise<{ account: LocalAccount; space: GuestSpaceResult }> {
  return serialize(async () => {
    await ensureAccountDirectorySchema(deps.sessionDb);
    const account = await authenticateLocalAccount(deps.sessionDb, email, password);
    if (!(await deps.databaseExists(account.ownerId))) throw new Error('sqlitepreview_account_file_missing');
    const space = await switchOwnerUnlocked(deps, account.ownerId, faults);
    return { account, space };
  });
}

export async function signOutSqlitePreviewAccount(
  deps: AccountSessionDeps,
  faults?: AccountTransitionFaults,
): Promise<GuestSpaceResult> {
  return switchSqlitePreviewOwner(deps, SQLITE_PREVIEW_OWNER, faults);
}

/**
 * Open the local file for a Supabase user. No password is stored on the device.
 * Guest data is copied only when the caller asks for that adoption.
 */
export async function openRemoteSqlitePreviewAccount(
  deps: AccountSessionDeps,
  ownerId: string,
  adoptGuest = false,
  faults?: AccountTransitionFaults,
): Promise<GuestSpaceResult> {
  return serialize(async () => {
    await ensureAccountDirectorySchema(deps.sessionDb);
    const current = await readSessionRow(deps.sessionDb);
    if (current?.state === 'open' && current.owner === ownerId && (await deps.databaseExists(ownerId))) {
      return openOwner(deps, ownerId);
    }
    await finishAccountFile(deps, ownerId, adoptGuest);
    return switchOwnerUnlocked(deps, ownerId, faults);
  });
}

export function guestDatabaseFileName(): string {
  return SQLITE_PREVIEW_DB_NAME;
}
