/**
 * Sliced treatment of local entities absent from the server.
 * Every slice re-reads consent and the current local state of each entity.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { currentInstallAndEpoch, readResolution } from '../conflictState.ts';
import { parseAnnotationId } from '../payload.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { recordSyncMutation, syncPayloadDigest, syncSequenceFloor, type SyncOutboxRow } from '../outbox.ts';
import type { SyncConflictOrigin, SyncEntityKind } from '../schema.ts';
import { META, metaCount, metaRange } from '../technical.ts';
import { rankOf, scanLocal, type LocalEntity } from './adapter.ts';
import type { Applier } from './applier.ts';
import { consentWithheld, readPublicationConsent, type ConsentState } from './consent.ts';
import { isMassDelete, type RemoteEntity } from './contract.ts';
import { Slice, wasSeen, writeProgress, type ReconcileProgress, type SliceBudget } from './progress.ts';
import { HEAD_COLUMNS, keyOf, splitKey, yieldToLocal, type StateRow, type SyncStore } from './store.ts';

export type ReconcileHooks = {
  version: number;
  budget: SliceBudget;
  report: { seeded: number; conflicts: number; consent: ConsentState };
  /** Called between slices. */
  between?: (phase: string) => Promise<void>;
};

const vanishKey = (kind: string, id: string) => `${META.vanished}${9 - Math.min(rankOf(kind), 9)}:${keyOf(kind, id)}`;

// Only a newly reviewed, never-sent copy of this restore epoch may be
// absent in a restore snapshot. Never relax the discontinuity path.
async function explicitCopy(tx:OpeningsSqlDatabase, op:SyncOutboxRow) {
  if (op.status!=='pending' || op.attempt_count || op.base_revision || op.ack_proof) return false;
  const parent = op.entity_kind==='annotation'? parseAnnotationId(op.entity_id)?.gameId:op.entity_id;
  if (!parent?.startsWith('copy_')) return false;
  const identity = await currentInstallAndEpoch(tx);
  if (op.restore_epoch!==identity.restoreEpoch || op.origin_install_id!==identity.installId) return false;
  const pin = await readSyncMeta(tx,META.obligation+op.op_id);
  if (!pin) return false;
  let decision = await readResolution(tx,op.entity_kind,op.entity_id);
  if (decision?.id!==pin) {
    // A copy first created *after* restoration has no conflict headers
    // of its own. Its authorizing manifest belongs to the original.
    const parentDecision = await tx.getFirst<{value:string}>(
      `SELECT value FROM sync_meta WHERE key>=? AND key<? AND
        CASE WHEN json_valid(value) THEN json_extract(value,'$.id')=? ELSE 0 END LIMIT 1`,
      [META.resolution,'conflict_resolution;',pin]);
    if (!parentDecision) return false;
    decision = JSON.parse(parentDecision.value);
  }
  return decision?.status==='pending_publish' && decision.restoreEpoch===identity.restoreEpoch &&
    decision.installId===identity.installId && decision.copyIds.includes(parent) &&
    decision.id===pin &&
    decision.publication?.some(ref=>ref.id===op.op_id && ref.digest===op.digest);
}

export class LocalReconciler {
  private readonly store: SyncStore;
  private readonly applier: Applier;
  private readonly hooks: ReconcileHooks;

  constructor(store: SyncStore, applier: Applier, hooks: ReconcileHooks) {
    this.store = store;
    this.applier = applier;
    this.hooks = hooks;
  }

  private async consent(tx: OpeningsSqlDatabase) {
    this.hooks.report.consent = await readPublicationConsent(tx, this.store.scope.ownerId);
    return !consentWithheld(this.hooks.report.consent);
  }

  private async pause(phase: string) {
    await this.hooks.between?.(phase);
    await yieldToLocal();
  }

  /** Holds every open operation after a discontinuity, in slices. */
  async holdAll() {
    for (;;) {
      const n = await this.store.transaction(async (tx) => {
        const rows = await tx.getAll<SyncOutboxRow>(
          `SELECT ${HEAD_COLUMNS} FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq LIMIT ?`,
          [...this.store.owner, this.hooks.budget.rows],
        );
        const done = new Set<string>();
        for (const op of rows) {
          const k = keyOf(op.entity_kind, op.entity_id);
          if (done.has(k)) continue;
          done.add(k);
          await this.applier.hold(tx, op, 'remote_discontinuity');
        }
        return rows.length;
      });
      if (!n) return;
      await this.pause('hold');
    }
  }

  /** Local entities that a first publication would send, whatever their outbox state. */
  async unpublished(): Promise<number> {
    const { store } = this;
    let n = 0;
    let after: string | null = null;
    do {
      const step = await scanLocal(this.applier.adapter, store.db, after, 200, false);
      for (const e of step.entities) {
        if (await store.hasOpenOps(store.db, e.entityKind, e.entityId)) continue;
        if (!(await wasSeen(store.db, e.entityKind, e.entityId))) n++;
      }
      after = step.next;
    } while (after !== null);
    const ops = await store.db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM (SELECT DISTINCT entity_kind, entity_id FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status IN ('pending', 'retry', 'in_flight'))`,
      store.owner,
    );
    return n + Number(ops?.n ?? 0);
  }

  /** Runs the remaining local phases. Returns false when consent was withdrawn. */
  async run(p: ReconcileProgress): Promise<boolean> {
    const { store } = this;
    const mode = p.mode;
    const origin: SyncConflictOrigin = mode === 'restore' ? 'restored' : 'local';
    if (p.phase === 'scan' && p.after === null && p.scanSeq === 0) {
      p.scanSeq = await syncSequenceFloor(store.db);
      await store.transaction((tx) => writeProgress(tx, p));
    }
    while (p.phase === 'scan') {
      const next = { ...p };
      const ok = await store.transaction(async (tx) => {
        if (!(await this.consent(tx))) return false;
        const slice = new Slice(this.hooks.budget);
        do {
          const step = await scanLocal(this.applier.adapter, tx, next.after, 8);
          for (const local of step.entities) {
            slice.add(local.payload.length);
            await this.examine(tx, next, local, origin);
          }
          next.after = step.next;
          if (next.after === null) { next.phase = 'vanish'; break; }
        } while (!slice.full);
        await writeProgress(tx, next);
        return true;
      });
      if (!ok) return false;
      Object.assign(p, next);
      await this.pause('scan');
    }

    if (p.phase === 'vanish') {
      if (p.mass === null) {
        const count = await metaCount(store.db, META.vanished);
        const next = { ...p, mass: isMassDelete(count, p.synced) };
        await store.transaction((tx) => writeProgress(tx, next));
        Object.assign(p, next);
      }
      // Children first. A parent still blocked by a child is retried on a later pass.
      let progressed = true;
      while (progressed) {
        progressed = false;
        let after = '';
        for (;;) {
          const rows = await metaRange(store.db, META.vanished, after, this.hooks.budget.rows);
          if (!rows.length) break;
          after = rows[rows.length - 1]!.key;
          const ok = await store.transaction(async (tx) => {
            if (!(await this.consent(tx))) return false;
            for (const row of rows) {
              if (await this.vanish(tx, p, row.key, row.value, origin, false)) progressed = true;
            }
            return true;
          });
          if (!ok) return false;
          this.applier.adapter.committed?.();
          await this.pause('vanish');
        }
      }
      for (;;) {
        const rows = await metaRange(store.db, META.vanished, '', this.hooks.budget.rows);
        if (!rows.length) break;
        const ok = await store.transaction(async (tx) => {
          if (!(await this.consent(tx))) return false;
          for (const row of rows) await this.vanish(tx, p, row.key, row.value, origin, true);
          return true;
        });
        if (!ok) return false;
        await this.pause('vanish');
      }
      const next: ReconcileProgress = { ...p, phase: 'orphans' };
      await store.transaction((tx) => writeProgress(tx, next));
      Object.assign(p, next);
    }

    while (p.phase === 'orphans') {
      const next = { ...p };
      const ok = await store.transaction(async (tx) => {
        if (!(await this.consent(tx))) return false;
        const done = await this.orphans(tx, next, origin, this.hooks.budget.rows);
        if (done) next.phase = 'finalize';
        await writeProgress(tx, next);
        return true;
      });
      if (!ok) return false;
      Object.assign(p, next);
      await this.pause('orphans');
    }
    return true;
  }

  private async examine(tx: OpeningsSqlDatabase, p: ReconcileProgress, local: LocalEntity, origin: SyncConflictOrigin) {
    const { store } = this;
    const { entityKind: kind, entityId: id } = local;
    const state = await store.state(tx, kind, id);
    if (Number(state?.base_revision ?? 0) > 0) p.synced += 1;
    if ((await wasSeen(tx, kind, id)) || (await store.inConflict(tx, kind, id))) return;
    const ops = await store.openOps(tx, kind, id);
    const known = Number(state?.base_revision ?? 0) > 0 || Number(state?.remote_revision ?? 0) > 0;
    if (p.mode==='restore' && !known && ops.length===1 && await explicitCopy(tx,ops[0]!) &&
        await syncPayloadDigest(local.payload)===ops[0]!.digest) return;
    if (p.mode === 'initial' && !known) {
      if (!ops.length) {
        await recordSyncMutation(tx, { ownerId: store.scope.ownerId, entityKind: kind, entityId: id, opKind: 'create', localRevision: 1, payload: local.payload });
        this.hooks.report.seeded += 1;
      }
      return;
    }
    const reason = p.mode === 'discontinuity' ? 'remote_discontinuity' : 'absent_remotely';
    if (ops.length) {
      await this.applier.hold(tx, ops[0]!, reason, origin);
      return;
    }
    const digest = await syncPayloadDigest(local.payload);
    // Absence only means an expired tombstone when tombstones were actually compacted.
    if (p.mode !== 'discontinuity' && p.floor > 0 && Number(state?.base_revision ?? 0) > 0 && state!.digest === digest) {
      await writeSyncMeta(tx, vanishKey(kind, id), digest);
      return;
    }
    await store.rememberLocal(tx, kind, id, local.payload, Number(state?.local_revision ?? 0), origin, reason);
    this.hooks.report.conflicts += 1;
  }

  private gone(kind: string, id: string, state: StateRow, digest: string): RemoteEntity {
    return {
      entityKind: kind, entityId: id, revision: Number(state.remote_revision ?? state.base_revision),
      changeSeq: 0, deleted: true, payloadVersion: this.hooks.version, payload: '', digest, originInstallId: '', anchor: '',
    };
  }

  private async vanish(tx: OpeningsSqlDatabase, p: ReconcileProgress, key: string, digest: string, origin: SyncConflictOrigin, final: boolean) {
    const { store } = this;
    const [kind, id] = splitKey(key.slice(META.vanished.length + 2));
    const drop = async () => { await tx.run('DELETE FROM sync_meta WHERE key = ?', [key]); return true; };
    const local = await this.applier.adapter.read(tx, kind as SyncEntityKind, id);
    const state = await store.state(tx, kind, id);
    if (!local || !state || (await store.inConflict(tx, kind, id))) return drop();
    const ops = await store.openOps(tx, kind, id);
    if (ops.length) {
      await this.applier.hold(tx, ops[0]!, 'absent_remotely', origin);
      return drop();
    }
    const keep = async (reason: string) => {
      await store.rememberLocal(tx, kind, id, local.payload, Number(state.local_revision), origin, reason);
      this.hooks.report.conflicts += 1;
      return drop();
    };
    if (state.digest !== digest || (await syncPayloadDigest(local.payload)) !== digest) return keep('absent_remotely');
    if (p.mass) return keep('mass_absence');
    const gone = this.gone(kind, id, state, digest);
    const blocked = this.applier.adapter.blocked ? await this.applier.adapter.blocked(tx, gone) : null;
    if (blocked) return final ? keep(blocked) : false;
    await this.applier.adopt(tx, gone, true);
    return drop();
  }

  /**
   * Open operations on entities the server does not have. This also catches
   * operations recorded while the scan was running.
   */
  async orphans(tx: OpeningsSqlDatabase, p: ReconcileProgress, origin: SyncConflictOrigin, limit: number): Promise<boolean> {
    const { store } = this;
    const rows = await tx.getAll<SyncOutboxRow>(
      `SELECT ${HEAD_COLUMNS} FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND seq > ? AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq LIMIT ?`,
      [...store.owner, p.orphanSeq, limit],
    );
    for (const op of rows) {
      p.orphanSeq = Number(op.seq);
      if (await wasSeen(tx, op.entity_kind, op.entity_id)) continue;
      if (p.mode === 'initial' && Number(op.base_revision) === 0) continue;
      if (p.mode==='restore' && await explicitCopy(tx,op)) {
        const live = await this.applier.adapter.read(tx,op.entity_kind as SyncEntityKind,op.entity_id);
        if (live && await syncPayloadDigest(live.payload)===op.digest) continue;
      }
      const now = await tx.getFirst<{ status: string }>('SELECT status FROM sync_outbox WHERE op_id = ?', [op.op_id]);
      if (now?.status !== op.status) continue;
      if (p.mode === 'initial' && (await this.applier.adapter.read(tx, op.entity_kind as SyncEntityKind, op.entity_id))) continue;
      await this.applier.hold(tx, op, p.mode === 'discontinuity' ? 'remote_discontinuity' : 'absent_remotely', origin);
    }
    return rows.length < limit;
  }
}
