/**
 * Durable description of each conflict.
 *
 * The original local and remote versions are fixed when the conflict is recorded.
 * Later remote changes only move the separate `current` pointer. Contents live
 * once in sync_conflicts; these records hold references to them.
 * Nothing here resolves a conflict: that belongs to lot 05E.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { assertSyncScope, syncPayloadDigest, type SyncConflictVersion } from '../outbox.ts';
import { META, metaRange } from '../technical.ts';
import type { ConflictReason, RemoteEntity, VersionRef } from './contract.ts';
import { keyOf, splitKey, type SyncStore } from './store.ts';
import { checkVersionRef, InvalidSyncResponse } from './validate.ts';

export type ConflictSide = { versionId: string; revision: number; digest: string; deleted: boolean };

export type ConflictRecord = {
  id: string;
  entityKind: string;
  entityId: string;
  opId: string | null;
  reason: string;
  spaceEpoch: string;
  local: ConflictSide | null;
  /** The remote version that caused this conflict. Null when the entity did not exist remotely. */
  remote: (ConflictSide & { changeSeq: number; payloadVersion: number; originInstallId: string }) | null;
  recordedAt: number;
};

export type CurrentRemote = ConflictSide & {
  changeSeq: number; spaceEpoch: string; payloadVersion: number;
  /** A complete reconciliation no longer found the entity: its tombstone was compacted. */
  absent?: true;
};

export type PendingConflict = { opId: string; reason: ConflictReason; remote: VersionRef; spaceEpoch: string };

export async function recordConflict(
  store: SyncStore, tx: OpeningsSqlDatabase,
  input: { id: string; kind: string; entityId: string; opId: string | null; reason: string; spaceEpoch: string; local: string | null; remote: { id: string; entity: RemoteEntity } | null },
) {
  const key = META.conflict + input.id;
  if (await readSyncMeta(tx, key)) return;
  let local: ConflictSide | null = null;
  if (input.local) {
    const v = await tx.getFirst<SyncConflictVersion>('SELECT revision, digest, op_kind FROM sync_conflicts WHERE version_id = ?', [input.local]);
    if (v) local = { versionId: input.local, revision: Number(v.revision), digest: v.digest, deleted: v.op_kind === 'delete' };
  }
  const r = input.remote;
  const record: ConflictRecord = {
    id: input.id, entityKind: input.kind, entityId: input.entityId, opId: input.opId, reason: input.reason, spaceEpoch: input.spaceEpoch,
    local,
    remote: r ? {
      versionId: r.id, revision: r.entity.revision, digest: r.entity.digest, deleted: r.entity.deleted,
      changeSeq: r.entity.changeSeq, payloadVersion: r.entity.payloadVersion, originInstallId: r.entity.originInstallId,
    } : null,
    recordedAt: Date.now(),
  };
  await writeSyncMeta(tx, key, JSON.stringify(record));
  if (r) await noteCurrent(store, tx, r.entity, r.id, input.spaceEpoch);
}

export async function noteCurrent(_store: SyncStore, tx: OpeningsSqlDatabase, e: RemoteEntity, versionId: string, spaceEpoch: string) {
  const key = META.current + keyOf(e.entityKind, e.entityId);
  const raw = await readSyncMeta(tx, key);
  if (raw) {
    const prev = JSON.parse(raw) as CurrentRemote;
    if (prev.spaceEpoch === spaceEpoch && prev.revision > e.revision) return;
  }
  const next: CurrentRemote = { versionId, revision: e.revision, digest: e.digest, deleted: e.deleted, changeSeq: e.changeSeq, spaceEpoch, payloadVersion: e.payloadVersion };
  await writeSyncMeta(tx, key, JSON.stringify(next));
}

/** Marks current states of entities that a complete reconciliation did not see. */
export async function noteAbsent(store: SyncStore, spaceEpoch: string, seen: (tx: OpeningsSqlDatabase, kind: string, id: string) => Promise<boolean>) {
  let after = '';
  for (;;) {
    const rows = await metaRange(store.db, META.current, after, 100);
    if (!rows.length) return;
    await store.transaction(async (tx) => {
      for (const { key } of rows) {
        const value = await readSyncMeta(tx, key);
        if (!value) continue;
        const c = JSON.parse(value) as CurrentRemote;
        const [kind, id] = splitKey(key.slice(META.current.length));
        if (c.spaceEpoch !== spaceEpoch || c.absent || (await seen(tx, kind, id))) continue;
        await writeSyncMeta(tx, key, JSON.stringify({ ...c, absent: true }));
      }
    });
    if (rows.length < 100) return;
    after = rows[rows.length - 1]!.key;
  }
}

export async function savePendingConflict(tx: OpeningsSqlDatabase, p: PendingConflict) {
  await writeSyncMeta(tx, META.pendingConflict + p.opId, JSON.stringify(p));
}

export async function pendingConflicts(db: OpeningsSqlDatabase, after = '', limit = 50): Promise<PendingConflict[]> {
  return (await metaRange(db, META.pendingConflict, after ? META.pendingConflict + after : '', limit)).map(({ key, value }) => {
    let p: PendingConflict;
    try { p = JSON.parse(value) as PendingConflict; } catch { throw new InvalidSyncResponse('pending_conflict'); }
    if (key !== META.pendingConflict + p.opId) throw new InvalidSyncResponse('pending_conflict');
    checkVersionRef(p.remote);
    return p;
  });
}

export const dropPendingConflict = (tx: OpeningsSqlDatabase, opId: string) => tx.run('DELETE FROM sync_meta WHERE key = ?', [META.pendingConflict + opId]);

export type VerifiedSide = ConflictSide & { payload: string };

async function verified(db: OpeningsSqlDatabase, side: ConflictSide): Promise<VerifiedSide> {
  const v = await db.getFirst<SyncConflictVersion>('SELECT * FROM sync_conflicts WHERE version_id = ?', [side.versionId]);
  if (!v) throw new InvalidSyncResponse('conflict_version_missing');
  const digest = await syncPayloadDigest(v.payload);
  const tombstone = side.deleted && v.origin === 'remote' && v.payload === '';
  if (Number(v.revision) !== side.revision || digest !== v.digest || (!tombstone && digest !== side.digest)) {
    throw new InvalidSyncResponse('conflict_version_mismatch');
  }
  return { ...side, payload: v.payload };
}

export type ConflictView = Omit<ConflictRecord, 'local' | 'remote'> & {
  local: VerifiedSide | null;
  remote: (VerifiedSide & NonNullable<ConflictRecord['remote']>) | null;
  current: (VerifiedSide & CurrentRemote) | null;
};

/** Reads conflicts with their verified contents, a page at a time. */
export async function listConflictRecords(db: OpeningsSqlDatabase, ownerId: string, after = '', limit = 20): Promise<ConflictView[]> {
  await assertSyncScope(db, ownerId);
  const out: ConflictView[] = [];
  for (const { value } of await metaRange(db, META.conflict, after ? META.conflict + after : '', limit)) {
    const r = JSON.parse(value) as ConflictRecord;
    const cur = await readSyncMeta(db, META.current + keyOf(r.entityKind, r.entityId));
    const current = cur ? (JSON.parse(cur) as CurrentRemote) : null;
    out.push({
      ...r,
      local: r.local ? await verified(db, r.local) : null,
      remote: r.remote ? { ...r.remote, ...(await verified(db, r.remote)) } : null,
      current: current ? { ...current, ...(await verified(db, current)) } : null,
    });
  }
  return out;
}
