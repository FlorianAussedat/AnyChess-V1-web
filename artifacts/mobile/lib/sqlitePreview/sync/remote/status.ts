/**
 * Business state of synchronisation, derived from what is durably stored.
 * `synced` is reported only when nothing local is unpublished, unresolved or waiting.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { openPage } from '../conflictState.ts';
import { assertSyncScope } from '../outbox.ts';
import { META, metaCount } from '../technical.ts';
import { readPublicationConsent, type ConsentState } from './consent.ts';
import { syncErrorDisposition, type SyncErrorCause, type SyncErrorCode } from './contract.ts';
import { readRetryDeadline } from './limits.ts';
import { SYNC_META_REMOTE_MODE, SYNC_META_REPAIR } from './store.ts';

export type SyncBusinessState =
  | 'synced' | 'syncing' | 'incomplete' | 'dependencies' | 'consent_pending' | 'consent_deferred'
  | 'conflicts' | 'temporary_error' | 'quota' | 'intervention';

export type SyncStatus = {
  state: SyncBusinessState;
  /** Every condition that applies, most urgent first. */
  conditions: SyncBusinessState[];
  pending: number;
  uncertain: number;
  waiting: number;
  deferred: number;
  isolated: number;
  conflicts: number;
  dependencies: number;
  /** Waiting dependencies explicitly declared abandoned. */
  abandoned: number;
  consent: ConsentState;
  error: { code: SyncErrorCode; reason: SyncErrorCause } | null;
  retryAt: number | null;
  lastSyncedAt: number | null;
  /** True while an interrupted pull or reconciliation still has pages to apply. */
  resumePending: boolean;
};

type Last = { error: SyncStatus['error']; deferred: number; waiting: number; lastSyncedAt: number | null; at: number };

export async function recordCycleOutcome(db: OpeningsSqlDatabase, outcome: Omit<Last, 'lastSyncedAt'> & { synced: boolean }) {
  const prev = await last(db);
  const next: Last = { error: outcome.error, deferred: outcome.deferred, waiting: outcome.waiting, at: outcome.at,
    lastSyncedAt: outcome.synced ? outcome.at : (prev?.lastSyncedAt ?? null) };
  await writeSyncMeta(db, META.status, JSON.stringify(next));
}

async function last(db: OpeningsSqlDatabase): Promise<Last | null> {
  try { return JSON.parse((await readSyncMeta(db, META.status)) ?? 'null') as Last | null; } catch { return null; }
}

export async function readSyncStatus(db: OpeningsSqlDatabase, ownerId: string, running = false): Promise<SyncStatus> {
  const scope = await assertSyncScope(db, ownerId);
  const owner = [scope.ownerId, scope.appId];
  const counts = new Map((await db.getAll<{ status: string; n: number }>(
    `SELECT status, COUNT(*) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status != 'acked' GROUP BY status`, owner,
  )).map((r) => [r.status, Number(r.n)]));
  const count = async (sql: string) => Number((await db.getFirst<{ n: number }>(sql, owner))?.n ?? 0);
  const quota = await count(`SELECT COUNT(*) AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'retry' AND last_error = 'quota_exceeded'`);
  let cursor: {entity_kind:string;entity_id:string}|undefined;
  let conflictEntities = 0;
  do {
    const page = await openPage(db,scope.ownerId,scope.appId,cursor);
    conflictEntities += page.open.length;
    cursor = page.next;
  } while (cursor);
  const legacyPending = await db.getFirst(
    `SELECT 1 FROM sync_meta WHERE key>=? AND key<? AND
       CASE WHEN json_valid(value) THEN json_extract(value,'$.status')='pending_publish'
         AND coalesce(json_array_length(value,'$.publication'),0)=0 ELSE 1 END LIMIT 1`,
    [META.resolution,'conflict_resolution;']);
  const pendingConflict = await metaCount(db, META.pendingConflict);
  const dependencies = await metaCount(db, META.dependency);
  const abandoned = await metaCount(db, META.abandoned);
  const consent = await readPublicationConsent(db, ownerId);
  const checkpoint = await db.getFirst<{ invalidated: number }>('SELECT invalidated FROM sync_checkpoint WHERE owner_id = ? AND app_id = ?', owner);
  const reconciling = (await readSyncMeta(db, SYNC_META_REMOTE_MODE)) !== null || (await readSyncMeta(db, SYNC_META_REPAIR)) === '1';
  const resumePending = reconciling || (await readSyncMeta(db, META.resume)) !== null || (await readSyncMeta(db, META.reconcile)) !== null;
  const outcome = await last(db);
  const retry = await readRetryDeadline(db);
  const pending = counts.get('pending') ?? 0;
  const uncertain = (counts.get('retry') ?? 0) + (counts.get('in_flight') ?? 0);
  const isolated = counts.get('blocked') ?? 0;
  const error = outcome?.error ?? null;
  const deferred = Math.max(quota, outcome?.deferred ?? 0);

  const conditions: SyncBusinessState[] = [];
  const add = (c: SyncBusinessState, on: unknown) => { if (on) conditions.push(c); };
  const disposition = error ? syncErrorDisposition(error.code) : null;
  add('intervention', isolated > 0 || abandoned > 0 || disposition === 'stop' || disposition === 'refresh_session');
  add('quota', deferred > 0 || error?.code === 'quota_exceeded');
  add('temporary_error', error && error.code !== 'quota_exceeded' && (disposition === 'retry' || disposition === 'reconcile'));
  add('consent_deferred', consent === 'deferred');
  add('consent_pending', consent === 'pending');
  add('conflicts', conflictEntities > 0 || (counts.get('conflict') ?? 0) > 0 || pendingConflict > 0);
  add('dependencies', dependencies > 0);
  add('incomplete', Boolean(legacyPending) || (await metaCount(db, META.obligation)) > 0 || pending > 0 || uncertain > 0 || resumePending || !checkpoint || Number(checkpoint.invalidated) || !outcome);
  add('syncing', running);
  const state: SyncBusinessState = running ? 'syncing' : (conditions[0] ?? 'synced');
  return {
    state, conditions, pending, uncertain, waiting: outcome?.waiting ?? 0, deferred, isolated,
    conflicts: conflictEntities + pendingConflict, dependencies, abandoned, consent, error,
    retryAt: retry && retry.at > 0 && error ? retry.at : null, lastSyncedAt: outcome?.lastSyncedAt ?? null, resumePending,
  };
}
