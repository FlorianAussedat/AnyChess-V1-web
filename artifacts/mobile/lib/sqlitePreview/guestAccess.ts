/**
 * Common SQLite access for the admitted SQLite Essai guest space.
 * Library rows, openings rows, and business documents all go through this layer.
 * No AsyncStorage, historical database name, cloud identity, or published 02C control plane.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { bootSqlitePreviewGuest } from './boot.ts';
import { SqlitePreviewError } from './errors.ts';
import { ensureGuestLibrary } from './guestLibrary.ts';
import { writeSyntheticGuestBusiness } from './guestBusiness.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { openNativeSqlitePreviewDatabase } from './nativeRuntime.ts';

export type GuestDatabaseOpener = () => Promise<OpeningsSqlDatabase>;

let admitted: GuestSpaceResult | null = null;
let opener: GuestDatabaseOpener = openNativeSqlitePreviewDatabase;
let flight: Promise<void> = Promise.resolve();
let shared: OpeningsSqlDatabase | null = null;
let opens = 0;
let restoreHold = false;
let connectionEpoch = 0;
let acquisitions = 0;
let acquisitionIdle: Promise<void> = Promise.resolve();
let releaseAcquisitionIdle: (() => void) | null = null;

export function guestDatabaseOpenCount(): number {
  return opens;
}

export function setGuestDatabaseOpenerForTests(next: GuestDatabaseOpener | null): void {
  opener = next ?? openNativeSqlitePreviewDatabase;
  admitted = null;
  shared = null;
  opens = 0;
  restoreHold = false;
  connectionEpoch = 0;
  acquisitions = 0;
  acquisitionIdle = Promise.resolve();
  releaseAcquisitionIdle = null;
}

export async function closeGuestDatabaseForTests(): Promise<void> {
  await closeSharedGuestDatabase();
}

/** Close the shared guest connection before a file-level restore. */
export async function closeSharedGuestDatabase(): Promise<void> {
  const db = shared;
  shared = null;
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

/** Block new guest connections, drain in-flight work, then close the live handle. */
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

/** One connection for the admitted guest file. Callers must not close it. */
export async function acquireGuestDatabase(): Promise<OpeningsSqlDatabase> {
  assertGuestDatabaseAvailable();
  const epoch = connectionEpoch;
  beginAcquisition();
  try {
    if (shared && shared.usable !== false) return shared;
    if (shared) {
      const stale = shared;
      shared = null;
      await stale.close().catch(() => undefined);
    }
    const db = await opener();
    opens += 1;
    if (restoreHold || epoch !== connectionEpoch) {
      await discardHandle(db);
      throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
    }
    await db.exec('PRAGMA busy_timeout = 5000');
    if (restoreHold || epoch !== connectionEpoch) {
      await discardHandle(db);
      throw new SqlitePreviewError('sqlitepreview_restore_in_progress');
    }
    shared = db;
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
}

/** Point the shared connection at the owner file selected by the session catalog. */
export function bindSqlitePreviewDatabaseOpener(next: GuestDatabaseOpener): void {
  opener = next;
}

export function admitSqlitePreviewSpace(space: GuestSpaceResult): void {
  admitted = space;
}

export async function admitGuestAccess(): Promise<GuestSpaceResult> {
  const result = await bootSqlitePreviewGuest();
  if (result.status === 'protected' || !result.spaceId) {
    admitted = result;
    return result;
  }
  const db = await acquireGuestDatabase();
  if (result.owner === 'guest' && result.empty) await writeSyntheticGuestBusiness(db, result.spaceId);
  await ensureGuestLibrary(db, result.spaceId);
  admitted = result;
  return result;
}

export async function withGuestDatabase<T>(
  work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<T>,
): Promise<T> {
  const run = flight.then(async () => {
    assertGuestDatabaseAvailable();
    const space = admitted ?? (await admitGuestAccess());
    if (space.status === 'protected' || !space.spaceId) {
      throw new SqlitePreviewError(space.reason ?? 'sqlitepreview_protected');
    }
    const db = await acquireGuestDatabase();
    return work(db, space.spaceId);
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
