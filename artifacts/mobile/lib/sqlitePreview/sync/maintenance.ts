/**
 * Bounded, resumable maintenance of the local sync records.
 *
 * - The payload of an acknowledged operation is replaced by ARCHIVED_PAYLOAD.
 *   Its identity, digest, revisions and proof remain for at least 180 days.
 * - Acknowledged rows expire after 180 days, unless their entity still has an
 *   unresolved operation or conflict.
 * - Uncertain operations, conflicts and their versions are never removed.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from './migrate.ts';
import { assertSyncScope, syncSequenceFloor } from './outbox.ts';
import { SYNC_ACKED_RETENTION_MS, SYNC_META_NEXT_SEQ, SYNC_META_PRUNED_SEQ, SYNC_TOMBSTONE_RETENTION_MS } from './schema.ts';
import { ARCHIVED_PAYLOAD, META, metaRange } from './technical.ts';

export type MaintenanceReport = { archived: number; archivedBytes: number; expired: number; tombstones: number; orphans: number; done: boolean };

const UNRESOLVED = `(EXISTS (SELECT 1 FROM sync_meta WHERE key = '${META.obligation}' || sync_outbox.op_id) OR EXISTS (SELECT 1 FROM sync_outbox o WHERE o.owner_id = sync_outbox.owner_id AND o.app_id = sync_outbox.app_id
    AND o.entity_kind = sync_outbox.entity_kind AND o.entity_id = sync_outbox.entity_id AND o.status != 'acked')
  OR EXISTS (SELECT 1 FROM sync_conflicts c WHERE c.owner_id = sync_outbox.owner_id AND c.app_id = sync_outbox.app_id
    AND c.entity_kind = sync_outbox.entity_kind AND c.entity_id = sync_outbox.entity_id))`;

export async function runSyncMaintenance(
  db: OpeningsSqlDatabase, ownerId: string,
  options: { now?: number; slice?: number; maxSlices?: number; between?: () => Promise<void> } = {},
): Promise<MaintenanceReport> {
  const scope = await assertSyncScope(db, ownerId);
  const owner = [scope.ownerId, scope.appId];
  const now = options.now ?? Date.now();
  const slice = options.slice ?? 100;
  const maxSlices = options.maxSlices ?? Infinity;
  const report: MaintenanceReport = { archived: 0, archivedBytes: 0, expired: 0, tombstones: 0, orphans: 0, done: false };
  let slices = 0;
  const step = async (work: (tx: OpeningsSqlDatabase) => Promise<number>) => {
    for (;;) {
      if (slices >= maxSlices) return false;
      slices++;
      const n = await db.withTransaction(async (tx) => { await assertSyncScope(tx, scope.ownerId, scope.appId); return work(tx); });
      await options.between?.();
      if (n < slice) return true;
    }
  };

  // Rows below this mark were archived. Operations acknowledged later by the
  // session are archived on the spot.
  const mark = `${META.maintenance}_seq`;
  let cursor = Number((await readSyncMeta(db, mark)) ?? '0');
  const archived = await step(async (tx) => {
    // A bounded window of rows, so that no slice examines the whole table.
    const window = await tx.getFirst<{ n: number | null; c: number }>(
      `SELECT MAX(seq) AS n, COUNT(*) AS c FROM (SELECT seq FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'acked' AND seq > ? ORDER BY seq LIMIT ?)`,
      [...owner, cursor, slice * 10],
    );
    if (window?.n == null) return 0;
    const rows = await tx.getAll<{ op_id: string; seq: number; bytes: number }>(
      `SELECT op_id, seq, length(CAST(payload AS BLOB)) AS bytes FROM sync_outbox
       WHERE owner_id = ? AND app_id = ? AND status = 'acked' AND seq > ? AND seq <= ? AND payload != ? ORDER BY seq LIMIT ?`,
      [...owner, cursor, Number(window.n), ARCHIVED_PAYLOAD, slice],
    );
    cursor = rows.length === slice ? Number(rows[rows.length - 1]!.seq) : Number(window.n);
    for (const r of rows) {      await tx.run(`UPDATE sync_outbox SET payload = ? WHERE op_id = ? AND status = 'acked'`, [ARCHIVED_PAYLOAD, r.op_id]);
      report.archivedBytes += Number(r.bytes) - ARCHIVED_PAYLOAD.length;
      report.archived++;
    }
    const open = await tx.getFirst<{ n: number | null }>(`SELECT MIN(seq) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight')`, owner);
    await writeSyncMeta(tx, mark, String(open?.n != null ? Math.min(cursor, Number(open.n) - 1) : cursor));
    return rows.length === slice || Number(window.c) === slice * 10 ? slice : 0;
  });
  if (!archived) return report;

  const cutoff = now - SYNC_ACKED_RETENTION_MS;
  const expired = await step(async (tx) => {
    const rows = await tx.getAll<{ op_id: string; seq: number }>(
      `SELECT op_id, seq FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'acked' AND updated_at < ? AND NOT ${UNRESOLVED}
       ORDER BY seq LIMIT ?`,
      [...owner, cutoff, slice],
    );
    if (!rows.length) return 0;
    await writeSyncMeta(tx, SYNC_META_NEXT_SEQ, String(await syncSequenceFloor(tx)));
    const pruned = Number((await readSyncMeta(tx, SYNC_META_PRUNED_SEQ)) ?? '0');
    await writeSyncMeta(tx, SYNC_META_PRUNED_SEQ, String(Math.max(pruned, Number(rows[rows.length - 1]!.seq))));
    for (const r of rows) await tx.run(`DELETE FROM sync_outbox WHERE op_id = ? AND status = 'acked'`, [r.op_id]);
    report.expired += rows.length;
    return rows.length;
  });
  if (!expired) return report;

  const tombs = await step(async (tx) => {
    const rows = await tx.getAll<{ entity_kind: string; entity_id: string }>(
      `SELECT entity_kind, entity_id FROM sync_tombstones WHERE owner_id = ? AND app_id = ? AND deleted_at < ?
       AND NOT EXISTS (SELECT 1 FROM sync_outbox o WHERE o.owner_id = sync_tombstones.owner_id AND o.app_id = sync_tombstones.app_id
         AND o.entity_kind = sync_tombstones.entity_kind AND o.entity_id = sync_tombstones.entity_id AND o.status != 'acked')
       AND NOT EXISTS (SELECT 1 FROM sync_conflicts c WHERE c.owner_id = sync_tombstones.owner_id AND c.app_id = sync_tombstones.app_id
         AND c.entity_kind = sync_tombstones.entity_kind AND c.entity_id = sync_tombstones.entity_id) LIMIT ?`,
      [...owner, now - SYNC_TOMBSTONE_RETENTION_MS, slice],
    );
    for (const r of rows) {
      await tx.run('DELETE FROM sync_tombstones WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?', [...owner, r.entity_kind, r.entity_id]);
    }
    report.tombstones += rows.length;
    return rows.length;
  });
  if (!tombs) return report;

  // Partial content that no pending conflict refers to is reconstructible.
  report.orphans = await db.withTransaction(async (tx) => {
    const needed = new Set<string>();
    let after = '';
    for (;;) {
      const rows = await metaRange(tx, META.pendingConflict, after, 100);
      for (const r of rows) needed.add((JSON.parse(r.value) as { remote: { digest: string } }).remote.digest);
      if (rows.length < 100) break;
      after = rows[rows.length - 1]!.key;
    }
    const chunks = await tx.getAll<{ key: string }>('SELECT key FROM sync_meta WHERE key >= ? AND key < ?', [META.chunk, META.chunk.slice(0, -1) + ';']);
    let n = 0;
    for (const { key } of chunks) {
      if (needed.has(key.slice(META.chunk.length, META.chunk.length + 64))) continue;
      await tx.run('DELETE FROM sync_meta WHERE key = ?', [key]);
      n++;
    }
    await writeSyncMeta(tx, META.maintenance, String(now));
    return n;
  });
  report.done = true;
  return report;
}

/** Maintenance is due once a day, or when acknowledged payloads accumulate. */
export async function syncMaintenanceDue(db: OpeningsSqlDatabase, now = Date.now()): Promise<boolean> {
  const last = Number((await readSyncMeta(db, META.maintenance)) ?? '0');
  return now - last >= 24 * 60 * 60 * 1000 || now < last;
}
