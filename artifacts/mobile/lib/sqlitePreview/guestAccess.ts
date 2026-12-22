/**
 * Common SQLite access for the admitted SQLite Essai owner space.
 * Library rows, openings rows, and business documents all go through this layer.
 * Every operation and acquisition is bound to the owner and session epoch
 * captured when the caller created it.
 * No AsyncStorage, historical database name, cloud identity, or published 02C control plane.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { bootSqlitePreviewGuest } from './boot.ts';
import { SqlitePreviewError } from './errors.ts';
import { ensureGuestLibrary } from './guestLibrary.ts';
import { writeSyntheticGuestBusiness } from './guestBusiness.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { openNativeSqlitePreviewDatabase } from './nativeRuntime.ts';
import { bumpPrivateDataScope, resetPrivateDataScopeForTests } from '../privateDataScope.ts';
import {
  assertSessionLease,
  captureSessionLease,
  publishSessionLease,
  resetSessionLeaseForTests,
  sessionLeaseMatches,
  type SessionLease,
} from './sessionLease.ts';

export type GuestDatabaseOpener = () => Promise<OpeningsSqlDatabase>;

let admitted: GuestSpaceResult | null = null;
let opener: GuestDatabaseOpener = openNativeSqlitePreviewDatabase;
let flight: Promise<void> = Promise.resolve();
let shared: OpeningsSqlDatabase | null = null;
let sharedLease: SessionLease | null = null;
let opens = 0;
let restoreHold = false;
let connectionEpoch = 0;
let acquisitions = 0;
let acquisitionIdle: Promise<void> = Promise.resolve();
let releaseAcquisitionIdle: (() => void) | null = null;

export function guestDatabaseOpenCount(): number {
  return opens;
}

function resetAccessState(): void {
  admitted = null;
  shared = null;
  sharedLease = null;
  opens = 0;
  restoreHold = false;
  connectionEpoch = 0;
  acquisitions = 0;
  acquisitionIdle = Promise.resolve();
  releaseAcquisitionIdle = null;
  resetSessionLeaseForTests();
  resetPrivateDataScopeForTests();
}

export function setGuestDatabaseOpenerForTests(next: GuestDatabaseOpener | null): void {
  opener = next ?? openNativeSqlitePreviewDatabase;
  resetAccessState();
}

export async function closeGuestDatabaseForTests(): Promise<void> {
  await closeSharedGuestDatabase();
}

/** Close the shared guest connection before a file-level restore. */
export async function closeSharedGuestDatabase(): Promise<void> {
  const db = shared;
  shared = null;
  sharedLease = null;
  if (db) await db.close();
}

export function guestRestoreInProgress(): boolean {
  return restoreHold;
}

function assertGuestDatabaseAvailable(): void {
  if (restoreHold) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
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

/** Bind the process lease to an admitted space. A new owner or space bumps the epoch. */
function syncLeaseFromAdmission(space: GuestSpaceResult | null): void {
  if (!space?.owner || space.status === 'protected') return;
  const current = captureSessionLease();
  if (current.owner === space.owner && (current.spaceId == null || current.spaceId === space.spaceId)) {
    if (current.spaceId == null && space.spaceId) {
      publishSessionLease({ owner: space.owner, epoch: current.epoch, spaceId: space.spaceId });
    }
    return;
  }
  publishSessionLease({
    owner: space.owner,
    epoch: current.epoch + 1,
    spaceId: space.spaceId,
  });
  connectionEpoch += 1;
  bumpPrivateDataScope();
}

/** Block new connections, invalidate in-flight leases, drain work, then close the live handle. */
export async function beginGuestDatabaseRestore(): Promise<void> {
  restoreHold = true;
  connectionEpoch += 1;
  await flight;
  await acquisitionIdle;
  await closeSharedGuestDatabase();
}

export function endGuestDatabaseRestore(): void {
  restoreHold = false;
}

/**
 * Owner change uses the same barrier as restore, and also advances the session
 * lease so a queued operation from the previous owner cannot run on the next one.
 */
export async function beginSqlitePreviewOwnerTransition(): Promise<void> {
  const current = captureSessionLease();
  publishSessionLease({
    owner: current.owner,
    epoch: current.epoch + 1,
    spaceId: current.spaceId,
  });
  bumpPrivateDataScope();
  await beginGuestDatabaseRestore();
}

export function endSqlitePreviewOwnerTransition(): void {
  endGuestDatabaseRestore();
}

/** One connection for the admitted owner file. Callers must not close it. */
export async function acquireGuestDatabase(): Promise<OpeningsSqlDatabase> {
  assertGuestDatabaseAvailable();
  const lease = captureSessionLease();
  const epoch = connectionEpoch;
  beginAcquisition();
  try {
    if (
      shared &&
      shared.usable !== false &&
      sharedLease &&
      sessionLeaseMatches(sharedLease) &&
      sessionLeaseMatches(lease) &&
      epoch === connectionEpoch
    ) {
      return shared;
    }
    if (shared) {
      const stale = shared;
      shared = null;
      sharedLease = null;
      await stale.close().catch(() => undefined);
    }
    const db = await opener();
    opens += 1;
    if (restoreHold || epoch !== connectionEpoch || !sessionLeaseMatches(lease)) {
      await discardHandle(db);
      if (restoreHold) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
      staleConnection();
    }
    await db.exec('PRAGMA busy_timeout = 5000');
    if (restoreHold || epoch !== connectionEpoch || !sessionLeaseMatches(lease)) {
      await discardHandle(db);
      if (restoreHold) throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
      staleConnection();
    }
    shared = db;
    sharedLease = lease;
    return db;
  } finally {
    endAcquisition();
  }
}

export function admittedGuestSpace(): GuestSpaceResult | null {
  return admitted;
}

/** Node tests admit a guest space without the native boot path. */
export function admitGuestAccessForTests(space: GuestSpaceResult | null): void {
  admitted = space;
  if (!space) return;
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
): Promise<T> {
  const lease = captureSessionLease();
  const run = flight.then(async () => {
    assertGuestDatabaseAvailable();
    assertSessionLease(lease);
    const space = admitted ?? (await admitGuestAccess());
    if (space.status === 'protected' || !space.spaceId) {
      throw new SqlitePreviewError(space.reason ?? 'sqlitepreview_protected');
    }
    assertSessionLease(lease);
    if (space.owner && space.owner !== lease.owner) staleConnection();
    const db = await acquireGuestDatabase();
    assertSessionLease(lease);
    const result = await work(db, space.spaceId);
    assertSessionLease(lease);
    return result;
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
