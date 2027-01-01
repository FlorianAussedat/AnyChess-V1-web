import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { inspectConflict } from './conflictResolution.ts';
import { openPage, readResolution } from './conflictState.ts';
import { presentConflict } from './conflictPresentation.ts';
import { assertSyncScope, syncPayloadDigest, type SyncConflictVersion } from './outbox.ts';
import type { SyncEntityKind } from './schema.ts';

export type ConflictKey = { entity_kind: string; entity_id: string };
export type ConflictSummary = ConflictKey & { versions: number; deletions: number };
export type ConflictHeader = Omit<SyncConflictVersion, 'payload' | 'owner_id' | 'app_id'>;

function pageSize(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('conflict_page_size');
  return limit;
}

/** Includes versions recovered from a restore without a remote conflict receipt.
 * A group is evidence to review, not an instruction to apply its latest revision. */
export async function reviewEntities(db: OpeningsSqlDatabase, owner: string, after?: ConflictKey, limit = 20) {
  const scope = await assertSyncScope(db, owner);
  const rows = await db.getAll<ConflictSummary>(
    `SELECT entity_kind, entity_id, COUNT(*) AS versions,
            SUM(CASE WHEN op_kind = 'delete' THEN 1 ELSE 0 END) AS deletions
       FROM sync_conflicts
      WHERE owner_id = ? AND app_id = ? AND (entity_kind, entity_id) > (?, ?)
      GROUP BY entity_kind, entity_id ORDER BY entity_kind, entity_id LIMIT ?`,
    [owner, scope.appId, after?.entity_kind ?? '', after?.entity_id ?? '', pageSize(limit)],
  );
  return rows.map(row=>({...row}));
}

/** Page independently within a group. Never transfer payloads to JS for a listing. */
export async function reviewVersions(db: OpeningsSqlDatabase, owner: string, key: ConflictKey,
  after?: Pick<ConflictHeader, 'revision' | 'version_id'>, limit = 20) {
  const scope = await assertSyncScope(db, owner);
  return db.getAll<ConflictHeader>(
    `SELECT version_id, entity_kind, entity_id, op_id, op_kind, revision, digest, origin, reason, created_at
       FROM sync_conflicts
      WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?
        AND (revision, version_id) > (?, ?)
      ORDER BY revision, version_id LIMIT ?`,
    [owner, scope.appId, key.entity_kind, key.entity_id, after?.revision ?? -1, after?.version_id ?? '', pageSize(limit)],
  );
}

/** Refuse a missing, changed or misdirected selection. No fallback to another version. */
export async function reviewContent(db: OpeningsSqlDatabase, owner: string, selected: ConflictHeader) {
  const scope = await assertSyncScope(db, owner);
  const row = await db.getFirst<{ payload: string }>(
    `SELECT payload FROM sync_conflicts WHERE owner_id = ? AND app_id = ?
      AND entity_kind = ? AND entity_id = ? AND version_id = ? AND revision = ?
      AND op_kind = ? AND digest = ?`,
    [owner, scope.appId, selected.entity_kind, selected.entity_id, selected.version_id,
      selected.revision, selected.op_kind, selected.digest],
  );
  if (!row || await syncPayloadDigest(row.payload) !== selected.digest) throw new Error('conflict_review_changed');
  return row.payload;
}

/** Open groups only. Conserved versions of a decided conflict stay readable through reviewEntities. */
export async function reviewOpenEntities(db: OpeningsSqlDatabase, owner: string, after?: ConflictKey, limit = 20) {
  const size = pageSize(limit);
  const scope = await assertSyncScope(db, owner);
  const open: ConflictSummary[] = [];
  let cursor = after;
  for (;;) {
    const page = await openPage(db,owner,scope.appId,cursor);
    open.push(...page.open.slice(0,size-open.length));
    if (open.length===size || !page.next) return open;
    cursor=page.next;
  }
}

export async function reviewConflict(db: OpeningsSqlDatabase, owner: string, key: ConflictKey) {
  const detail = await inspectConflict(db, owner, key.entity_kind as SyncEntityKind, key.entity_id);
  const resolution = await readResolution(db, key.entity_kind, key.entity_id);
  const local = detail.active.find((v) => v.origin !== 'remote');
  const remote = [...detail.active].reverse().find((v) => v.origin === 'remote');
  const reviewNotes = detail.recoverableComments.length > 0;
  return {
    ...detail,
    presentation: presentConflict({
      entityKind: key.entity_kind,
      displayName: null,
      localDeleted: local?.op_kind === 'delete',
      remoteDeleted: remote?.op_kind === 'delete',
      mergePossible: detail.mergePossible,
      missingLocal: !local, missingRemote: !remote,
      restoredCopy: detail.restoredCopy,
      stale: Boolean(resolution && resolution.examinedFingerprint && detail.open && resolution.status !== 'deferred'),
      pendingSend: resolution?.status === 'pending_publish',
      versionCount: detail.versions.length,
      recoveryNotice: detail.recoveryNotice ?? (reviewNotes
        ? 'Des commentaires ont été supprimés avant la partie. Sélectionnez ceux à récupérer ou reportez la décision.'
        : undefined),
      needsSelection: detail.needsSelection || detail.reviewChildren || !!detail.recoveryNotice,
    }),
  };
}
