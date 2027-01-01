/**
 * Index of the first open operation of each entity.
 *
 * Built once per cycle in bounded slices outside any write transaction, then
 * refreshed from the operations recorded since. Payloads are validated before
 * their parent reference is read and are not retained.
 */
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { SyncOutboxRow } from '../outbox.ts';
import { entityParent } from './contract.ts';
import { ENTITY_WHERE, HEAD_COLUMNS, keyOf, splitKey, yieldToLocal, type SyncStore } from './store.ts';

type Head = { row: SyncOutboxRow; parent: string | null };

export type IndexHooks = {
  version: number;
  invalid: (row: SyncOutboxRow) => Promise<string | null>;
  isolate: (tx: OpeningsSqlDatabase, row: SyncOutboxRow, code: string) => Promise<void>;
};

export class OutboxIndex {
  private readonly heads = new Map<string, Head>();
  private readonly deleting = new Map<string, Set<string>>();
  private high = 0;
  private order: Array<[string, Head]> | null = null;
  private readonly store: SyncStore;
  private readonly hooks: IndexHooks;

  constructor(store: SyncStore, hooks: IndexHooks) {
    this.store = store;
    this.hooks = hooks;
  }

  private async parentOf(db: OpeningsSqlDatabase, row: SyncOutboxRow): Promise<string | null> {
    const v = this.hooks.version;
    if (v !== 1) {
      if (row.entity_kind === 'annotation') {
        const cut = row.entity_id.lastIndexOf(':');
        return cut > 0 ? keyOf('game', row.entity_id.slice(0, cut)) : null;
      }
      if (row.op_kind !== 'delete') {
        const p = entityParent(row.entity_kind, row.entity_id, row.payload, v);
        return p ? keyOf(p.kind, p.id) : null;
      }
    } else {
      const p = entityParent(row.entity_kind, row.entity_id, row.payload);
      if (p) return keyOf(p.kind, p.id);
    }
    if (row.op_kind !== 'delete' || row.entity_kind === 'annotation') return null;
    const tomb = await db.getFirst<{ parent_id: string | null }>(`SELECT parent_id FROM sync_tombstones WHERE ${ENTITY_WHERE}`, this.store.key(row.entity_kind, row.entity_id));
    return tomb?.parent_id ? keyOf('folder', tomb.parent_id) : null;
  }

  private remove(k: string) {
    const h = this.heads.get(k);
    if (!h) return;
    this.heads.delete(k);
    this.order = null;
    if (h.parent) {
      this.deleting.get(h.parent)?.delete(k);
    }
  }

  private async index(k: string) {
    const { store } = this;
    const [kind, id] = splitKey(k);
    const row = await store.db.getFirst<SyncOutboxRow>(
      `SELECT ${HEAD_COLUMNS} FROM sync_outbox WHERE ${ENTITY_WHERE} AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq LIMIT 1`,
      store.key(kind, id),
    );
    const prev = this.heads.get(k);
    if (row && prev && prev.row.op_id === row.op_id && prev.row.digest === row.digest) { prev.row = row; return; }
    this.remove(k);
    if (!row) return;
    await store.load(store.db, row);
    const code = await this.hooks.invalid(row);
    if (code) {
      await store.transaction(async (tx) => {
        const now = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [row.op_id]);
        if (now && (now.status === 'pending' || now.status === 'retry') && now.digest === row.digest) await this.hooks.isolate(tx, now, code);
      });
      return;
    }
    const parent = await this.parentOf(store.db, row);
    row.payload = '';
    this.heads.set(k, { row, parent });
    if (parent && row.op_kind === 'delete') {
      const set = this.deleting.get(parent) ?? new Set<string>();
      set.add(k);
      this.deleting.set(parent, set);
    }
    this.order = null;
  }

  /** Indexes operations recorded since the last refresh. */
  async refresh() {
    const { store } = this;
    for (;;) {
      const rows = await store.db.getAll<{ seq: number; entity_kind: string; entity_id: string }>(
        `SELECT seq, entity_kind, entity_id FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND seq > ?
           AND status IN ('pending', 'retry', 'in_flight') ORDER BY seq LIMIT 200`,
        [...store.owner, this.high],
      );
      if (!rows.length) break;
      for (const r of rows) {
        this.high = Number(r.seq);
        const k = keyOf(r.entity_kind, r.entity_id);
        if (!this.heads.has(k)) await this.index(k);
      }
      if (rows.length < 200) break;
      await yieldToLocal();
    }
    // A coalesced pending operation keeps its sequence but changes its digest.
    const changed = await store.db.getAll<{ entity_kind: string; entity_id: string; op_id: string; digest: string }>(
      `SELECT entity_kind, entity_id, op_id, digest FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND status = 'pending' AND updated_at >= ?`,
      [...store.owner, this.checkedAt],
    );
    this.checkedAt = Date.now();
    for (const c of changed) {
      const k = keyOf(c.entity_kind, c.entity_id);
      const h = this.heads.get(k);
      if (h && h.row.op_id === c.op_id && h.row.digest !== c.digest) await this.index(k);
    }
  }
  private checkedAt = Date.now();

  async resync() {
    for (const k of [...this.heads.keys()]) await this.index(k);
  }

  async settle(keys: string[]) {
    for (const k of keys) {
      this.remove(k);
      await this.index(k);
    }
  }

  private cyclic(start: string): boolean {
    let at = this.heads.get(start)?.parent ?? null;
    for (let n = 0; at && n <= this.heads.size; n++) {
      if (at === start) return true;
      at = this.heads.get(at)?.parent ?? null;
    }
    return false;
  }

  /** Ready heads in sequence order. */
  async *ready(tx: OpeningsSqlDatabase, skip: ReadonlySet<string>, waiting: { n: number }): AsyncGenerator<SyncOutboxRow> {
    const ordered = (this.order ??= [...this.heads.entries()].sort((a, b) => Number(a[1].row.seq) - Number(b[1].row.seq)));
    const conflicted = new Map<string, boolean>();
    for (const [k, { row, parent }] of ordered) {
      if (skip.has(k)) continue;
      let blocked = false;
      if (row.op_kind === 'delete') {
        blocked = (this.deleting.get(k)?.size ?? 0) > 0;
        // Do not strip notes from the surviving remote game during review.
        if (row.entity_kind === 'annotation' && parent && !this.heads.has(parent)) {
          blocked ||= await this.store.inConflict(tx, ...splitKey(parent));
        }
        if (row.entity_kind === 'folder' && !blocked) {
          blocked = !!await tx.getFirst(`SELECT 1 FROM sync_tombstones t JOIN sync_outbox o
            USING(owner_id,app_id,entity_kind,entity_id) WHERE t.owner_id=? AND t.app_id=?
            AND t.parent_id=? AND o.status IN ('conflict','blocked') LIMIT 1`,
            [...this.store.owner,row.entity_id]);
        }
      }
      else if (parent) {
        if (this.heads.has(parent)) blocked = !this.cyclic(k);
        else {
          let c = conflicted.get(parent);
          if (c === undefined) { c = await this.store.inConflict(tx, ...splitKey(parent)); conflicted.set(parent, c); }
          blocked = c;
        }
      }
      if (blocked) { waiting.n++; continue; }
      yield row;
    }
  }

  get size() { return this.heads.size; }
}
