/**
 * Durable resolution state for lot 05E.
 * Schema 2 is unchanged: decisions live in sync_meta and original versions stay
 * in sync_conflicts. A conserved version is not an open conflict once a matching
 * decision covers the current version set.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Bytes } from '../backupDigest.ts';
import { readSyncMeta, writeSyncMeta } from './migrate.ts';
import { SYNC_META_INSTALL_ID, SYNC_META_RESTORE_EPOCH } from './schema.ts';

export const META_RESOLUTION = 'conflict_resolution:';
export const META_BASE = 'conflict_base:';

export type ResolutionChoice = 'keep_local' | 'keep_remote' | 'keep_both' | 'merge' | 'defer';
export type ResolutionStatus = 'deferred' | 'pending_publish' | 'confirmed';

export type ConflictResolutionRecord = {
  id: string;
  entityKind: string;
  entityId: string;
  choice: ResolutionChoice;
  status: ResolutionStatus;
  examinedVersionIds: string[];
  previouslyResolved?: string[];
  examinedFingerprint: string;
  remoteRevision: number | null;
  restoreEpoch: number;
  installId: string;
  copyIds: string[];
  publishOpIds: string[];
  /** Exact contents of every required operation, including child annotations. */
  publication?: { id: string; digest: string }[];
  decidedAt: number;
};

export const resolutionKey = (kind: string, id: string) => `${META_RESOLUTION}${kind}\n${id}`;
export const baseKey = (kind: string, id: string) => `${META_BASE}${kind}\n${id}`;

export async function versionFingerprint(versionIds: readonly string[]): Promise<string> {
  return sha256Bytes(new TextEncoder().encode([...versionIds].sort().join('\n')));
}

export async function readResolution(
  db: OpeningsSqlDatabase, kind: string, id: string,
): Promise<ConflictResolutionRecord | null> {
  const raw = await readSyncMeta(db, resolutionKey(kind, id));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ConflictResolutionRecord;
  } catch {
    return null;
  }
}

export async function writeResolution(db: OpeningsSqlDatabase, record: ConflictResolutionRecord): Promise<void> {
  await writeSyncMeta(db, resolutionKey(record.entityKind, record.entityId), JSON.stringify(record));
}

export async function rememberConflictBase(
  db: OpeningsSqlDatabase, kind: string, id: string, payload: string, revision: number,
): Promise<void> {
  const key = baseKey(kind, id);
  if (await readSyncMeta(db, key)) return;
  await writeSyncMeta(db, key, JSON.stringify({ payload, revision }));
}

export async function readConflictBase(
  db: OpeningsSqlDatabase, kind: string, id: string,
): Promise<{ payload: string; revision: number } | null> {
  const raw = await readSyncMeta(db, baseKey(kind, id));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { payload: string; revision: number };
  } catch {
    return null;
  }
}

/** Capture only a demonstrably synchronized pre-edit image. An arbitrary
 * acknowledged operation can belong to an older generation of this entity. */
export async function captureFolderBase(db: OpeningsSqlDatabase, space: string, owner: string, id: string) {
  const { assertSyncScope, syncPayloadDigest } = await import('./outbox.ts');
  const { readLibraryEntity } = await import('./libraryEntities.ts');
  const { appId } = await assertSyncScope(db, owner);
  const state = await db.getFirst<{ digest: string; base_revision: number; remote_revision: number }>(
    "SELECT digest, base_revision, remote_revision FROM sync_entity_state WHERE owner_id=? AND app_id=? AND entity_kind='folder' AND entity_id=?",
    [owner, appId, id]);
  if (!state?.base_revision || state.base_revision !== state.remote_revision) return;
  const text = await readLibraryEntity(db, space, 'folder', id);
  if (!text || await syncPayloadDigest(text) !== state.digest) return;
  const pending = await db.getFirst<{ n: number }>(
    "SELECT 1 AS n FROM sync_outbox WHERE owner_id=? AND app_id=? AND entity_kind='folder' AND entity_id=? AND status!='acked' LIMIT 1",
    [owner, appId, id]);
  if (!pending) await writeSyncMeta(db, baseKey('folder', id), JSON.stringify({ payload: text, revision: state.base_revision }));
}

export async function currentVersionIds(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string,
): Promise<string[]> {
  const rows = await db.getAll<{ version_id: string }>(
    `SELECT version_id FROM sync_conflicts
      WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
      ORDER BY version_id`,
    [ownerId, appId, kind, id],
  );
  return rows.map((r) => r.version_id);
}

/**
 * An entity stays open while versions exist and no matching decision covers
 * that exact set. A later version invalidates the previous decision.
 */
export async function entityConflictOpen(
  db: OpeningsSqlDatabase, ownerId: string, appId: string, kind: string, id: string,
): Promise<boolean> {
  const ids = await currentVersionIds(db, ownerId, appId, kind, id);
  const held = await db.getFirst<{ n: number }>(
    `SELECT 1 AS n FROM sync_outbox
      WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
        AND status IN ('conflict', 'blocked') LIMIT 1`,
    [ownerId, appId, kind, id],
  );
  if (!ids.length && !held) return false;
  const resolution = await readResolution(db, kind, id);
  if (!resolution || resolution.status === 'deferred') return ids.length > 0 || Boolean(held);
  if (resolution.status === 'pending_publish') {
    const identity = await currentInstallAndEpoch(db);
    if (identity.installId !== resolution.installId || identity.restoreEpoch !== resolution.restoreEpoch) return true;
  }
  if (!ids.length) return Boolean(held) && resolution.status !== 'confirmed' && resolution.status !== 'pending_publish';
  return (await versionFingerprint(ids)) !== resolution.examinedFingerprint;
}

export async function currentInstallAndEpoch(db: OpeningsSqlDatabase): Promise<{ installId: string; restoreEpoch: number }> {
  const installId = await readSyncMeta(db, SYNC_META_INSTALL_ID);
  if (!installId) throw new Error('sqlitepreview_sync_install_missing');
  return { installId, restoreEpoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0') };
}
