/**
 * Product entry points for local SQLite Essai backup and restore.
 * Accounts, owner transfer, cloud sync, and historical .anychess files stay closed.
 */
import { SQLITE_PREVIEW_GENERATION } from './constants.ts';
import {
  catalogState,
  publishGenerationBackup,
  readPublishedBackup,
  restoreGenerationToActive,
  type BackupManifest,
  type Catalog,
  type GenerationBackupRuntime,
} from './generationBackupProtocol.ts';
import { readGuestBackupInventory, type GuestBackupInventory } from './guestSnapshotValidate.ts';
import {
  acquireGuestDatabase,
  admittedGuestSpace,
  closeSharedGuestDatabase,
} from './guestAccess.ts';
import { bindGuestProductStorage } from './bindGuestProductStorage.ts';
import { randomBackupHex } from './backupDigest.ts';

export type GuestBackupRuntimeContext = {
  runtime: GenerationBackupRuntime;
  root: string;
  activeDb: string;
};

let injected: GuestBackupRuntimeContext | null = null;
let rebindAfterRestore: () => Promise<void> = async () => {
  await bindGuestProductStorage({ force: true });
};

export function setGuestBackupRuntimeForTests(context: GuestBackupRuntimeContext | null): void {
  injected = context;
}

export function setGuestBackupRebindForTests(rebind: (() => Promise<void>) | null): void {
  rebindAfterRestore = rebind ?? (async () => {
    await bindGuestProductStorage({ force: true });
  });
}

async function context(): Promise<GuestBackupRuntimeContext> {
  if (injected) return injected;
  const native = await import('./nativeBackupRuntime.ts');
  return {
    runtime: native.createNativeGenerationBackupRuntime(),
    root: await native.nativeGuestBackupRoot(),
    activeDb: await native.nativeGuestDatabasePath(),
  };
}

function requireGuestSpace(): { spaceId: string; generation: string } {
  const space = admittedGuestSpace();
  if (!space?.spaceId || space.status === 'protected') {
    throw new Error(space?.reason ?? 'sqlitepreview_protected');
  }
  return { spaceId: space.spaceId, generation: space.generation ?? SQLITE_PREVIEW_GENERATION };
}

export async function readLiveGuestBackupInventory(): Promise<GuestBackupInventory> {
  const db = await acquireGuestDatabase();
  return readGuestBackupInventory(db);
}

export async function readGuestBackupCatalog(): Promise<Catalog> {
  const current = await context();
  return catalogState(current.runtime, current.root);
}

export async function readCurrentGuestBackup(): Promise<BackupManifest | null> {
  const current = await context();
  const catalog = await catalogState(current.runtime, current.root);
  if (!catalog.currentId) return null;
  return readPublishedBackup(current.runtime, current.root, catalog.currentId);
}

export async function createGuestGenerationBackup(): Promise<BackupManifest> {
  const space = requireGuestSpace();
  const current = await context();
  const id = `gen-${Date.now()}-${await randomBackupHex(3)}`;
  return publishGenerationBackup(current.runtime, {
    root: current.root,
    sourceDb: current.activeDb,
    spaceId: space.spaceId,
    generation: space.generation,
    id,
  });
}

export async function restoreGuestGenerationBackup(backupId: string): Promise<BackupManifest> {
  if (/\.anychess$/i.test(backupId)) throw new Error('sqlitepreview_restore_legacy_refused');
  const space = requireGuestSpace();
  const current = await context();
  await closeSharedGuestDatabase();
  try {
    const manifest = await restoreGenerationToActive(current.runtime, {
      root: current.root,
      backupId,
      activeDb: current.activeDb,
      expectedSpaceId: space.spaceId,
      expectedGeneration: space.generation,
    });
    await rebindAfterRestore();
    return manifest;
  } catch (error) {
    await rebindAfterRestore().catch(() => undefined);
    throw error;
  }
}
