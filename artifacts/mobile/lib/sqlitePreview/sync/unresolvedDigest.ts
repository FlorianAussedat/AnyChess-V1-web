import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { portableSha256 } from '../backupStream.ts';
import { META, metaRange } from './technical.ts';

/**
 * Fingerprint of the sync state a backup would carry: the remote space it is
 * attached to, unacknowledged operations and preserved conflict versions. Null
 * when there is none, so databases without sync keep their historical deduplication.
 */
export async function unresolvedSyncDigest(db: OpeningsSqlDatabase): Promise<string | null> {
  const table = await db.getFirst<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_outbox'");
  if (!table) return null;
  const hash = portableSha256();
  const encoder = new TextEncoder();
  let any = false;
  const add = (value: unknown) => { any = true; hash.update(encoder.encode(`${JSON.stringify(value)}\n`)); };
  // A copy taken before the first sync has no continuity record to restore.
  const continuity = await db.getFirst<{ value: string }>("SELECT value FROM sync_meta WHERE key = 'remote_continuity'");
  if (continuity) add(['space', continuity.value.split('.')[1] ?? '']);
  let after = -1;
  for (;;) {
    const rows = await db.getAll<{ seq: number; op_id: string; digest: string; status: string; base_revision: number }>(
      "SELECT seq, op_id, digest, status, base_revision FROM sync_outbox WHERE status <> 'acked' AND seq > ? ORDER BY seq LIMIT 500", [after]);
    for (const r of rows) add([r.op_id, r.digest, r.status, r.base_revision]);
    if (rows.length < 500) break;
    after = rows[rows.length - 1]!.seq;
  }
  let version = '';
  for (;;) {
    const rows = await db.getAll<{ version_id: string; digest: string }>(
      'SELECT version_id, digest FROM sync_conflicts WHERE version_id > ? ORDER BY version_id LIMIT 500', [version]);
    for (const r of rows) add([r.version_id, r.digest]);
    if (rows.length < 500) break;
    version = rows[rows.length - 1]!.version_id;
  }
  for (const prefix of [META.conflict, META.current, META.pendingConflict, META.savedNote, META.resolution, META.attempt, META.obligation]) {
    let key = '';
    for (;;) {
      const rows = await metaRange(db, prefix, key, 10);
      for (const r of rows) add([r.key, r.value]);
      if (rows.length < 10) break;
      key = rows[rows.length - 1]!.key;
    }
  }
  return any ? hash.digest() : null;
}
