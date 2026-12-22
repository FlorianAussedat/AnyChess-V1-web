/**
 * Serialized owner transitions for SQLite Essai.
 * A transition writes an intent before closing the previous owner file.
 * Interruption never deletes either file and never opens a mixed owner.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_DB_NAME, SQLITE_PREVIEW_OWNER } from './constants.ts';
import {
  authenticateLocalAccount,
  ensureAccountDirectorySchema,
  readSessionRow,
  registerLocalAccount,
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
};

export type AccountSessionDeps = {
  sessionDb: OpeningsSqlDatabase;
  openOwnerDatabase: (owner: string) => Promise<OpeningsSqlDatabase>;
  closeOwnerDatabase: () => Promise<void>;
  databaseExists: (owner: string) => Promise<boolean>;
  copyGuestFileToAccount: (owner: string) => Promise<void>;
  createSpaceId: () => Promise<string>;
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

async function publishOpen(
  deps: AccountSessionDeps,
  owner: string,
  space: GuestSpaceResult,
  epoch: number,
): Promise<void> {
  await writeSessionRow(deps.sessionDb, {
    owner,
    spaceId: space.spaceId,
    databaseName: databaseNameForOwner(owner),
    epoch,
    state: 'open',
    intentFrom: null,
    intentTo: null,
    intentPhase: null,
  });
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
  const from = current?.owner ?? SQLITE_PREVIEW_OWNER;
  const epoch = current?.epoch ?? 0;
  if (from === nextOwner && current?.state === 'open') return openOwner(deps, nextOwner);
  await writeSessionRow(deps.sessionDb, {
    owner: from,
    spaceId: current?.spaceId ?? null,
    databaseName: databaseNameForOwner(from),
    epoch,
    state: 'transitioning',
    intentFrom: from,
    intentTo: nextOwner,
    intentPhase: 'intent',
  });
  await faults?.afterIntent?.();
  await deps.closeOwnerDatabase();
  await writeSessionRow(deps.sessionDb, {
    owner: from,
    spaceId: current?.spaceId ?? null,
    databaseName: databaseNameForOwner(from),
    epoch,
    state: 'transitioning',
    intentFrom: from,
    intentTo: nextOwner,
    intentPhase: 'closed',
  });
  await faults?.afterClose?.();
  const opened = await openOwner(deps, nextOwner);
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
    if (!current || current.state !== 'transitioning') return null;
    const target = current.intentTo;
    const source = current.intentFrom ?? SQLITE_PREVIEW_OWNER;
    if (!target) throw new Error('sqlitepreview_transition_unknown');
    try {
      await deps.closeOwnerDatabase();
      const opened = await openOwner(deps, target);
      await publishOpen(deps, target, opened, current.epoch + 1);
      return opened;
    } catch {
      await deps.closeOwnerDatabase();
      const restored = await openOwner(deps, source);
      await publishOpen(deps, source, restored, current.epoch + 1);
      return restored;
    }
  });
}

export async function createSqlitePreviewAccount(
  deps: AccountSessionDeps,
  input: { email: string; password: string; adoptGuest: boolean },
  faults?: AccountTransitionFaults,
): Promise<{ account: LocalAccount; space: GuestSpaceResult }> {
  return serialize(async () => {
    await ensureAccountDirectorySchema(deps.sessionDb);
    const account = await registerLocalAccount(deps.sessionDb, input.email, input.password);
    if (await deps.databaseExists(account.ownerId)) throw new Error('sqlitepreview_account_file_exists');
    if (input.adoptGuest) {
      await deps.copyGuestFileToAccount(account.ownerId);
      const db = await deps.openOwnerDatabase(account.ownerId);
      await adoptGuestDatabaseIntoAccount(db, account.ownerId);
      await deps.closeOwnerDatabase();
    } else {
      const db = await deps.openOwnerDatabase(account.ownerId);
      await createAccountSpace(db, account.ownerId, await deps.createSpaceId());
      await deps.closeOwnerDatabase();
    }
    const space = await switchOwnerUnlocked(deps, account.ownerId, faults);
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

export function guestDatabaseFileName(): string {
  return SQLITE_PREVIEW_DB_NAME;
}
