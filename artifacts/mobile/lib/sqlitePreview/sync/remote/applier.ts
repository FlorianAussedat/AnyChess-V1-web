/** Applies remote entities to the local database inside the caller's transaction. */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { currentInstallAndEpoch } from '../conflictState.ts';
import { readSyncMeta, writeSyncMeta } from '../migrate.ts';
import { META } from '../technical.ts';
import { parseAnnotationId } from '../payload.ts';
import { holdEntityOps, syncPayloadDigest, syncVersionId, type SyncOutboxRow } from '../outbox.ts';
import type { SyncConflictOrigin, SyncEntityKind } from '../schema.ts';
import type { SyncLocalAdapter } from './adapter.ts';
import { noteCurrent, recordConflict } from './conflicts.ts';
import type { ReconcileMode, RemoteEntity } from './contract.ts';
import { dropDependency, putDependency, readDependency, releaseKeys, waitingOn } from './dependencies.ts';
import { DEFAULT_SLICE, type SliceBudget } from './progress.ts';
import { ENTITY_WHERE, keyOf, yieldToLocal, type SyncStore } from './store.ts';
import { InvalidSyncResponse } from './validate.ts';

export class Applier {
  regressed = false;
  /** Dependencies stored by this cycle and not yet examined at the end of a stream. */
  readonly touched = new Set<string>();
  spaceEpoch = '';
  budget: SliceBudget = DEFAULT_SLICE;
  readonly store: SyncStore;
  readonly adapter: SyncLocalAdapter;
  private readonly onConflict: () => void;

  constructor(store: SyncStore, adapter: SyncLocalAdapter, onConflict: () => void) {
    this.store = store;
    this.adapter = adapter;
    this.onConflict = onConflict;
  }

  async hold(tx: OpeningsSqlDatabase, op: SyncOutboxRow, reason: string, origin: SyncConflictOrigin = 'local') {
    const now = Date.now();
    await tx.run(`UPDATE sync_outbox SET last_error = ? WHERE op_id = ?`, [reason, op.op_id]);
    await holdEntityOps(tx, op, now, origin);
    this.onConflict();
    return syncVersionId(op, op.digest);
  }

  async adopt(tx: OpeningsSqlDatabase, entity: RemoteEntity, write: boolean) {
    const key = this.store.key(entity.entityKind, entity.entityId);
    const state = await this.store.state(tx, entity.entityKind, entity.entityId);
    const revision = Math.max(Number(state?.revision_counter ?? 0), Number(state?.local_revision ?? 0)) + 1;
    const now = Date.now();
    // A parent deletion can arrive pages after its child tombstones. Keep
    // the text even before a local edit. In that case a standalone removal
    // looks identical, so recovery must be opt-in.
    if (write && entity.entityKind === 'game' && entity.deleted) {
      // Only discard provisional notes. A local deletion may have its own proof.
      const key = META.savedNote + entity.entityId;
      await tx.run(
        `DELETE FROM sync_meta WHERE key >= ? AND key < ?
          AND CASE WHEN json_valid(value) THEN json_extract(value, '$.reviewOnly') = 1 ELSE 0 END`,
        [key + ':', key + ';'],
      );
    }
    if (write && entity.entityKind === 'annotation') {
      await tx.run('DELETE FROM sync_meta WHERE key=?', [META.savedNote + entity.entityId]);
    }
    if (write && entity.deleted && entity.entityKind === 'annotation') {
      const id = parseAnnotationId(entity.entityId);
      if (id) {
        const pending = (await this.store.openOps(tx, 'game', id.gameId)).length ||
          await this.store.inConflict(tx, 'game', id.gameId) ||
          await tx.getFirst(`SELECT 1 FROM sync_outbox WHERE owner_id=? AND app_id=? AND entity_kind='annotation'
            AND entity_id>=? AND entity_id<? AND status!='acked' LIMIT 1`,
            [...this.store.owner,id.gameId+':',id.gameId+';']);
        const prior = await this.adapter.read(tx, 'annotation', entity.entityId);
        const parent = await this.store.state(tx, 'game', id.gameId);
        if (prior && parent) await writeSyncMeta(tx, META.savedNote + entity.entityId,
          JSON.stringify({ reviewOnly: !pending, payload: prior.payload, parentDigest: parent.digest,
            parentRevision: parent.local_revision, deletionRevision: entity.revision,
            epoch: (await currentInstallAndEpoch(tx)).restoreEpoch }));
      }
    }
    if (write) await this.adapter.apply(tx, entity);
    await tx.run(
      `INSERT INTO sync_entity_state
        (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at, revision_counter)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
         local_revision = excluded.local_revision, remote_revision = MAX(COALESCE(remote_revision, 0), excluded.remote_revision),
         base_revision = excluded.base_revision, digest = excluded.digest, deleted = excluded.deleted,
         updated_at = excluded.updated_at, revision_counter = excluded.revision_counter`,
      [...key, revision, entity.revision, entity.revision, entity.digest, entity.deleted ? 1 : 0, now, revision],
    );
    if (entity.deleted) {
      await tx.run(
        `INSERT INTO sync_tombstones (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET local_revision = excluded.local_revision`,
        [...key, now, revision],
      );
    } else {
      await tx.run(`DELETE FROM sync_tombstones WHERE ${ENTITY_WHERE}`, key);
    }
  }

  /** Stores both original versions and links them. */
  async conflict(tx: OpeningsSqlDatabase, input: { id: string; opId: string | null; reason: string; local: string | null; remote: RemoteEntity }) {
    const remoteId = await this.store.rememberRemote(tx, input.remote, input.reason);
    await recordConflict(this.store, tx, {
      id: input.id, kind: input.remote.entityKind, entityId: input.remote.entityId, opId: input.opId, reason: input.reason,
      spaceEpoch: this.spaceEpoch, local: input.local, remote: { id: remoteId, entity: input.remote },
    });
  }

  private async diverge(tx: OpeningsSqlDatabase, op: SyncOutboxRow, entity: RemoteEntity, reason: string, origin: SyncConflictOrigin = 'local') {
    const local = await this.hold(tx, op, reason, origin);
    await this.conflict(tx, { id: op.op_id, opId: op.op_id, reason, local, remote: entity });
  }

  private async divergeLocal(tx: OpeningsSqlDatabase, entity: RemoteEntity, payload: string | null, revision: number, reason: string, origin: SyncConflictOrigin) {
    const local = payload === null ? null : await this.store.rememberLocal(tx, entity.entityKind, entity.entityId, payload, revision, origin, reason);
    await this.conflict(tx, { id: `${local ?? 'none'}:${entity.revision}:${entity.digest.slice(0, 16)}`, opId: null, reason, local, remote: entity });
    this.onConflict();
  }

  async applyRemote(tx: OpeningsSqlDatabase, entity: RemoteEntity, mode: ReconcileMode | null) {
    const kind = entity.entityKind as SyncEntityKind;
    const id = entity.entityId;
    const state = await this.store.state(tx, kind, id);
    const base = Number(state?.base_revision ?? 0);
    const ops = await this.store.openOps(tx, kind, id);

    if (await this.store.inConflict(tx, kind, id)) {
      if (entity.revision > Number(state?.remote_revision ?? 0) || mode) {
        const versionId = await this.store.rememberRemote(tx, entity, 'conflict');
        await noteCurrent(this.store, tx, entity, versionId, this.spaceEpoch);
      }
      return;
    }

    if (mode && mode !== 'discontinuity' && state && entity.revision < base) {
      // Revisions never go back on a continuous history.
      this.regressed = true;
      mode = 'discontinuity';
    }

    if (ops.length) {
      const first = ops[0];
      if (mode === 'discontinuity') {
        await this.diverge(tx, first, entity, 'remote_discontinuity');
        return;
      }
      const firstBase = Number(first.attempt_count) === 0 ? Math.max(Number(first.base_revision), base) : Number(first.base_revision);
      if (entity.revision <= firstBase) return;
      const same = entity.deleted ? first.op_kind === 'delete' : first.op_kind !== 'delete' && first.digest === entity.digest;
      if (same) {
        // The other installation independently erased this note. Keep the
        // original evidence, but exclude this ply from the surviving line.
        if (entity.deleted && kind === 'annotation' && entity.originInstallId !== this.store.installId) {
          const child = parseAnnotationId(id);
          if (!child) return;
          const key = META.savedNote + child.gameId + ':local';
          const raw = await readSyncMeta(tx, key);
          if (!raw) return;
          const saved = JSON.parse(raw);
          const digest = () => syncPayloadDigest(JSON.stringify([saved.opId, saved.parentRevision, saved.notes, saved.excluded]));
          if (await digest() === saved.digest && !saved.excluded.includes(child.ply)) {
            saved.excluded.push(child.ply);
            saved.digest = await digest();
            await writeSyncMeta(tx, key, JSON.stringify(saved));
          }
        }
        return;
      }
      // Our own sent operation may have landed. Its replay settles the question.
      if (Number(first.attempt_count) > 0 && entity.originInstallId === this.store.installId) return;
      await this.diverge(tx, first, entity, 'remote_divergence', mode === 'restore' ? 'restored' : 'local');
      return;
    }

    if (!mode) {
      if (entity.revision < base) throw new InvalidSyncResponse('revision_regression');
      if (entity.revision === base) {
        if (state?.digest && state.digest !== entity.digest && !(entity.deleted && Number(state.deleted))) {
          throw new InvalidSyncResponse('revision_reuse');
        }
        return;
      }
      await this.adopt(tx, entity, true);
      return;
    }

    const local = await this.adapter.read(tx, kind, id);
    if (!local) {
      if (mode === 'discontinuity') await this.resetBase(tx, kind, id);
      await this.adopt(tx, entity, true);
      return;
    }
    const digest = await syncPayloadDigest(local.payload);
    if (!entity.deleted && digest === entity.digest) {
      if (mode === 'discontinuity') await this.resetBase(tx, kind, id);
      await this.adopt(tx, entity, false);
      return;
    }
    const synced = base > 0 && state?.digest === digest;
    if (mode !== 'discontinuity' && synced && entity.revision >= base) {
      await this.adopt(tx, entity, true);
      return;
    }
    const reason = mode === 'discontinuity' ? 'remote_discontinuity' : 'reconcile_divergence';
    await this.divergeLocal(tx, entity, local.payload, Number(state?.local_revision ?? 0), reason, mode === 'restore' ? 'restored' : 'local');
  }

  private async resetBase(tx: OpeningsSqlDatabase, kind: string, id: string) {
    await tx.run(`UPDATE sync_entity_state SET remote_revision = NULL, base_revision = 0 WHERE ${ENTITY_WHERE}`, this.store.key(kind, id));
  }

  /**
   * Applies a page in bounded transactions. `after`, which moves the cursor, runs
   * only in the last one. An interrupted page is read again; applying an entity
   * twice is harmless.
   */
  async applySliced(entities: RemoteEntity[], mode: ReconcileMode | null, after: (tx: OpeningsSqlDatabase) => Promise<void>, each?: (tx: OpeningsSqlDatabase, part: RemoteEntity[]) => Promise<void>) {
    let at = 0;
    for (;;) {
      const start = at;
      let bytes = 0;
      const rows = Math.min(this.budget.rows, this.pageRows);
      while (at < entities.length && (at === start || (at - start < rows && bytes < this.budget.bytes))) bytes += entities[at++]!.payload.length;
      const part = entities.slice(start, at);
      const last = at >= entities.length;
      const t0 = Date.now();
      await this.applyPage(part, this.regressed && mode ? 'discontinuity' : mode, async (tx) => {
        await each?.(tx, part);
        if (last) await after(tx);
      });
      // The next slice follows the observed cost of this one.
      const took = Date.now() - t0;
      if (part.length >= rows || took > this.budget.ms) {
        this.pageRows = Math.max(8, Math.min(this.budget.rows, Math.round(part.length * this.budget.ms / Math.max(took, 1))));
      }
      if (last) return;
      await yieldToLocal();
    }
  }
  private pageRows = 16;

  /**
   * Applies one page. Entities whose references are not ready are stored as
   * dependencies in the same transaction. Only dependencies related to this
   * page are loaded.
   */
  async applyPage(entities: RemoteEntity[], mode: ReconcileMode | null, after: (tx: OpeningsSqlDatabase) => Promise<void>) {
    const adapter = this.adapter;
    const current = () => (this.regressed && mode ? 'discontinuity' : mode);
    if (!adapter.blocked) {
      await this.store.transaction(async (tx) => {
        for (const entity of entities) await this.applyRemote(tx, entity, current());
        await after(tx);
      });
      return;
    }
    const more = new Set<string>();
    await this.store.transaction(async (tx) => {
      const queue = new Map<string, RemoteEntity>();
      const stored = new Set<string>();
      for (const entity of entities) {
        const k = keyOf(entity.entityKind, entity.entityId);
        const held = await readDependency(tx, k);
        if (held) {
          stored.add(k);
          queue.set(k, entity.revision >= held.revision ? entity : held);
        } else queue.set(k, entity);
      }
      const apply = async (k: string, e: RemoteEntity) => {
        queue.delete(k);
        if (stored.delete(k)) {
          const prev = await readDependency(tx, k);
          if (prev) await dropDependency(tx, prev);
        }
        await this.applyRemote(tx, e, current());
      };
      const load = async (k: string) => {
        if (queue.has(k)) return;
        const e = await readDependency(tx, k);
        if (e) { stored.add(k); queue.set(k, e); }
      };
      // Dependencies that wait for something on this page.
      const related = new Set<string>();
      for (const e of entities) for (const w of releaseKeys(e)) for (const d of await waitingOn(tx, w)) related.add(d);
      let loaded = 0;
      for (const d of related) {
        if (queue.has(d)) continue;
        if (loaded++ >= 200) { more.add(d); continue; }
        await load(d);
      }
      let progress = true;
      while (progress && queue.size) {
        progress = false;
        for (const [k, entity] of queue) {
          if (await this.mustWait(tx, entity)) continue;
          await apply(k, entity);
          progress = true;
          for (const w of releaseKeys(entity)) {
            for (const d of await waitingOn(tx, w)) {
              if (queue.has(d) || related.has(d)) continue;
              related.add(d);
              if (loaded++ >= 200) more.add(d); else await load(d);
            }
          }
        }
      }
      if (adapter.regroup && queue.size) {
        for (const [k, parent] of [...queue]) {
          if (parent.deleted || parent.entityKind !== 'game' || !queue.has(k)) continue;
          for (const d of await waitingOn(tx, k)) await load(d);
          const children = [...queue].filter(([, e]) => e.entityKind === 'annotation' && e.entityId.slice(0, e.entityId.lastIndexOf(':')) === parent.entityId);
          if (!children.length) continue;
          if (mode && !(await this.cleanlySynced(tx, [parent, ...children.map(([, e]) => e)], current()))) continue;
          if (!(await adapter.regroup(tx, parent, children.map(([, e]) => e)))) continue;
          await apply(k, parent);
          for (const [ck, child] of children) await apply(ck, child);
        }
        for (const [k, entity] of queue) {
          if (await this.mustWait(tx, entity)) continue;
          await apply(k, entity);
        }
      }
      for (const [k, entity] of queue) {
        const prev = stored.has(k) ? await readDependency(tx, k) : null;
        if (!prev || prev.revision !== entity.revision || prev.digest !== entity.digest) await putDependency(tx, entity);
        this.touched.add(k);
      }
      await after(tx);
    });
    if (entities.length) adapter.committed?.();
    const rest = [...more];
    for (let i = 0; i < rest.length; i += 100) {
      const batch: RemoteEntity[] = [];
      for (const k of rest.slice(i, i + 100)) {
        const e = await readDependency(this.store.db, k);
        if (e) batch.push(e);
      }
      if (batch.length) await this.applyPage(batch, mode, async () => undefined);
    }
  }

  /** Applies the dependencies that are no longer blocked. Returns how many were applied. */
  async releaseDependencies(keys: string[], mode: ReconcileMode | null): Promise<number> {
    const ready: RemoteEntity[] = [];
    for (const k of keys) {
      const e = await readDependency(this.store.db, k);
      if (e && !(await this.mustWait(this.store.db, e))) ready.push(e);
    }
    if (ready.length) await this.applyPage(ready, mode, async () => undefined);
    return ready.length;
  }

  /** End of a stream: each remaining dependency either keeps waiting or becomes a conflict. */
  async settleDependencies(keys: string[], mode: ReconcileMode | null) {
    const adapter = this.adapter;
    if (!adapter.blocked) return;
    await this.store.transaction(async (tx) => {
      const current = this.regressed && mode ? 'discontinuity' : mode;
      for (const k of keys) {
        const entity = await readDependency(tx, k);
        if (!entity) continue;
        if (!(await this.mustWait(tx, entity))) {
          await dropDependency(tx, entity);
          await this.applyRemote(tx, entity, current);
          continue;
        }
        const reason = (await adapter.blocked!(tx, entity)) ?? 'reference_unresolved';
        if (await adapter.canDefer?.(tx, entity, reason) && await this.cleanlySynced(tx, [entity], current)) continue;
        await dropDependency(tx, entity);
        const local = await adapter.read(tx, entity.entityKind as SyncEntityKind, entity.entityId);
        const state = await this.store.state(tx, entity.entityKind, entity.entityId);
        await this.divergeLocal(tx, entity, local?.payload ?? null, Number(state?.local_revision ?? 0), reason, current === 'restore' ? 'restored' : 'local');
      }
    });
    adapter.committed?.();
  }

  private async cleanlySynced(tx: OpeningsSqlDatabase, entities: RemoteEntity[], mode: ReconcileMode | null): Promise<boolean> {
    if (mode === 'discontinuity') return false;
    for (const e of entities) {
      const local = await this.adapter.read(tx, e.entityKind as SyncEntityKind, e.entityId);
      if (!local) continue;
      const state = await this.store.state(tx, e.entityKind, e.entityId);
      const base = Number(state?.base_revision ?? 0);
      if (base === 0 || e.revision <= base || state?.digest !== (await syncPayloadDigest(local.payload))) return false;
    }
    return true;
  }

  private async mustWait(tx: OpeningsSqlDatabase, entity: RemoteEntity): Promise<boolean> {
    const state = await this.store.state(tx, entity.entityKind, entity.entityId);
    if (state && entity.revision <= Number(state.base_revision)) return false;
    if (await this.store.inConflict(tx, entity.entityKind, entity.entityId)) return false;
    if (await this.store.hasOpenOps(tx, entity.entityKind, entity.entityId)) return false;
    return (await this.adapter.blocked!(tx, entity)) !== null;
  }
}
