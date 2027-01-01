/**
 * Settles operations from server results.
 *
 * Invariants:
 * - An operation whose outcome is unknown keeps its identity and content.
 * - A conflict descriptor is stored before its content is fetched, and the
 *   operation stays unsettled until that content is verified and stored.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  acknowledgeSyncOp, markSyncOpBlocked, markSyncOpConflict, markSyncOpInFlight, markSyncOpRetry, syncVersionId, type SyncOutboxRow,
} from '../outbox.ts';
import { ARCHIVED_PAYLOAD, META } from '../technical.ts';
import { remoteOpFromOutbox } from './adapter.ts';
import type { Applier } from './applier.ts';
import { dropPendingConflict, pendingConflicts, recordConflict, savePendingConflict, type PendingConflict } from './conflicts.ts';
import { dropChunks, fetchVersions, type ContentContext } from './content.ts';
import { opRef, utf8Length, type SyncTransportError, type OpResult, type ReconcileMode, type RemoteEntity } from './contract.ts';
import { tooLarge } from './limits.ts';
import { HEAD_COLUMNS, keyOf, type SyncStore } from './store.ts';
import { checkLookup, InvalidSyncResponse } from './validate.ts';

export type ReceiptHooks = {
  version: number;
  invalid: (row: SyncOutboxRow) => Promise<string | null>;
  check: (e: Pick<RemoteEntity, 'entityKind' | 'payloadVersion'>) => void;
  report: { pushed: number; conflicts: number; rejected: number };
  archiveAcks: boolean;
};

export class Receipts {
  private readonly store: SyncStore;
  private readonly applier: Applier;
  private readonly content: ContentContext;
  private readonly hooks: ReceiptHooks;
  /** Conflicts whose content could not be requested in this cycle. Their descriptors stay stored. */
  readonly blocked = new Set<string>();
  blockedError: SyncTransportError | null = null;

  constructor(store: SyncStore, applier: Applier, content: ContentContext, hooks: ReceiptHooks) {
    this.store = store;
    this.applier = applier;
    this.content = content;
    this.hooks = hooks;
  }

  async isolate(tx: OpeningsSqlDatabase, row: SyncOutboxRow, code: string) {
    await markSyncOpBlocked(tx, row.op_id, `isolated:${code}:${utf8Length(row.payload)}`, this.store.scope);
    this.hooks.report.rejected += 1;
  }

  /** Records one result for an in-flight operation. */
  async settleIn(tx: OpeningsSqlDatabase, row: SyncOutboxRow, result: OpResult) {
    const { scope } = this.store;
    const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [row.op_id]);
    if (now?.status !== 'in_flight') return;
    if (result.outcome === 'applied' || result.outcome === 'converged') {
      await acknowledgeSyncOp(tx, row.op_id, result.proof, scope, result.revision);
      if (this.hooks.archiveAcks) await tx.run(`UPDATE sync_outbox SET payload = ? WHERE op_id = ? AND status = 'acked'`, [ARCHIVED_PAYLOAD, row.op_id]);
      await tx.run('UPDATE sync_checkpoint SET push_seq = MAX(push_seq, ?) WHERE owner_id = ? AND app_id = ?', [row.seq, ...this.store.owner]);
      this.hooks.report.pushed += 1;
    } else if (result.outcome === 'conflict') {
      if (result.remote) {
        await savePendingConflict(tx, { opId: row.op_id, reason: result.reason, remote: result.remote, spaceEpoch: this.applier.spaceEpoch });
        await markSyncOpRetry(tx, row.op_id, 'conflict_pending', scope);
        return;
      }
      await this.conflict(tx, row, result.reason, null);
    } else if (result.outcome === 'rejected') {
      await this.isolate(tx, row, result.code);
    } else if (result.outcome === 'deferred') {
      await markSyncOpRetry(tx, row.op_id, result.code, scope);
    }
  }

  private async conflict(tx: OpeningsSqlDatabase, row: SyncOutboxRow, reason: string, remote: RemoteEntity | null) {
    await markSyncOpConflict(tx, row.op_id, { payload: '', revision: 0 }, this.store.scope);
    await tx.run('UPDATE sync_outbox SET last_error = ? WHERE op_id = ?', [reason, row.op_id]);
    const local = await syncVersionId(row, row.digest);
    if (remote) await this.applier.conflict(tx, { id: row.op_id, opId: row.op_id, reason, local, remote });
    else await recordConflict(this.store, tx, { id: row.op_id, kind: row.entity_kind, entityId: row.entity_id, opId: row.op_id, reason, spaceEpoch: this.applier.spaceEpoch, local, remote: null });
    this.hooks.report.conflicts += 1;
  }

  /** Fetches the content of every stored conflict descriptor. */
  async resolveConflicts() {
    let after = '';
    for (;;) {
      const batch = await pendingConflicts(this.store.db, after);
      if (!batch.length) return;
      after = batch[batch.length - 1]!.opId;
      const byRef = new Map(batch.map((p) => [p.remote, p]));
      const live: PendingConflict[] = [];
      for (const p of batch) {
        const row = await this.store.db.getFirst<SyncOutboxRow>(`SELECT ${HEAD_COLUMNS} FROM sync_outbox WHERE op_id = ?`, [p.opId]);
        if (!row || row.status === 'acked' || row.entity_kind !== p.remote.entityKind || row.entity_id !== p.remote.entityId) {
          await this.store.transaction(async (tx) => { await dropPendingConflict(tx, p.opId); await dropChunks(tx, p.remote); });
          continue;
        }
        this.hooks.check(p.remote);
        if (!this.blocked.has(keyOf(p.remote.entityKind, p.remote.entityId))) live.push(p);
      }
      await fetchVersions(this.content, live.map((p) => p.remote), async (ref, entity) => {
        const p = byRef.get(ref)!;
        if (!entity) {
          // The server dropped this version. Ask for the receipt again on the next cycle.
          await this.store.transaction((tx) => dropPendingConflict(tx, p.opId));
          throw new InvalidSyncResponse('conflict_version_unavailable');
        }
        await this.store.transaction(async (tx) => {
          const row = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [p.opId]);
          if (row?.status === 'retry') {
            await markSyncOpInFlight(tx, row.op_id, this.store.scope);
            await this.conflict(tx, row, p.reason, entity);
          } else if (row) {
            // Held meanwhile, for instance by a restore: keep the original remote version.
            const local = await syncVersionId(row, row.digest);
            await this.applier.conflict(tx, { id: row.op_id, opId: row.op_id, reason: p.reason, local, remote: entity });
          }
          await dropPendingConflict(tx, p.opId);
          await dropChunks(tx, p.remote);
        });
      }, (ref, error) => {
        this.blocked.add(keyOf(ref.entityKind, ref.entityId));
        this.blockedError = error;
      });
    }
  }

  /** Operations that may have reached the server are settled from their receipts. */
  async settleSent(mode: ReconcileMode | null) {
    await this.resolveConflicts();
    const { store } = this;
    const { limits, transport, scope } = this.content;
    let after = 0;
    for (;;) {
      const size = limits.get('lookup');
      const heads = await store.db.getAll<SyncOutboxRow>(
        `SELECT ${HEAD_COLUMNS} FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND attempt_count > 0 AND seq > ?
           AND (status='retry' OR (status='conflict' AND restore_epoch<? AND origin_install_id=?
             AND EXISTS (SELECT 1 FROM sync_meta WHERE key=? || sync_outbox.op_id)))
           AND NOT EXISTS (SELECT 1 FROM sync_meta m WHERE m.key = ? || sync_outbox.op_id)
           AND NOT EXISTS (SELECT 1 FROM sync_outbox p WHERE p.owner_id = sync_outbox.owner_id AND p.app_id = sync_outbox.app_id
             AND p.entity_kind = sync_outbox.entity_kind AND p.entity_id = sync_outbox.entity_id AND p.seq < sync_outbox.seq AND p.status != 'acked')
         ORDER BY seq LIMIT ?`,
        [...store.owner, after, store.epoch, store.installId, META.obligation, META.pendingConflict, size],
      );
      if (!heads.length) return;
      const batch: SyncOutboxRow[] = [];
      for (const head of heads) {
        const row = await store.load(store.db, head);
        const code = await this.hooks.invalid(row);
        if (code) { await store.transaction((tx) => this.isolate(tx, row, code)); continue; }
        row.payload = '';
        batch.push(row);
      }
      const last = Number(heads[heads.length - 1]!.seq);
      if (!batch.length) { after = last; continue; }
      const refs = batch.map((row) => opRef(remoteOpFromOutbox(row, this.hooks.version)));
      let results: Array<OpResult | null>;
      try {
        const response = await transport.lookup({ ...scope, ops: refs });
        await checkLookup(response, refs);
        for (const r of response.results) if (r?.outcome === 'conflict' && r.remote) this.hooks.check(r.remote);
        results = response.results;
      } catch (error) {
        if (tooLarge(error) && (await limits.shrink('lookup', refs.length))) continue;
        throw error;
      }
      await limits.succeeded('lookup');
      await store.transaction(async (tx) => {
        for (let i = 0; i < batch.length; i++) {
          const current = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [batch[i]!.op_id]);
          if (!current || current.digest!==batch[i]!.digest || current.status!==batch[i]!.status) continue;
          const result = results[i];
          if (current.status==='conflict') {
            // A restored pin is never eligible for push. Only a validated
            // receipt can complete the original transmission, inside this tx.
            if (result?.outcome==='applied' || result?.outcome==='converged') {
              await tx.run("UPDATE sync_outbox SET status='in_flight' WHERE op_id=? AND status='conflict'",[current.op_id]);
              await this.settleIn(tx,current,result);
            }
            continue;
          }
          if (current.status!=='retry') continue;
          if (result) {
            await markSyncOpInFlight(tx, current.op_id, store.scope);
            await this.settleIn(tx, current, result);
          } else if (mode === 'restore' || mode === 'expired' || mode === 'discontinuity') {
            await this.applier.hold(tx, current, mode === 'discontinuity' ? 'remote_discontinuity' : 'unconfirmed_after_reconcile', mode === 'restore' ? 'restored' : 'local');
          }
        }
      });
      await this.resolveConflicts();
      after = last;
    }
  }
}
