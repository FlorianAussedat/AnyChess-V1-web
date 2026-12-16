import type { OpeningsSqlDatabase as Db } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import {
  GAME_LIBRARY_BACKEND_ASYNC,
  GAME_LIBRARY_BACKEND_META_KEY,
  GAME_LIBRARY_SCHEMA_META_KEY,
  GAME_LIBRARY_SCHEMA_VERSION,
  GAME_LIBRARY_TABLES,
} from './schema.ts';

// Read only. Startup must never install a missing schema as a side effect of routing.
export async function hasLibrarySchema(tx: Db): Promise<boolean> {
  const tables = await tx.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  const names = new Set(tables.map((row) => row.name));
  const meta = (key: string) =>
    tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  const schema = await meta(GAME_LIBRARY_SCHEMA_META_KEY);
  const backend = await meta(GAME_LIBRARY_BACKEND_META_KEY);
  if (!schema && !backend && !GAME_LIBRARY_TABLES.some((name) => names.has(name))) return false;
  // The global marker describes the legacy default. Publication is per workspace.
  if (
    schema?.value !== String(GAME_LIBRARY_SCHEMA_VERSION) ||
    backend?.value !== GAME_LIBRARY_BACKEND_ASYNC ||
    !GAME_LIBRARY_TABLES.every((name) => names.has(name))
  )
    throw Error('library_schema_invalid');
  return true;
}

/** Whole-document consumers cannot read or overwrite a reserved or published library. */
async function checkLegacy(tx: Db, switching = false) {
  if (!(await hasLibrarySchema(tx))) return;
  // No document-based workspace replacement after installation of the new schema.
  if (switching) throw Error('consumer_suspended');
  const control = await readControl(tx);
  if (!control || control.pending) throw Error('consumer_suspended');
  const evidence = await tx.getFirst(
    `SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0
       AND (key IN ('migration_lock','publication_proof','preparing_generation','validated_generation')
         OR (key='active_backend' AND value<>'async_v1'))
       UNION ALL SELECT 1 FROM migration_operations WHERE owner_id=? LIMIT 1`,
    [control.owner, control.owner],
  );
  if (evidence) throw Error('consumer_suspended');
}

export function assertLegacyLibrary(db: Db): Promise<void> {
  return db.withTransaction((tx) => checkLegacy(tx));
}

// Only call the raw fallback here. Re-entering the corpus facade would deadlock.
// BEGIN IMMEDIATE serializes the entire KV call with migration reservation.
export function legacyItem<T>(db: Db, action: () => Promise<T>) {
  return db.withTransaction(async (tx) => {
    await checkLegacy(tx);
    return action();
  });
}

// Multi-document callers also use SQLite, so they cannot hold an outer transaction.
// Admission is local to the JS runtime. Durable evidence takes over at prepare commit.
let activeDocuments = 0;
let reservations = 0;

export async function legacyDocuments<T>(db: Db, action: () => Promise<T>, switching = false) {
  if (reservations) throw Error('consumer_suspended');
  activeDocuments++;
  try {
    await db.withTransaction((tx) => checkLegacy(tx, switching));
    return await action();
  } finally {
    activeDocuments--;
  }
}

export async function reserveLibrary<T>(action: () => Promise<T>) {
  if (activeDocuments) throw Error('consumer_suspended');
  const { getCombinedBusyLock } = await import('../../storage/storageCoordination.ts');
  const busy = getCombinedBusyLock();
  if (busy && !('kind' in busy && String(busy.kind).startsWith('library'))) {
    // Cloud exclusive ops (restore/account/sync) must outrank a new library reservation.
    if (
      busy.kind === 'personal-restore' ||
      busy.kind === 'boot-recovery' ||
      busy.kind === 'workspace-restore' ||
      busy.kind === 'account-switch'
    )
      throw Error('consumer_suspended');
  }
  reservations++;
  try {
    return await action();
  } finally {
    reservations--;
  }
}

/** True while a multi-document legacy writer or a library reservation is live. */
export function libraryAdmissionBusy(): boolean {
  return activeDocuments > 0 || reservations > 0;
}
