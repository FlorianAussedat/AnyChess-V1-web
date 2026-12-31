/**
 * Technical records kept in sync_meta by the remote sync prototype.
 * Schema 2 is unchanged. This module does not depend on the transport, so the
 * restore path can carry the records that must survive a restore.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';

export const META = {
  /** Remote entities waiting for a counterpart. Committed with the pull cursor. */
  dependency: 'remote_dependency:',
  /** Conflict descriptor received from the server whose content is not stored yet. */
  pendingConflict: 'remote_pending_conflict:',
  /** Partially received content of one immutable version. */
  chunk: 'remote_chunk:',
  /** Links the original local and remote versions of one conflict. */
  conflict: 'remote_conflict:',
  /** Latest remote state observed for an entity in conflict. */
  current: 'remote_current:',
  /** Progress of a sliced reconciliation. */
  reconcile: 'remote_progress',
  seen: 'remote_seen:',
  vanished: 'remote_vanished:',
  limits: 'remote_limits',
  retryAt: 'remote_retry_at',
  status: 'remote_status',
  verified: 'remote_verified',
  maintenance: 'remote_maintenance',
  /** A pull stream stored dependencies that were not examined at its end. */
  streaming: 'remote_streaming',
  /** A pull stream started and has not reached its last page. */
  resume: 'remote_resume',
  checkedDependencies: 'remote_checked_dependencies',
  abandoned: 'remote_abandoned:',
  /** 05E resolution decisions. Original versions stay in sync_conflicts. */
  resolution: 'conflict_resolution:',
  attempt: 'superseded_resolution:',
  savedNote: 'conflict_note:',
  obligation: 'resolution_op:',
  /** Last converged payload captured when a conflict is recorded, when still available. */
  conflictBase: 'conflict_base:',
} as const;

/** Records that describe unresolved conflicts and follow them through a restore. */
export const PRESERVED_META = [META.conflict, META.current, META.pendingConflict, META.chunk, META.resolution, META.attempt, META.conflictBase, META.savedNote, META.obligation] as const;

/** Progress that belongs to one restore epoch and is rebuilt afterwards. */
export const EPOCH_META = [META.reconcile, META.seen, META.vanished, META.verified, META.status, META.limits, META.streaming, META.resume, META.checkedDependencies, META.abandoned, `${META.maintenance}_seq`] as const;

/** Upper bound of a prefix range, so SQLite uses the primary key index. */
export function prefixEnd(prefix: string): string {
  return prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
}

export function metaRange(db: OpeningsSqlDatabase, prefix: string, after = '', limit = 200) {
  return db.getAll<{ key: string; value: string }>(
    'SELECT key, value FROM sync_meta WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT ?',
    [prefix, prefixEnd(prefix), after, limit],
  );
}

export function metaKeys(db: OpeningsSqlDatabase, prefix: string, after = '', limit = 500) {
  return db.getAll<{ key: string }>(
    'SELECT key FROM sync_meta WHERE key >= ? AND key < ? AND key > ? ORDER BY key LIMIT ?',
    [prefix, prefixEnd(prefix), after, limit],
  );
}

export async function metaCount(db: OpeningsSqlDatabase, prefix: string): Promise<number> {
  const row = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM sync_meta WHERE key >= ? AND key < ?', [prefix, prefixEnd(prefix)]);
  return Number(row?.n ?? 0);
}

export async function deleteMetaPrefix(db: OpeningsSqlDatabase, prefix: string, limit?: number): Promise<number> {
  if (limit === undefined) {
    await db.run('DELETE FROM sync_meta WHERE key >= ? AND key < ?', [prefix, prefixEnd(prefix)]);
    return 0;
  }
  const keys = await metaKeys(db, prefix, '', limit);
  if (keys.length) await db.run('DELETE FROM sync_meta WHERE key >= ? AND key <= ?', [prefix, keys[keys.length - 1]!.key]);
  return keys.length;
}

export async function collectPreservedMeta(db: OpeningsSqlDatabase): Promise<Array<{ key: string; value: string }>> {
  const out: Array<{ key: string; value: string }> = [];
  for (const prefix of PRESERVED_META) {
    let after = '';
    for (;;) {
      const rows = await metaRange(db, prefix, after);
      for (const r of rows) out.push({ key: r.key, value: r.value });
      if (rows.length < 200) break;
      after = rows[rows.length - 1]!.key;
    }
  }
  return out;
}

/**
 * Marker stored in place of the payload of an acknowledged operation.
 * Identity, digest and proof stay on the row. Only acknowledged rows carry it.
 */
export const ARCHIVED_PAYLOAD = 'anychess:archived-ack:v1';

export function isArchivedAck(row: { status: string; payload: string }): boolean {
  return row.status === 'acked' && row.payload === ARCHIVED_PAYLOAD;
}
