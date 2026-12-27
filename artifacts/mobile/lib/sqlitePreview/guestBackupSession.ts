/**
 * Product entry points for local SQLite Essai backup and restore.
 * Cloud sync and historical .anychess files stay closed. Backups stay on the active owner.
 */
import { SQLITE_PREVIEW_GENERATION } from './constants.ts';
import {
  catalogState,
  publishGenerationBackup,
  readPublishedBackup,
  recoverActiveFromRollback,
  restoreGenerationToActive,
  type BackupManifest,
  type Catalog,
  type GenerationBackupRuntime,
} from './generationBackupProtocol.ts';
import { readGuestBackupInventory, type GuestBackupInventory } from './guestSnapshotValidate.ts';
import {
  acquireGuestDatabase,
  admittedGuestSpace,
  beginGuestDatabaseRestore,
  endGuestDatabaseRestore,
  readGuestDocument,
} from './guestAccess.ts';
import { bindGuestProductStorage } from './bindGuestProductStorage.ts';
import { randomBackupHex } from './backupDigest.ts';
import { SqlitePreviewError } from './errors.ts';
import { joinBackupPath } from './backupFs.ts';
import { backupSavedAtMs } from './guestBackupPresentation.ts';
import { reloadGuestStoresAfterRestore } from './reloadGuestStoresAfterRestore.ts';
import { beginSyncReconcile, resumeSyncReconcileJournal, syncReconcilePending, withSyncRestore } from './sync/restore.ts';

export type GuestBackupRuntimeContext = {
  runtime: GenerationBackupRuntime;
  root: string;
  activeDb: string;
  readSnapshotInventory?: (snapshotPath: string) => Promise<GuestBackupInventory>;
};

export type GuestBackupCard = {
  id: string;
  manifest: BackupManifest | null;
  inventory: GuestBackupInventory | null;
  savedAtMs: number | null;
  valid: boolean;
};

let injected: GuestBackupRuntimeContext | null = null;
let rebindAfterRestore: () => Promise<void> = async () => {
  const space = await bindGuestProductStorage({ force: true });
  if (space.status === 'protected' || !space.spaceId) {
    throw new SqlitePreviewError(space.reason ?? 'sqlitepreview_protected');
  }
};

export function setGuestBackupRuntimeForTests(context: GuestBackupRuntimeContext | null): void {
  injected = context;
}

export function setGuestBackupRebindForTests(rebind: (() => Promise<void>) | null): void {
  rebindAfterRestore = rebind ?? (async () => {
    const space = await bindGuestProductStorage({ force: true });
    if (space.status === 'protected' || !space.spaceId) {
      throw new SqlitePreviewError(space.reason ?? 'sqlitepreview_protected');
    }
  });
}

async function context(): Promise<GuestBackupRuntimeContext> {
  if (injected) return injected;
  const native = await import('./nativeBackupRuntime.ts');
  const owner = admittedGuestSpace()?.owner;
  if (!owner) throw new SqlitePreviewError('sqlitepreview_backup_identity_mismatch');
  return {
    runtime: native.createNativeGenerationBackupRuntime(),
    root: await native.nativeOwnerBackupRoot(owner),
    activeDb: await native.nativeOwnerDatabasePath(owner),
  };
}

function requireGuestSpace(): { spaceId: string; generation: string; owner: string } {
  const space = admittedGuestSpace();
  if (!space?.spaceId || !space.owner || !space.generation || space.status === 'protected') {
    throw new Error(space?.reason ?? 'sqlitepreview_protected');
  }
  return {
    spaceId: space.spaceId,
    generation: space.generation,
    owner: space.owner,
  };
}

export async function readLiveGuestBackupInventory(): Promise<GuestBackupInventory> {
  const db = await acquireGuestDatabase();
  return readGuestBackupInventory(db);
}

export async function readGuestBackupCatalog(): Promise<Catalog> {
  const current = await context();
  return catalogState(current.runtime, current.root);
}

export async function readGuestBackupGeneration(backupId: string): Promise<BackupManifest> {
  const current = await context();
  return readPublishedBackup(current.runtime, current.root, backupId);
}

export async function readCurrentGuestBackup(): Promise<BackupManifest | null> {
  const current = await context();
  const catalog = await catalogState(current.runtime, current.root);
  if (catalog.currentId) {
    try {
      return await readPublishedBackup(current.runtime, current.root, catalog.currentId);
    } catch {
      if (!catalog.previousId) return null;
    }
  }
  return null;
}

export async function createGuestGenerationBackup(): Promise<BackupManifest> {
  const space = requireGuestSpace();
  const current = await context();
  const id = `gen-${Date.now()}-${await randomBackupHex(3)}`;
  const manifest = await publishGenerationBackup(current.runtime, {
    root: current.root,
    sourceDb: current.activeDb,
    spaceId: space.spaceId,
    generation: space.generation,
    owner: space.owner,
    id,
  });
  if (manifest.owner !== space.owner) throw new Error('sqlitepreview_backup_owner_mismatch');
  return manifest;
}

export async function restoreGuestGenerationBackup(backupId: string): Promise<BackupManifest> {
  if (/\.anychess$/i.test(backupId)) throw new Error('sqlitepreview_restore_legacy_refused');
  const space = requireGuestSpace();
  const current = await context();
  const published = await readPublishedBackup(current.runtime, current.root, backupId);
  if (published.owner !== space.owner) throw new Error('sqlitepreview_restore_owner_mismatch');
  await beginGuestDatabaseRestore();
  let swapped = false;
  try {
    const admitted = admittedGuestSpace();
    if (admitted && admitted.owner !== space.owner) throw new SqlitePreviewError('sqlitepreview_restore_owner_mismatch');
    const manifest = await withSyncRestore(current.activeDb, async () => {
      const journal = await beginSyncReconcile(current.runtime, {
        root: current.root,
        activeDb: current.activeDb,
        owner: space.owner,
        kind: 'local',
        targetSha256: published.sha256,
      });
      const restored = await restoreGenerationToActive(current.runtime, {
        root: current.root,
        backupId,
        activeDb: current.activeDb,
        expectedSpaceId: space.spaceId,
        expectedGeneration: space.generation,
        expectedOwner: space.owner,
        syncReconcileId: journal.id,
      });
      swapped = true;
      // Reconcile while the database is still closed to every store.
      await resumeSyncReconcileJournal(current.runtime, current.root, current.activeDb, space.owner);
      return restored;
    });
    endGuestDatabaseRestore();
    await rebindAfterRestore();
    await reloadGuestStoresAfterRestore();
    if (admittedGuestSpace()?.spaceId) {
      await readGuestDocument('anychess.preferences.user.v1');
    }
    const rebound = admittedGuestSpace();
    if (rebound?.status === 'protected') {
      throw new SqlitePreviewError(rebound.reason ?? 'sqlitepreview_protected');
    }
    return manifest;
  } catch (error) {
    await beginGuestDatabaseRestore();
    try {
      if (swapped) {
        await recoverActiveFromRollback(current.runtime, {
          activeDb: current.activeDb,
          expectedSpaceId: space.spaceId,
          expectedGeneration: space.generation,
          expectedOwner: space.owner,
        });
      }
      if (await syncReconcilePending(current.runtime, current.root, current.activeDb)) {
        const settled = await resumeSyncReconcileJournal(current.runtime, current.root, current.activeDb, space.owner);
        if (settled === 'reconciled') throw new SqlitePreviewError('sqlitepreview_restore_rollback_failed');
      }
    } catch (rollbackError) {
      // An unsettled reconciliation must be finished by boot before any store writes.
      const unsettled = await syncReconcilePending(current.runtime, current.root, current.activeDb).catch(() => true);
      if (!unsettled) endGuestDatabaseRestore();
      throw rollbackError;
    }
    endGuestDatabaseRestore();
    await rebindAfterRestore().catch(() => undefined);
    await reloadGuestStoresAfterRestore().catch(() => undefined);
    throw error;
  }
}

async function snapshotInventory(snapshotPath: string): Promise<GuestBackupInventory> {
  const current = await context();
  if (current.readSnapshotInventory) return current.readSnapshotInventory(snapshotPath);
  const native = await import('./nativeBackupRuntime.ts');
  return native.readNativeGuestBackupInventory(snapshotPath);
}

export async function readGuestBackupCard(backupId: string): Promise<GuestBackupCard> {
  const current = await context();
  const snapshotPath = joinBackupPath(current.root, backupId, 'snapshot.db');
  const modifiedAt = current.runtime.fs.modifiedAt
    ? await current.runtime.fs.modifiedAt(snapshotPath)
    : null;
  const savedAtMs = backupSavedAtMs(backupId, modifiedAt);
  try {
    const manifest = await readPublishedBackup(current.runtime, current.root, backupId);
    const inventory = await snapshotInventory(snapshotPath);
    return { id: backupId, manifest, inventory, savedAtMs, valid: true };
  } catch {
    return { id: backupId, manifest: null, inventory: null, savedAtMs, valid: false };
  }
}
