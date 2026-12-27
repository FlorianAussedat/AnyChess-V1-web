/**
 * Remote entities that cannot be applied yet. Each one is a row of sync_meta
 * committed in the same transaction as the pull cursor, so the cursor may pass
 * it. Only the rows related to the current page are loaded.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { assertSyncScope } from '../outbox.ts';
import { META, metaCount, metaKeys } from '../technical.ts';
import { entityParent, type RemoteEntity } from './contract.ts';
import { keyOf } from './store.ts';
import { checkEntity, InvalidSyncResponse } from './validate.ts';

const INDEX = 'remote_wait:';

/** Keys whose arrival may unblock `e`. */
export function waitKeys(e: RemoteEntity): string[] {
  const self = keyOf(e.entityKind, e.entityId);
  const out = new Set<string>();
  if (e.entityKind === 'annotation') {
    const cut = e.entityId.lastIndexOf(':');
    if (cut > 0) out.add(keyOf('game', e.entityId.slice(0, cut)));
  }
  if (e.entityKind === 'game') out.add(self);
  if (e.deleted) out.add(self);
  else {
    try {
      const p = entityParent(e.entityKind, e.entityId, e.payload, e.payloadVersion);
      if (p) out.add(keyOf(p.kind, p.id));
    } catch {
      /* validated elsewhere */
    }
  }
  return [...out];
}

/** Keys that the application of `e` may release. */
export function releaseKeys(e: RemoteEntity): string[] {
  return [keyOf(e.entityKind, e.entityId), ...waitKeys(e)];
}

const indexKey = (wait: string, dep: string) => `${INDEX}${JSON.stringify([wait, dep])}`;

export async function readDependency(db: OpeningsSqlDatabase, k: string): Promise<RemoteEntity | null> {
  const raw = await readSyncMeta(db, META.dependency + k);
  if (raw === null) return null;
  const e = JSON.parse(raw) as RemoteEntity;
  if (keyOf(e.entityKind, e.entityId) !== k) throw new InvalidSyncResponse('dependency_key');
  return e;
}

export async function putDependency(tx: OpeningsSqlDatabase, e: RemoteEntity) {
  const k = keyOf(e.entityKind, e.entityId);
  const prev = await readDependency(tx, k);
  if (prev) for (const w of waitKeys(prev)) await tx.run('DELETE FROM sync_meta WHERE key = ?', [indexKey(w, k)]);
  if (prev && (prev.revision !== e.revision || prev.digest !== e.digest)) await tx.run('DELETE FROM sync_meta WHERE key = ?', [META.abandoned + k]);
  await writeSyncMeta(tx, META.dependency + k, JSON.stringify(e));
  for (const w of waitKeys(e)) await writeSyncMeta(tx, indexKey(w, k), '1');
}

export async function dropDependency(tx: OpeningsSqlDatabase, e: RemoteEntity) {
  const k = keyOf(e.entityKind, e.entityId);
  for (const w of waitKeys(e)) await tx.run('DELETE FROM sync_meta WHERE key = ?', [indexKey(w, k)]);
  await tx.run('DELETE FROM sync_meta WHERE key IN (?, ?)', [META.dependency + k, META.abandoned + k]);
}

export async function waitingOn(db: OpeningsSqlDatabase, wait: string, limit = 2000): Promise<string[]> {
  const prefix = `${INDEX}${JSON.stringify([wait]).slice(0, -1)},`;
  const rows = await db.getAll<{ key: string }>('SELECT key FROM sync_meta WHERE key >= ? AND key < ? LIMIT ?', [prefix, prefix + '\uffff', limit]);
  return rows.map((r) => (JSON.parse(r.key.slice(INDEX.length)) as [string, string])[1]);
}

export const dependencyCount = (db: OpeningsSqlDatabase) => metaCount(db, META.dependency);

export async function* dependencyKeys(db: OpeningsSqlDatabase): AsyncGenerator<string[]> {
  let after = '';
  for (;;) {
    const rows = await metaKeys(db, META.dependency, after, 100);
    if (!rows.length) return;
    after = rows[rows.length - 1]!.key;
    yield rows.map((r) => r.key.slice(META.dependency.length));
  }
}

/** Validates stored dependencies once per cycle in bounded slices and rebuilds a missing index. */
export async function checkDependencies(db: OpeningsSqlDatabase, check: (e: RemoteEntity) => void): Promise<number> {
  let n = 0;
  for await (const keys of dependencyKeys(db)) {
    const missing: RemoteEntity[] = [];
    for (const k of keys) {
      const e = (await readDependency(db, k))!;
      await checkEntity(e);
      check(e);
      n++;
      for (const w of waitKeys(e)) if ((await readSyncMeta(db, indexKey(w, k))) === null) { missing.push(e); break; }
    }
    if (missing.length) await db.withTransaction(async (tx) => { for (const e of missing) await putDependency(tx, e); });
  }
  return n;
}

export async function clearDependencies(tx: OpeningsSqlDatabase) {
  for (const p of [META.dependency, INDEX, META.abandoned]) {
    await tx.run('DELETE FROM sync_meta WHERE key >= ? AND key < ?', [p, p.slice(0, -1) + ';']);
  }
}

export type WaitingDependency = { entityKind: string; entityId: string; revision: number; digest: string; originInstallId: string; waitsFor: string[]; abandoned: boolean };

/** Lists waiting dependencies a page at a time. */
export async function listDependencies(db: OpeningsSqlDatabase, ownerId: string, after = '', limit = 50): Promise<WaitingDependency[]> {
  await assertSyncScope(db, ownerId);
  const out: WaitingDependency[] = [];
  for (const { key } of await metaKeys(db, META.dependency, after ? META.dependency + after : '', limit)) {
    const k = key.slice(META.dependency.length);
    const e = (await readDependency(db, k))!;
    out.push({ entityKind: e.entityKind, entityId: e.entityId, revision: e.revision, digest: e.digest, originInstallId: e.originInstallId,
      waitsFor: waitKeys(e), abandoned: (await readSyncMeta(db, META.abandoned + k)) !== null });
  }
  return out;
}

/**
 * Explicit statement that the publisher of a waiting version will not finish.
 * Nothing is discarded: the waiting version stays stored, the last coherent
 * local content stays in place, and a later arrival of the missing counterpart
 * still completes the publication. Only the status changes to intervention.
 */
export async function markDependencyAbandoned(db: OpeningsSqlDatabase, ownerId: string, kind: string, id: string, revision: number) {
  await db.withTransaction(async (tx) => {
    await assertSyncScope(tx, ownerId);
    const k = keyOf(kind, id);
    const e = await readDependency(tx, k);
    if (!e || e.revision !== revision) throw new SqlitePreviewError('sqlitepreview_remote_sync_dependency_changed');
    await writeSyncMeta(tx, META.abandoned + k, JSON.stringify({ revision: e.revision, digest: e.digest }));
  });
}
