/**
 * Common SQLite access for the admitted SQLite Essai owner space.
 * Library rows, openings rows, and business documents all go through this layer.
 * Every operation stays on the owner session captured when it starts.
 * A closed session handle cannot be reused by the next owner.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { bootSqlitePreviewGuest } from './boot.ts';
import { SqlitePreviewError } from './errors.ts';
import { ensureGuestLibrary } from './guestLibrary.ts';
import { writeSyntheticGuestBusiness } from './guestBusiness.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { openNativeSqlitePreviewDatabase } from './nativeRuntime.ts';
import { resetPrivateDataScopeForTests } from '../privateDataScope.ts';
import {
  assertSessionLease,
  captureSessionLease,
  publishSessionLease,
  resetSessionLeaseForTests,
  sessionLeaseMatches,
  type SessionLease,
} from './sessionLease.ts';
import {
  attachOwnerSessionConnection,
  bindOwnerSessionHandle,
  closeOwnerSession,
  liveOwnerSession,
  publishOwnerSession,
  requireActiveOwnerSession,
  resetOwnerSessionForTests,
  type OwnerSessionContext,
  runInOwnerSession,
  sealOwnerSession,
} from './ownerSessionContext.ts';

export type GuestDatabaseOpener = () => Promise<OpeningsSqlDatabase>;

let admitted: GuestSpaceResult | null = null;
let opener: GuestDatabaseOpener = openNativeSqlitePreviewDatabase;
let flight: Promise<void> = Promise.resolve();
let shared: OpeningsSqlDatabase | null = null;
let sharedContextId: number | null = null;
let opens = 0;
let restoreHold = false;
/** New business operations are refused as soon as close starts, before the restore hold. */
let ownerCloseAdmissionClosed = false;
let ownerCloseFlushDepth = 0;
/** Incremented when a close barrier starts. Operations admitted before that stay drainable. */
let closeGeneration = 0;
let restoreEntryWaiters: Array<() => void> = [];
let connectionEpoch = 0;
let acquisitions = 0;
let acquisitionIdle: Promise<void> = Promise.resolve();
let releaseAcquisitionIdle: (() => void) | null = null;
let acquireChain: Promise<void> = Promise.resolve();
let transitionOpen = false;

export function guestDatabaseOpenCount(): number {
  return opens;
}

function resetAccessState(): void {
  admitted = null;
  shared = null;
  sharedContextId = null;
  opens = 0;
  restoreHold = false;
  ownerCloseAdmissionClosed = false;
  ownerCloseFlushDepth = 0;
  closeGeneration = 0;
  restoreEntryWaiters = [];
  connectionEpoch = 0;
  acquisitions = 0;
  acquisitionIdle = Promise.resolve();
  releaseAcquisitionIdle = null;
  acquireChain = Promise.resolve();
  transitionOpen = false;
  resetSessionLeaseForTests();
  resetOwnerSessionForTests();
  resetPrivateDataScopeForTests();
}

export function setGuestDatabaseOpenerForTests(next: GuestDatabaseOpener | null): void {
  opener = next ?? openNativeSqlitePreviewDatabase;
  resetAccessState();
}

export async function closeGuestDatabaseForTests(): Promise<void> {
  await closeSharedGuestDatabase();
}

/** Close every handle that belongs to the live owner session. */
export async function closeSharedGuestDatabase(): Promise<void> {
  const db = shared;
  shared = null;
  sharedContextId = null;
  const context = liveOwnerSession();
  if (context) context.connection = null;
  if (db) await db.close();
}

export function guestRestoreInProgress(): boolean {
  return restoreHold;
}

export function guestOwnerCloseAdmissionClosed(): boolean {
  return ownerCloseAdmissionClosed;
}

export function guestOwnerCloseFlushActive(): boolean {
  return ownerCloseFlushDepth > 0;
}

export async function runOwnerCloseFlush<T>(work: () => Promise<T>): Promise<T> {
  ownerCloseFlushDepth += 1;
  try {
    return await work();
  } finally {
    ownerCloseFlushDepth = Math.max(0, ownerCloseFlushDepth - 1);
  }
}

function closeOwnerBusinessAdmission(): void {
  if (ownerCloseAdmissionClosed) return;
  ownerCloseAdmissionClosed = true;
  closeGeneration += 1;
}

function reopenOwnerBusinessAdmission(): void {
  if (restoreHold) return;
  ownerCloseAdmissionClosed = false;
}

/** Generation captured by a storage call that started before the close barrier. */
export function guestCloseGeneration(): number {
  return closeGeneration;
}

function admittedBeforeClose(startedGeneration: number): boolean {
  return (ownerCloseAdmissionClosed || restoreHold) && startedGeneration + 1 === closeGeneration;
}

function closeBarrierActive(): boolean {
  return ownerCloseAdmissionClosed || restoreHold;
}

/** Resolves when restore has actually entered the hold, not after a delay. */
export function waitForGuestRestoreEntry(): Promise<void> {
  if (restoreHold) return Promise.resolve();
  return new Promise((resolve) => {
    restoreEntryWaiters.push(resolve);
  });
}

function assertGuestDatabaseAvailable(): void {
  if (closeBarrierActive() && !guestOwnerCloseFlushActive()) {
    throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
  }
}

function beginAcquisition(): void {
  if (acquisitions === 0) {
    acquisitionIdle = new Promise((resolve) => {
      releaseAcquisitionIdle = resolve;
    });
  }
  acquisitions += 1;
}

function endAcquisition(): void {
  acquisitions = Math.max(0, acquisitions - 1);
  if (acquisitions === 0) {
    releaseAcquisitionIdle?.();
    releaseAcquisitionIdle = null;
    acquisitionIdle = Promise.resolve();
  }
}

async function discardHandle(db: OpeningsSqlDatabase): Promise<void> {
  await db.close().catch(() => undefined);
}

function staleConnection(): never {
  throw new SqlitePreviewError('sqlitepreview_stale_session');
}

function operationContext(context?: OwnerSessionContext): OwnerSessionContext {
  const session = context ?? requireActiveOwnerSession();
  if (session.lifecycle !== 'active') staleConnection();
  return session;
}

/** Bind the process lease to an admitted space. A new owner or space opens a new session. */
function syncLeaseFromAdmission(space: GuestSpaceResult | null): void {
  if (!space?.owner || space.status === 'protected' || !space.spaceId) {
    if (space?.status === 'protected') {
      closeOwnerSession('protected');
    }
    return;
  }
  const current = captureSessionLease();
  const sameOwner = current.owner === space.owner && (current.spaceId == null || current.spaceId === space.spaceId);
  const live = liveOwnerSession();
  if (sameOwner && live && live.lifecycle === 'active' && live.owner === space.owner && live.spaceId === space.spaceId) {
    if (current.spaceId == null && space.spaceId) {
      publishSessionLease({ owner: space.owner, epoch: current.epoch, spaceId: space.spaceId });
    }
    return;
  }
  const epoch = current.epoch + 1;
  publishSessionLease({
    owner: space.owner,
    epoch,
    spaceId: space.spaceId,
  });
  connectionEpoch += 1;
  publishOwnerSession({
    owner: space.owner,
    spaceId: space.spaceId,
    generation: space.generation,
    epoch,
  });
}

async function flushLiveOwnerWrites(): Promise<void> {
  const { flushOwnerPrivateSessionWrites } = await import('./ownerPrivateStores.ts');
  await flushOwnerPrivateSessionWrites();
}

/**
 * Flush pending writes, refuse new business access, finish operations already
 * admitted on this owner, then seal and close the live handle.
 */
export async function beginGuestDatabaseRestore(): Promise<void> {
  closeOwnerBusinessAdmission();
  try {
    await runOwnerCloseFlush(() => flushLiveOwnerWrites());
  } catch (error) {
    reopenOwnerBusinessAdmission();
    throw error;
  }
  restoreHold = true;
  const entered = restoreEntryWaiters;
  restoreEntryWaiters = [];
  for (const resolve of entered) resolve();
  await flight;
  connectionEpoch += 1;
  sealOwnerSession('closing');
  await acquisitionIdle;
  await acquireChain;
  await closeSharedGuestDatabase();
  closeOwnerSession('closed');
}

export function endGuestDatabaseRestore(): void {
  restoreHold = false;
  ownerCloseAdmissionClosed = false;
  ownerCloseFlushDepth = 0;
  const live = liveOwnerSession();
  if (
    (!live || live.lifecycle !== 'active') &&
    admitted?.owner &&
    admitted.spaceId &&
    admitted.status !== 'protected'
  ) {
    syncLeaseFromAdmission(admitted);
  }
}

/**
 * Owner change uses the same barrier as restore, and also advances the session
 * lease so a queued operation from the previous owner cannot run on the next one.
 * Access to the previous owner stops as soon as this barrier starts.
 */
export async function beginSqlitePreviewOwnerTransition(): Promise<void> {
  if (transitionOpen) {
    await flight;
    await acquisitionIdle;
    await acquireChain;
    await closeSharedGuestDatabase();
    return;
  }
  transitionOpen = true;
  try {
    await beginGuestDatabaseRestore();
  } catch (error) {
    transitionOpen = false;
    throw error;
  }
  const current = captureSessionLease();
  publishSessionLease({
    owner: current.owner,
    epoch: current.epoch + 1,
    spaceId: current.spaceId,
  });
}

export function endSqlitePreviewOwnerTransition(): void {
  transitionOpen = false;
  endGuestDatabaseRestore();
}

async function acquireUnlocked(
  context: OwnerSessionContext,
  lease: SessionLease,
  drain = false,
): Promise<OpeningsSqlDatabase> {
  if (!drain) assertGuestDatabaseAvailable();
  const epoch = connectionEpoch;
  beginAcquisition();
  try {
    if (
      shared &&
      shared.usable !== false &&
      sharedContextId === context.id &&
      sessionLeaseMatches(lease) &&
      epoch === connectionEpoch
    ) {
      return bindOwnerSessionHandle(context, shared);
    }
    if (drain) staleConnection();
    if (shared) {
      const stale = shared;
      shared = null;
      sharedContextId = null;
      context.connection = null;
      await stale.close().catch(() => undefined);
    }
    const db = await opener();
    opens += 1;
    let installed = false;
    let released = false;
    const release = async () => {
      if (installed || released) return;
      released = true;
      await discardHandle(db);
    };
    try {
      if (restoreHold || epoch !== connectionEpoch || !sessionLeaseMatches(lease) || context.lifecycle !== 'active') {
        await release();
        if (restoreHold) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
        staleConnection();
      }
      await db.exec('PRAGMA busy_timeout = 5000');
      if (restoreHold || epoch !== connectionEpoch || !sessionLeaseMatches(lease) || context.lifecycle !== 'active') {
        await release();
        if (restoreHold) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
        staleConnection();
      }
      shared = db;
      sharedContextId = context.id;
      attachOwnerSessionConnection(context, db);
      installed = true;
      return bindOwnerSessionHandle(context, db);
    } catch (error) {
      await release();
      throw error;
    }
  } finally {
    endAcquisition();
  }
}

/** One connection for the admitted owner session. Callers must not close it. */
export async function acquireGuestDatabase(
  context?: OwnerSessionContext,
  drain = false,
): Promise<OpeningsSqlDatabase> {
  if (!drain) assertGuestDatabaseAvailable();
  const session = operationContext(context);
  const lease = captureSessionLease();
  const run = acquireChain.then(
    () => acquireUnlocked(session, lease, drain),
    () => acquireUnlocked(session, lease, drain),
  );
  acquireChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function admittedGuestSpace(): GuestSpaceResult | null {
  return admitted;
}

/** Node tests admit a guest space without the native boot path. */
export function admitGuestAccessForTests(space: GuestSpaceResult | null): void {
  admitted = space;
  if (!space) {
    closeOwnerSession('closed');
    return;
  }
  syncLeaseFromAdmission(space);
}

/** Point the shared connection at the owner file selected by the session catalog. */
export function bindSqlitePreviewDatabaseOpener(next: GuestDatabaseOpener): void {
  opener = next;
}

export function admitSqlitePreviewSpace(space: GuestSpaceResult): void {
  admitted = space;
  syncLeaseFromAdmission(space);
}

export async function admitGuestAccess(): Promise<GuestSpaceResult> {
  const result = await bootSqlitePreviewGuest();
  if (result.status === 'protected' || !result.spaceId) {
    admitted = result;
    closeOwnerSession('protected');
    return result;
  }
  syncLeaseFromAdmission(result);
  const db = await acquireGuestDatabase();
  if (result.owner === 'guest' && result.empty) await writeSyntheticGuestBusiness(db, result.spaceId);
  await ensureGuestLibrary(db, result.spaceId);
  admitted = result;
  return result;
}

export async function withGuestDatabase<T>(
  work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<T>,
  session?: OwnerSessionContext,
  startedGeneration: number = closeGeneration,
): Promise<T> {
  const draining = admittedBeforeClose(startedGeneration);
  if (closeBarrierActive() && !draining && !guestOwnerCloseFlushActive()) {
    throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
  }
  const started = session ?? liveOwnerSession();
  if (!started) staleConnection();
  if (started.lifecycle !== 'active') staleConnection();
  const lease = captureSessionLease();
  const run = flight.then(async () => {
    const drain = admittedBeforeClose(startedGeneration);
    if (!drain && !guestOwnerCloseFlushActive()) assertGuestDatabaseAvailable();
    const execute = async (context: OwnerSessionContext) => {
      if (!drain && !guestOwnerCloseFlushActive()) assertGuestDatabaseAvailable();
      assertSessionLease(lease);
      if (started.id !== context.id) staleConnection();
      const space = admitted;
      if (!space || space.status === 'protected' || !space.spaceId) {
        throw new SqlitePreviewError(space?.reason ?? 'sqlitepreview_protected');
      }
      assertSessionLease(lease);
      if (space.owner && space.owner !== context.owner) staleConnection();
      const db = await acquireGuestDatabase(context, drain);
      assertSessionLease(lease);
      const result = await work(db, space.spaceId);
      assertSessionLease(lease);
      if (context.lifecycle !== 'active') staleConnection();
      return result;
    };
    return runInOwnerSession(execute, started);
  });
  flight = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function readGuestDocument(key: string): Promise<string | null> {
  return withGuestDatabase(async (db) => {
    const row = await db.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
    return row?.value ?? null;
  });
}

export async function writeGuestDocument(key: string, value: string): Promise<void> {
  await withGuestDatabase(async (db) => {
    await db.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO kv_docs (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, value],
      );
    });
  });
}

/** Read-modify-write one document inside a single serialized database turn. */
export async function updateGuestDocument(
  key: string,
  update: (current: string | null) => string,
): Promise<string> {
  return withGuestDatabase(async (db) => {
    let next = '';
    await db.withTransaction(async (tx) => {
      const row = await tx.getFirst<{ value: string }>('SELECT value FROM kv_docs WHERE key = ?', [key]);
      next = update(row?.value ?? null);
      await tx.run(
        `INSERT INTO kv_docs (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, next],
      );
    });
    return next;
  });
}

/** Online backup of the admitted session connection. The raw handle stays inside this module. */
export async function backupAdmittedOwnerDatabase(dest: unknown): Promise<void> {
  const context = requireActiveOwnerSession();
  const db = await acquireGuestDatabase(context);
  const raw = context.connection;
  if (!raw || db.usable === false) staleConnection();
  const backup = (raw as { backupInto?: (destination: unknown) => Promise<void> }).backupInto;
  if (!backup) throw new SqlitePreviewError('sqlitepreview_backup_online_unavailable');
  await backup.call(raw, dest);
}

export { runInOwnerSession } from './ownerSessionContext.ts';
