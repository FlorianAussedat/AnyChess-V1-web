/**
 * Restore reconciliation for the local sync foundation.
 * A restored file must not clone another installation, revive acked work,
 * drop a later coalesced mutation, or reuse a sequence already taken.
 *
 * The reconciliation journal is published before the file swap. It records the
 * fingerprint of the replaced database, and the reconciled database carries a
 * completion marker, so a restart can tell which side survived.
 * Rows are kept in verified blocks and merged in slices whose progress is
 * committed with them.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { backupDirname, joinBackupPath } from '../backupFs.ts';
import { fileChunks, fileDigest, fileSize } from '../backupStream.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { sqliteCloudLogicalDigest } from '../sqliteCloudLogicalDigest.ts';
import type { GenerationBackupRuntime } from '../generationBackupProtocol.ts';
import { syncAppIdFromEnv } from './appId.ts';
import { readLegacyJournal } from './legacyRestoreJournal.ts';
import { blocksRoot, JournalReader, JournalWriter, scanTable, TextHash, validIndex, type JournalIndex, type Position, type Row, type Section } from './restoreJournal.ts';
import { collectPreservedMeta, deleteMetaPrefix, EPOCH_META, isArchivedAck, META, prefixEnd, PRESERVED_META } from './technical.ts';
import {
  assertSyncFoundationScope,
  migrateSqlitePreviewSchema,
  newInstallId,
  readSyncMeta,
  storageFailure,
  writeSyncMeta,
} from './migrate.ts';
import {
  holdEntityOps,
  insertSyncConflictVersion,
  insertSyncOp,
  rememberSyncVersion,
  syncPayloadDigest,
  syncSequenceFloor,
  type SyncConflictVersion,
  type SyncOutboxRow,
} from './outbox.ts';
import {
  SYNC_META_APP_ID,
  SYNC_META_ARMED,
  SYNC_META_INSTALL_ID,
  SYNC_META_NEXT_SEQ,
  SYNC_META_PRUNED_SEQ,
  SYNC_META_RESTORE_EPOCH,
  SYNC_META_RESTORE_RECONCILED,
} from './schema.ts';

type EntityRow = {
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  local_revision: number;
  remote_revision: number | null;
  base_revision: number;
  digest: string | null;
  deleted: number;
  updated_at: number;
  revision_counter: number;
};

type TombstoneRow = {
  owner_id: string;
  app_id: string;
  entity_kind: string;
  entity_id: string;
  deleted_at: number;
  local_revision: number;
  parent_id: string | null;
};

export type PreservedSyncState = {
  ownerId: string;
  appId: string;
  installId: string | null;
  armed: boolean;
  nextSeq: number;
  restoreEpoch: number;
  prunedSeq: number;
  pending: SyncOutboxRow[];
  acked: SyncOutboxRow[];
  conflicts: SyncConflictVersion[];
  tombstones: TombstoneRow[];
  entities: EntityRow[];
  /** Conflict links and unresolved conflict descriptors. Absent from older journals. */
  technical?: Array<{ key: string; value: string }>;
  /** Retry deadline requested by the server. Absent from older journals. */
  retryAt?: string;
};

export type SyncReconcileFaults = {
  afterJournal?: () => Promise<void> | void;
  afterCapture?: () => Promise<void> | void;
  beforeReconcile?: () => Promise<void> | void;
  duringReconcile?: () => Promise<void> | void;
  afterSlice?: (phase: string) => Promise<void> | void;
  afterReconcile?: () => Promise<void> | void;
  afterClear?: () => Promise<void> | void;
};

let faults: SyncReconcileFaults | null = null;

export function setSyncReconcileFaultsForTests(next: SyncReconcileFaults | null): void {
  faults = next;
}

async function ownerOf(db: OpeningsSqlDatabase): Promise<string> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]);
  if (!row?.value) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  return row.value;
}

function plain<T extends object>(rows: T[]): T[] {
  return rows.map((row) => ({ ...row }));
}

async function hasSyncFoundation(db: OpeningsSqlDatabase): Promise<boolean> {
  return Boolean(
    await db.getFirst<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sync_meta'"),
  );
}

function emptyState(ownerId: string, installId: string | null): PreservedSyncState {
  return {
    ownerId, appId: syncAppIdFromEnv(), installId, armed: false, nextSeq: 1, restoreEpoch: 0, prunedSeq: 0,
    pending: [], acked: [], conflicts: [], tombstones: [], entities: [],
  };
}

/** Read-only capture. The database that is about to be replaced is never rewritten. */
export async function captureSyncStateBeforeRestore(db: OpeningsSqlDatabase): Promise<PreservedSyncState> {
  const ownerId = await ownerOf(db);
  if (!(await hasSyncFoundation(db))) return emptyState(ownerId, null);
  await assertSyncFoundationScope(db, ownerId);
  const appId = (await readSyncMeta(db, SYNC_META_APP_ID))!;
  const ops = plain(await db.getAll<SyncOutboxRow>('SELECT * FROM sync_outbox ORDER BY seq ASC'));
  const technical = await collectPreservedMeta(db);
  const retryAt = await readSyncMeta(db, META.retryAt);
  return {
    ...(technical.length ? { technical } : {}),
    ...(retryAt ? { retryAt } : {}),
    ownerId,
    appId,
    installId: await readSyncMeta(db, SYNC_META_INSTALL_ID),
    armed: (await readSyncMeta(db, SYNC_META_ARMED)) === '1',
    nextSeq: await syncSequenceFloor(db),
    restoreEpoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0'),
    prunedSeq: Number((await readSyncMeta(db, SYNC_META_PRUNED_SEQ)) ?? '0'),
    pending: ops.filter((op) => op.status !== 'acked'),
    acked: ops.filter((op) => op.status === 'acked'),
    conflicts: plain(await db.getAll<SyncConflictVersion>('SELECT * FROM sync_conflicts ORDER BY version_id')),
    tombstones: plain(await db.getAll<TombstoneRow>('SELECT * FROM sync_tombstones ORDER BY entity_kind, entity_id')),
    entities: plain(await db.getAll<EntityRow>('SELECT * FROM sync_entity_state ORDER BY entity_kind, entity_id')),
  };
}

function sameOperation(left: SyncOutboxRow, right: SyncOutboxRow): boolean {
  return (
    left.owner_id === right.owner_id &&
    left.app_id === right.app_id &&
    (left.payload === right.payload || isArchivedAck(left) || isArchivedAck(right)) &&
    left.digest === right.digest &&
    Number(left.local_revision) === Number(right.local_revision) &&
    Number(left.base_revision) === Number(right.base_revision) &&
    left.op_kind === right.op_kind &&
    left.entity_id === right.entity_id &&
    left.entity_kind === right.entity_kind
  );
}

function wasSent(op: SyncOutboxRow): boolean {
  return Number(op.attempt_count) > 0 || op.status === 'in_flight' || op.status === 'retry' || op.status === 'acked';
}

type Header = Omit<PreservedSyncState, 'pending' | 'acked' | 'conflicts' | 'tombstones' | 'entities' | 'technical'> & { maxSeq: number };
type DataSection = Exclude<Section, 'ids'>;

interface Stream { peek(): Promise<Row | null>; next(): Promise<Row | null>; readonly pos: Position }
interface Source {
  header: Header;
  stream(section: DataSection, pos?: Position): Stream;
  hasId(opId: string): Promise<boolean>;
  verify(): Promise<void>;
}

function checkRow(header: Header, section: Section, row: Row) {
  if (section === 'ids') return;
  if (section === 'technical') {
    if (typeof row.key !== 'string' || typeof row.value !== 'string' || !PRESERVED_META.some((p) => row.key.startsWith(p))) {
      throw new SqlitePreviewError('sqlitepreview_sync_meta_invalid');
    }
    return;
  }
  if (row.owner_id !== header.ownerId || row.app_id !== header.appId) throw new SqlitePreviewError('sqlitepreview_sync_foreign_rows');
}

function memorySource(p: PreservedSyncState): Source {
  const { pending, acked, conflicts, tombstones, entities, technical, ...rest } = p;
  const bySeq = (l: SyncOutboxRow[]) => [...l].sort((a, b) => a.seq - b.seq);
  const lists: Record<DataSection, Row[]> = { pending: bySeq(pending), acked: bySeq(acked), conflicts, tombstones, entities, technical: technical ?? [] };
  let maxSeq = 0;
  const ids = new Set<string>();
  for (const op of [...pending, ...acked]) { maxSeq = Math.max(maxSeq, Number(op.seq)); ids.add(op.op_id); }
  const header: Header = { ...rest, maxSeq };
  return {
    header,
    stream(section, pos = { b: 0, o: 0 }) {
      const list = lists[section];
      const at = { ...pos };
      return { pos: at, peek: async () => list[at.o] ?? null, next: async () => list[at.o++] ?? null };
    },
    hasId: async (id) => ids.has(id),
    verify: async () => { for (const s of Object.keys(lists) as DataSection[]) for (const r of lists[s]) checkRow(header, s, r); },
  };
}

function journalSource(reader: JournalReader, header: Header): Source {
  return {
    header,
    stream: (section, pos) => reader.cursor(section, pos),
    hasId: (id) => reader.hasId(id),
    verify: () => reader.verify((s, r) => checkRow(header, s, r)),
  };
}

export async function reconcileSyncStateAfterRestore(
  db: OpeningsSqlDatabase,
  preserved: PreservedSyncState,
  marker?: { id: string; at: number },
): Promise<void> {
  const stamp = marker ?? { id: await syncPayloadDigest(JSON.stringify(preserved)), at: Date.now() };
  try {
    await db.withTransaction(async (tx) => {
      if (!(await admit(tx, preserved, stamp.id))) return;
      const source = memorySource(preserved);
      await source.verify();
      const progress = await start(tx, source.header, stamp);
      const engine = new Engine(source, progress, stamp.at);
      while (!(await engine.step(tx, Infinity))) { /* one transaction */ }
      await faults?.duringReconcile?.();
      await writeSyncMeta(tx, SYNC_META_RESTORE_RECONCILED, stamp.id);
    });
  } catch (error) {
    throw storageFailure(error);
  }
}

async function admit(tx: OpeningsSqlDatabase, h: Pick<Header, 'ownerId' | 'appId'>, id: string): Promise<boolean> {
  if ((await ownerOf(tx)) !== h.ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  if (h.appId !== syncAppIdFromEnv()) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
  await migrateSqlitePreviewSchema(tx);
  await assertSyncFoundationScope(tx, h.ownerId);
  return (await readSyncMeta(tx, SYNC_META_RESTORE_RECONCILED)) !== id;
}

/** Progress of a sliced reconciliation, committed with the rows it describes. */
export const SYNC_META_RESTORE_PROGRESS = 'restore_progress';

const PHASES = ['conflicts', 'technical', 'hold', 'ops', 'entities', 'tombstones', 'sendable', 'verifyOps', 'verifyConflicts', 'done'] as const;
type Phase = (typeof PHASES)[number];
type Progress = { id: string; phase: Phase; pos: Record<string, Position>; key: string | number | null; next: number; epoch: number; install: string };

const SLICE = { chars: 2 * 1024 * 1024, rows: 1000, ms: 100 };

async function readProgress(db: OpeningsSqlDatabase): Promise<Progress | null> {
  const raw = await readSyncMeta(db, SYNC_META_RESTORE_PROGRESS);
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as Progress;
    if (typeof p.id === 'string' && PHASES.includes(p.phase) && Number.isSafeInteger(p.next) && p.pos) return p;
  } catch { /* reported below */ }
  throw new SqlitePreviewError('sqlitepreview_sync_reconcile_progress_invalid');
}

async function reconcileSliced(db: OpeningsSqlDatabase, source: Source, stamp: { id: string; at: number }) {
  try {
    const h = source.header;
    if ((await ownerOf(db)) !== h.ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    if (h.appId !== syncAppIdFromEnv()) throw new SqlitePreviewError('sqlitepreview_sync_app_mismatch');
    await source.verify();
    const progress = await db.withTransaction(async (tx) => {
      if (!(await admit(tx, h, stamp.id))) return null;
      const saved = await readProgress(tx);
      if (saved?.id === stamp.id) return saved;
      const p = await start(tx, h, stamp);
      await faults?.duringReconcile?.();
      await writeSyncMeta(tx, SYNC_META_RESTORE_PROGRESS, JSON.stringify(p));
      return p;
    });
    if (!progress) return;
    const engine = new Engine(source, progress, stamp.at);
    for (;;) {
      const done = await db.withTransaction(async (tx) => {
        const finished = await engine.step(tx, SLICE.ms);
        await faults?.duringReconcile?.();
        if (finished) {
          await engine.confirm(tx);
          await tx.run('DELETE FROM sync_meta WHERE key = ?', [SYNC_META_RESTORE_PROGRESS]);
          await writeSyncMeta(tx, SYNC_META_RESTORE_RECONCILED, stamp.id);
        } else await writeSyncMeta(tx, SYNC_META_RESTORE_PROGRESS, JSON.stringify(progress));
        return finished;
      });
      if (done) return;
      await faults?.afterSlice?.(progress.phase);
    }
  } catch (error) {
    throw storageFailure(error);
  }
}

const isHeld = (op: SyncOutboxRow) => op.status === 'conflict' || op.status === 'blocked';

async function start(tx: OpeningsSqlDatabase, h: Header, stamp: { id: string; at: number }): Promise<Progress> {
  const { ownerId, appId } = h;
  const install = h.installId ?? (await newInstallId());
  await writeSyncMeta(tx, SYNC_META_INSTALL_ID, install);
  await writeSyncMeta(tx, SYNC_META_ARMED, h.armed ? '1' : '0');
  const epoch = Math.max(h.restoreEpoch, Number((await readSyncMeta(tx, SYNC_META_RESTORE_EPOCH)) ?? '0')) + 1;
  await writeSyncMeta(tx, SYNC_META_RESTORE_EPOCH, String(epoch));
  const pruned = Math.max(h.prunedSeq, Number((await readSyncMeta(tx, SYNC_META_PRUNED_SEQ)) ?? '0'));
  if (pruned) await writeSyncMeta(tx, SYNC_META_PRUNED_SEQ, String(pruned));
  await tx.run(
    `INSERT INTO sync_checkpoint (owner_id, app_id, pull_cursor, push_seq, invalidated, updated_at)
     VALUES (?, ?, '0', 0, 1, ?)
     ON CONFLICT(owner_id, app_id) DO UPDATE SET pull_cursor = '0', push_seq = 0, invalidated = 1, updated_at = excluded.updated_at`,
    [ownerId, appId, stamp.at],
  );
  for (const prefix of EPOCH_META) {
    if (prefix.endsWith(':')) await deleteMetaPrefix(tx, prefix);
    else await tx.run('DELETE FROM sync_meta WHERE key = ?', [prefix]);
  }
  if (h.retryAt) {
    const deadline = (raw: string | null) => { try { const at = (JSON.parse(raw ?? 'null') as { at?: unknown } | null)?.at; return typeof at === 'number' && Number.isFinite(at) ? at : -1; } catch { return -1; } };
    // The later of the two deadlines applies.
    if (deadline(h.retryAt) > deadline(await readSyncMeta(tx, META.retryAt))) await writeSyncMeta(tx, META.retryAt, h.retryAt);
  }
  const next = Math.max(h.nextSeq, await syncSequenceFloor(tx), pruned + 1, h.maxSeq + 1);
  return { id: stamp.id, phase: 'conflicts', pos: {}, key: null, next, epoch, install };
}

/**
 * Merge the device's technical state into a restored business file.
 * The restored business rows are the user's choice. Technical operations are
 * never republished unless this device still holds the same unsent operation.
 */
class Engine {
  private readonly source: Source;
  private readonly p: Progress;
  private readonly now: number;
  private readonly streams = new Map<DataSection, Stream>();

  constructor(source: Source, p: Progress, now: number) { this.source = source; this.p = p; this.now = now; }

  private stream(s: DataSection): Stream {
    let st = this.streams.get(s);
    if (!st) { st = this.source.stream(s, this.p.pos[s]); this.streams.set(s, st); this.p.pos[s] = st.pos; }
    return st;
  }

  private advance() {
    this.p.phase = PHASES[PHASES.indexOf(this.p.phase) + 1]!;
    this.p.pos = {};
    this.p.key = null;
    this.streams.clear();
  }

  /** Next local operation in sequence order. */
  private async nextOp(): Promise<SyncOutboxRow | null> {
    const a = this.stream('pending');
    const b = this.stream('acked');
    const x = await a.peek();
    const y = await b.peek();
    if (!x && !y) return null;
    return (await (!y || (x && Number(x.seq) <= Number(y.seq)) ? a.next() : b.next())) as SyncOutboxRow;
  }

  private async used(tx: OpeningsSqlDatabase, seq: number) {
    const { ownerId, appId } = this.source.header;
    return Boolean(await tx.getFirst('SELECT 1 AS n FROM sync_outbox WHERE owner_id = ? AND app_id = ? AND seq = ?', [ownerId, appId, seq]));
  }

  private async fresh(tx: OpeningsSqlDatabase): Promise<number> {
    while (await this.used(tx, this.p.next)) this.p.next++;
    return this.p.next++;
  }

  private async take(tx: OpeningsSqlDatabase, preferred: number): Promise<number> {
    if (await this.used(tx, preferred)) return this.fresh(tx);
    this.p.next = Math.max(this.p.next, preferred + 1);
    return preferred;
  }

  /** Applies rows until the slice budget is spent. Returns true once every phase is done. */
  async step(tx: OpeningsSqlDatabase, ms: number): Promise<boolean> {
    const t0 = Date.now();
    let rows = 0;
    let chars = 0;
    const { ownerId, appId } = this.source.header;
    const now = this.now;
    for (;;) {
      if (this.p.phase === 'done') {
        await writeSyncMeta(tx, SYNC_META_NEXT_SEQ, String(this.p.next));
        return true;
      }
      if (ms !== Infinity && rows > 0 && (rows >= SLICE.rows || chars >= SLICE.chars || Date.now() - t0 >= ms)) return false;
      const phase = this.p.phase;
      if (ms === Infinity && (phase === 'verifyOps' || phase === 'verifyConflicts')) { this.advance(); continue; }
      let row: Row | null;
      switch (phase) {
        case 'conflicts':
        case 'verifyConflicts': {
          row = await this.stream('conflicts').next();
          if (!row) { this.advance(); continue; }
          if (phase === 'conflicts') await insertSyncConflictVersion(tx, row as SyncConflictVersion);
          else if (!(await tx.getFirst('SELECT 1 AS n FROM sync_conflicts WHERE version_id = ?', [row.version_id]))) throw incomplete();
          break;
        }
        case 'technical':
          row = await this.stream('technical').next();
          if (!row) { this.advance(); continue; }
          // The device's own record of a conflict wins over the older copy in the backup.
          await writeSyncMeta(tx, row.key, row.value);
          break;
        case 'hold': {
          const heads = await tx.getAll<{ op_id: string }>(
            `SELECT op_id FROM sync_outbox WHERE status != 'acked' ${this.p.key === null ? '' : 'AND op_id > ?'} ORDER BY op_id LIMIT 64`,
            this.p.key === null ? [] : [this.p.key],
          );
          if (!heads.length) { this.advance(); continue; }
          for (const { op_id } of heads) {
            this.p.key = op_id;
            rows++;
            if (await this.source.hasId(op_id)) continue;
            const op = (await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [op_id]))!;
            const reason = isHeld(op) ? (op.last_error ?? 'conflict') : 'restored_backup_operation';
            await tx.run(
              `UPDATE sync_outbox SET status = CASE WHEN status = 'blocked' THEN 'blocked' ELSE 'conflict' END,
                 last_error = ?, updated_at = ? WHERE op_id = ?`,
              [reason, now, op.op_id],
            );
            await rememberSyncVersion(tx, op, 'restored', reason, now);
            chars += op.payload.length;
            if (ms !== Infinity && chars >= SLICE.chars) break;
          }
          continue;
        }
        case 'ops': {
          const op = await this.nextOp();
          if (!op) { this.advance(); continue; }
          await this.merge(tx, op);
          row = op;
          break;
        }
        case 'verifyOps': {
          const op = await this.nextOp();
          if (!op) { this.advance(); continue; }
          if (!(await tx.getFirst('SELECT 1 AS n FROM sync_outbox WHERE op_id = ?', [op.op_id]))) throw incomplete();
          row = op;
          break;
        }
        case 'entities':
          row = await this.stream('entities').next();
          if (!row) { this.advance(); continue; }
          // The restored content keeps its own revision, digest and deletion flag.
          // Only the counter and the highest known remote revision are merged.
          await tx.run(
            `INSERT INTO sync_entity_state
              (owner_id, app_id, entity_kind, entity_id, local_revision, remote_revision, base_revision, digest, deleted, updated_at,
               revision_counter)
             VALUES (?, ?, ?, ?, 0, ?, ?, NULL, 0, ?, ?)
             ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
               revision_counter = MAX(revision_counter, local_revision, excluded.revision_counter),
               remote_revision = CASE WHEN excluded.remote_revision IS NULL THEN remote_revision
                 ELSE MAX(COALESCE(remote_revision, 0), excluded.remote_revision) END`,
            [ownerId, appId, row.entity_kind, row.entity_id, row.remote_revision, 0, now,
              Math.max(Number(row.revision_counter), Number(row.local_revision))],
          );
          break;
        case 'tombstones':
          row = await this.stream('tombstones').next();
          if (!row) { this.advance(); continue; }
          await tx.run(
            `INSERT INTO sync_tombstones (owner_id, app_id, entity_kind, entity_id, deleted_at, local_revision, parent_id)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(owner_id, app_id, entity_kind, entity_id) DO UPDATE SET
               deleted_at = MAX(deleted_at, excluded.deleted_at),
               local_revision = MAX(local_revision, excluded.local_revision)`,
            [ownerId, appId, row.entity_kind, row.entity_id, row.deleted_at, row.local_revision, row.parent_id],
          );
          break;
        case 'sendable': {
          const heads = await tx.getAll<SyncOutboxRow & { conflicted: number; deleted: number }>(
            `SELECT o.op_id, o.seq, o.entity_kind, o.entity_id, o.op_kind,
               EXISTS (SELECT 1 FROM sync_conflicts c WHERE c.owner_id = o.owner_id AND c.app_id = o.app_id AND c.entity_kind = o.entity_kind AND c.entity_id = o.entity_id) AS conflicted,
               EXISTS (SELECT 1 FROM sync_tombstones t WHERE t.owner_id = o.owner_id AND t.app_id = o.app_id AND t.entity_kind = o.entity_kind AND t.entity_id = o.entity_id) AS deleted
             FROM sync_outbox o WHERE o.owner_id = ? AND o.app_id = ? AND o.seq > ? AND o.status IN ('pending', 'retry', 'in_flight')
             ORDER BY o.seq LIMIT 64`,
            [ownerId, appId, this.p.key ?? -1],
          );
          if (!heads.length) { this.advance(); continue; }
          for (const h of heads) {
            this.p.key = Number(h.seq);
            rows++;
            const revived = Number(h.deleted) === 1 && h.op_kind !== 'delete' && h.entity_kind !== 'annotation';
            if (!Number(h.conflicted) && !revived) continue;
            const op = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [h.op_id]);
            if (!op || !['pending', 'retry', 'in_flight'].includes(op.status)) continue;
            if (revived) await rememberSyncVersion(tx, op, 'restored', 'tombstone_recreation', now);
            await holdEntityOps(tx, op, now, 'restored');
            chars += op.payload.length;
            if (ms !== Infinity && chars >= SLICE.chars) break;
          }
          continue;
        }
      }
      rows++;
      chars += 256 + (typeof row.payload === 'string' ? row.payload.length : typeof row.value === 'string' ? row.value.length : 0);
    }
  }

  async confirm(tx: OpeningsSqlDatabase) {
    if ((await readSyncMeta(tx, SYNC_META_INSTALL_ID)) !== this.p.install ||
        (await readSyncMeta(tx, SYNC_META_RESTORE_EPOCH)) !== String(this.p.epoch) ||
        (await readSyncMeta(tx, SYNC_META_NEXT_SEQ)) !== String(this.p.next)) throw incomplete();
    await assertSyncFoundationScope(tx, this.source.header.ownerId);
  }

  private async merge(tx: OpeningsSqlDatabase, op: SyncOutboxRow) {
    const now = this.now;
    const existing = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [op.op_id]);
    if (!existing) {
      const seq = await this.take(tx, Number(op.seq));
      if (op.status === 'acked') { await insertSyncOp(tx, { ...op, seq }); return; }
      const reason = isHeld(op) ? (op.last_error ?? 'conflict') : 'restored_pending_operation';
      const row: SyncOutboxRow = {
        ...op, seq,
        status: op.status === 'blocked' ? 'blocked' : 'conflict',
        attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
        updated_at: now,
        last_error: reason,
      };
      await insertSyncOp(tx, row);
      await rememberSyncVersion(tx, row, 'local', reason, now);
      return;
    }
    if (!sameOperation(existing, op)) {
      await reconcileDivergent(tx, op, existing, { now, nextSeq: () => this.fresh(tx), known: (id) => this.source.hasId(id) });
      return;
    }
    const attempts = Math.max(Number(op.attempt_count), Number(existing.attempt_count));
    const acked = op.status === 'acked' ? op : existing.status === 'acked' ? existing : null;
    if (acked) {
      await tx.run(
        `UPDATE sync_outbox SET status = 'acked', ack_proof = ?, attempt_count = ?, updated_at = ? WHERE op_id = ?`,
        [acked.ack_proof, attempts, acked.updated_at, op.op_id],
      );
      if (isHeld(op) || isHeld(existing)) await rememberSyncVersion(tx, isArchivedAck(op) ? existing : op, 'local', 'conflict', now);
      if (isArchivedAck(op) && !isArchivedAck(existing)) {
        await tx.run('UPDATE sync_outbox SET payload = ? WHERE op_id = ?', [op.payload, op.op_id]);
      }
      return;
    }
    if (isHeld(op) || isHeld(existing)) {
      const status = op.status === 'blocked' || existing.status === 'blocked' ? 'blocked' : 'conflict';
      const reason = (isHeld(op) ? op.last_error : existing.last_error) ?? 'conflict';
      await tx.run(
        `UPDATE sync_outbox SET status = ?, attempt_count = ?, last_error = ?, updated_at = ? WHERE op_id = ?`,
        [status, attempts, reason, now, op.op_id],
      );
      await rememberSyncVersion(tx, op, 'local', reason, now);
      return;
    }
    if (wasSent(op) || wasSent(existing)) {
      await tx.run(
        `UPDATE sync_outbox SET status = 'retry', attempt_count = ?, updated_at = ? WHERE op_id = ?`,
        [Math.max(1, attempts), now, op.op_id],
      );
    }
  }
}

const incomplete = () => new SqlitePreviewError('sqlitepreview_sync_reconcile_incomplete');

/**
 * Same op_id with different content. An acknowledged operation, or failing that
 * a sent one, keeps its identity and proof. The other version is isolated.
 */
async function reconcileDivergent(
  tx: OpeningsSqlDatabase,
  local: SyncOutboxRow,
  restored: SyncOutboxRow,
  ctx: { now: number; nextSeq: () => Promise<number>; known: (id: string) => Promise<boolean> },
): Promise<void> {
  const rank = (op: SyncOutboxRow) => (op.status === 'acked' ? 2 : wasSent(op) ? 1 : 0);
  const localWins = rank(local) > rank(restored);
  const keeper = localWins ? local : restored;
  const other = localWins ? restored : local;
  const keeperOrigin = localWins ? 'local' : 'restored';
  const otherOrigin = localWins ? 'restored' : 'local';
  const reason = `restored_divergent_operation:${local.op_id}`;
  const isolated = (op: SyncOutboxRow, opId: string, seq: number): SyncOutboxRow => ({
    ...op,
    op_id: opId,
    seq,
    status: op.status === 'blocked' ? 'blocked' : 'conflict',
    attempt_count: wasSent(op) ? Math.max(1, Number(op.attempt_count)) : 0,
    updated_at: ctx.now,
    last_error: reason,
    ack_proof: null,
  });

  await tx.run('DELETE FROM sync_outbox WHERE op_id = ?', [restored.op_id]);
  await insertSyncOp(
    tx,
    keeper.status === 'acked'
      ? { ...keeper, seq: restored.seq }
      : isolated(keeper, keeper.op_id, Number(restored.seq)),
  );
  if (isArchivedAck(keeper)) {
    const payload = JSON.stringify({ op_id: keeper.op_id, digest: keeper.digest, ack_proof: keeper.ack_proof, archived: true });
    await rememberSyncVersion(tx, { ...keeper, payload }, keeperOrigin, reason, ctx.now);
  } else await rememberSyncVersion(tx, keeper, keeperOrigin, reason, ctx.now);

  if (other.status === 'acked') {
    // Two different acknowledgements for one op_id: keep the second proof verbatim.
    const payload = JSON.stringify(isArchivedAck(other)
      ? { op_id: other.op_id, digest: other.digest, ack_proof: other.ack_proof, archived: true }
      : { op_id: other.op_id, digest: other.digest, ack_proof: other.ack_proof, payload: other.payload });
    await rememberSyncVersion(tx, { ...other, payload }, otherOrigin, 'divergent_acknowledgement', ctx.now);
    return;
  }
  const tag = (await syncPayloadDigest(
    JSON.stringify([other.entity_kind, other.entity_id, other.digest, other.local_revision, other.op_kind, other.base_revision]),
  )).slice(0, 16);
  const derived = `${local.op_id}~${tag}`;
  const present = await tx.getFirst<SyncOutboxRow>('SELECT * FROM sync_outbox WHERE op_id = ?', [derived]);
  if (!present && !(await ctx.known(derived))) await insertSyncOp(tx, isolated(other, derived, await ctx.nextSeq()));
  await rememberSyncVersion(tx, { ...other, op_id: derived }, otherOrigin, reason, ctx.now);
}

const activeRestores = new Map<string, Promise<unknown>>();

/** Serialize restores of one database inside this process. */
export async function withSyncRestore<T>(activeDb: string, work: () => Promise<T>): Promise<T> {
  const previous = activeRestores.get(activeDb) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(work);
  activeRestores.set(activeDb, run);
  try {
    return await run;
  } finally {
    if (activeRestores.get(activeDb) === run) activeRestores.delete(activeDb);
  }
}

export function syncRestoreInFlight(activeDb: string): boolean {
  return activeRestores.has(activeDb);
}

export function syncReconcileJournalPath(root: string): string {
  return joinBackupPath(root, 'sync-reconcile.journal.json');
}

type JournalRecord = {
  id: string;
  kind: 'local' | 'cloud';
  activeDb: string;
  owner: string;
  hadActive: boolean;
  sourceFingerprint: string;
  sourceSha256: string;
  targetSha256: string;
  at: number;
  /** 2 for the streaming fingerprint. Absent on version 1 records. */
  fingerprint?: 1 | 2;
};

/** Version 2 manifest. The preserved rows live in verified blocks. */
export type SyncReconcileJournal = JournalRecord & { version: 2; fingerprint: 1 | 2; state: Header; index: JournalIndex };
/** Header of a version 1 journal, read without materializing its rows. */
export type LegacySyncReconcileJournal = JournalRecord & { version: 1; state: Omit<Header, 'maxSeq'> };

const unreadable = () => new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_unreadable');

function validRecord(j: any): boolean {
  return !!j && typeof j.id === 'string' && j.id.length > 0 && (j.kind === 'local' || j.kind === 'cloud') &&
    typeof j.activeDb === 'string' && j.activeDb.length > 0 && typeof j.owner === 'string' && j.owner.length > 0 &&
    typeof j.hadActive === 'boolean' && [j.sourceFingerprint, j.sourceSha256, j.targetSha256].every((v) => typeof v === 'string') &&
    Number.isSafeInteger(j.at);
}

function validState(p: any, owner: string): boolean {
  return !!p && p.ownerId === owner && typeof p.appId === 'string' && [p.nextSeq, p.restoreEpoch, p.prunedSeq].every(Number.isSafeInteger);
}

function parseManifest(raw: string): SyncReconcileJournal {
  try {
    const j = JSON.parse(raw) as SyncReconcileJournal;
    if (j.version === 2 && validRecord(j) && (j.fingerprint === 1 || j.fingerprint === 2) &&
        validState(j.state, j.owner) && Number.isSafeInteger(j.state.maxSeq) && validIndex(j.index)) return j;
  } catch {
    // Never include journal content in the diagnostic.
  }
  throw unreadable();
}

function legacyHeader(r: Awaited<ReturnType<typeof readLegacyJournal>>): LegacySyncReconcileJournal {
  const j = r.top as any;
  if (j.version !== 1 || !validRecord(j) || !validState(r.preserved, j.owner) ||
      !['pending', 'acked', 'conflicts', 'tombstones', 'entities'].every((k) => r.seen.has(k))) throw unreadable();
  return { ...j, state: r.preserved as Omit<Header, 'maxSeq'> };
}

const MANIFEST_LIMIT = 4 * 1024 * 1024;

export async function readSyncReconcileJournal(
  runtime: GenerationBackupRuntime,
  root: string,
): Promise<SyncReconcileJournal | LegacySyncReconcileJournal | null> {
  const fs = runtime.fs;
  const path = syncReconcileJournalPath(root);
  if (!(await fs.exists(path))) return null;
  let head: string;
  if (fs.size && fs.readRange) {
    const size = await fs.size(path);
    if (size === 0) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_empty');
    head = new TextDecoder().decode(await fs.readRange(path, 0, Math.min(size, 128)));
    if (head.slice(65).startsWith('{"version":1') || size > MANIFEST_LIMIT) return legacyHeader(await readLegacyJournal(runtime, path));
  }
  const raw = await fs.readText(path);
  if (raw == null) return null;
  if (!raw.trim()) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_empty');
  const cut = raw.indexOf('\n');
  const body = cut < 0 ? '' : raw.slice(cut + 1);
  if (!body || raw.slice(0, cut) !== (await syncPayloadDigest(body))) throw unreadable();
  if (body.startsWith('{"version":2')) return parseManifest(body);
  try {
    const v = JSON.parse(body)?.version;
    if (v === 2) return parseManifest(body);
  } catch (error) {
    if (error instanceof SqlitePreviewError) throw error;
    throw unreadable();
  }
  return legacyHeader(await readLegacyJournal(runtime, path));
}

/** A file restore journal that names a reconciliation requires that reconciliation journal. */
export async function assertSyncReconcileLinked(
  runtime: GenerationBackupRuntime,
  root: string,
  expected: string | undefined,
): Promise<void> {
  if (!expected) return;
  const journal = await readSyncReconcileJournal(runtime, root);
  if (!journal) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_missing');
  if (journal.id !== expected) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
}

type SyncReconcileObligation = JournalRecord & { version: 1 };

/** Kept beside the database, apart from the journal, until reconciliation is settled. */
export function syncReconcileObligationPath(activeDb: string): string {
  return `${activeDb}.sync-required`;
}

async function readObligation(runtime: GenerationBackupRuntime, activeDb: string): Promise<SyncReconcileObligation | null> {
  const raw = await runtime.fs.readText(syncReconcileObligationPath(activeDb));
  if (raw == null) return null;
  const cut = raw.indexOf('\n');
  const body = cut < 0 ? '' : raw.slice(cut + 1);
  if (body && raw.slice(0, cut) === (await syncPayloadDigest(body))) {
    try {
      const o = JSON.parse(body) as SyncReconcileObligation;
      if (
        o.version === 1 && typeof o.id === 'string' && o.id && typeof o.owner === 'string' &&
        o.activeDb === activeDb && typeof o.hadActive === 'boolean' &&
        [o.sourceFingerprint, o.sourceSha256, o.targetSha256].every((v) => typeof v === 'string')
      ) return o;
    } catch {
      // Reported below without content.
    }
  }
  throw new SqlitePreviewError('sqlitepreview_sync_reconcile_obligation_unreadable');
}

export async function syncReconcilePending(runtime: GenerationBackupRuntime, root: string, activeDb: string): Promise<boolean> {
  return (await runtime.fs.exists(syncReconcileJournalPath(root))) || (await runtime.fs.exists(syncReconcileObligationPath(activeDb)));
}

// Same publication rules as the cloud restore journal: the published file stays
// authoritative until a verified temporary file replaces it by rename.
async function publishSealed(runtime: GenerationBackupRuntime, target: string, value: object) {
  const fs = runtime.fs;
  const dir = backupDirname(target);
  await fs.mkdir(dir);
  const temp = `${target}.tmp`;
  const body = JSON.stringify(value);
  const sealed = `${await syncPayloadDigest(body)}\n${body}`;
  try {
    await fs.writeText(temp, sealed);
    await fs.syncFile?.(temp);
    if ((await fs.readText(temp)) !== sealed) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_incomplete');
    await fs.rename(temp, target);
    await fs.syncDir?.(dir);
  } catch (error) {
    // The published file stays authoritative. A leftover temporary is never replayed.
    if (await fs.exists(target).catch(() => false)) await fs.remove(temp).catch(() => undefined);
    throw storageFailure(error);
  }
}

/** Removes unpublished temporaries once no active reconciliation still needs them. */
export async function discardStaleReconcileTemps(runtime: GenerationBackupRuntime, root: string, activeDb: string) {
  const fs = runtime.fs;
  const journal = syncReconcileJournalPath(root);
  const obligation = syncReconcileObligationPath(activeDb);
  if (await fs.exists(journal)) await fs.remove(`${journal}.tmp`).catch(() => undefined);
  if (await fs.exists(obligation)) await fs.remove(`${obligation}.tmp`).catch(() => undefined);
  if (!(await fs.exists(journal)) && !(await fs.exists(obligation))) {
    await fs.remove(`${journal}.tmp`).catch(() => undefined);
    await fs.remove(`${obligation}.tmp`).catch(() => undefined);
  }
}

function recordOf(j: JournalRecord): JournalRecord {
  const { id, kind, activeDb, owner, hadActive, sourceFingerprint, sourceSha256, targetSha256, at } = j;
  return { id, kind, activeDb, owner, hadActive, sourceFingerprint, sourceSha256, targetSha256, at };
}

async function writeJournal(runtime: GenerationBackupRuntime, root: string, journal: SyncReconcileJournal) {
  parseManifest(JSON.stringify(journal));
  await publishSealed(runtime, syncReconcileJournalPath(root), journal);
  await faults?.afterJournal?.();
  const obligation: SyncReconcileObligation = { version: 1, ...recordOf(journal), fingerprint: journal.fingerprint };
  await publishSealed(runtime, syncReconcileObligationPath(journal.activeDb), obligation);
}

async function dropBlocks(runtime: GenerationBackupRuntime, root: string) {
  const dir = blocksRoot(root);
  if (!(await runtime.fs.exists(dir))) return;
  await runtime.fs.remove(dir, { recursive: true });
  await runtime.fs.syncDir?.(root);
}

async function clearJournal(runtime: GenerationBackupRuntime, root: string, activeDb: string) {
  // The journal goes first: a remaining obligation is settled from the database state.
  for (const target of [syncReconcileJournalPath(root), syncReconcileObligationPath(activeDb)]) {
    await runtime.fs.remove(`${target}.tmp`);
    await runtime.fs.remove(target);
    await runtime.fs.syncDir?.(backupDirname(target));
  }
  // Blocks are released only once neither record can refer to them.
  await dropBlocks(runtime, root);
}

/** Only after the account database itself was purged. */
export async function clearPurgedSyncReconcile(runtime: GenerationBackupRuntime, root: string, activeDb: string) {
  if (await runtime.fs.exists(activeDb)) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
  if (await syncReconcilePending(runtime, root, activeDb)) await clearJournal(runtime, root, activeDb);
  else await dropBlocks(runtime, root);
}

async function withDatabase<T>(
  runtime: GenerationBackupRuntime,
  path: string,
  work: (db: OpeningsSqlDatabase) => Promise<T>,
): Promise<T> {
  if (!runtime.openDatabase) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_unavailable');
  if (!(await runtime.fs.exists(path))) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_database_missing');
  const db = await runtime.openDatabase(path);
  try {
    return await work(db);
  } finally {
    await db.close();
  }
}

async function fileRestorePending(runtime: GenerationBackupRuntime, root: string): Promise<boolean> {
  return (
    (await runtime.fs.exists(joinBackupPath(root, 'restore.journal.json'))) ||
    (await runtime.fs.exists(joinBackupPath(root, 'cloud-restore.journal.json')))
  );
}

async function businessDigest(db: OpeningsSqlDatabase): Promise<string> {
  const business = await sqliteCloudLogicalDigest(db);
  if (business) return business;
  const tables = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
  );
  const parts: string[] = [];
  for (const { name } of tables) {
    const rows = await db.getAll(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
    parts.push(await syncPayloadDigest(JSON.stringify([name, rows.map((row) => JSON.stringify(row)).sort()])));
  }
  return parts.join('|');
}

async function headerOf(db: OpeningsSqlDatabase): Promise<Omit<Header, 'maxSeq'> | null> {
  const ownerId = await ownerOf(db);
  if (!(await hasSyncFoundation(db))) return null;
  await assertSyncFoundationScope(db, ownerId);
  const retryAt = await readSyncMeta(db, META.retryAt);
  return {
    ...(retryAt ? { retryAt } : {}),
    ownerId,
    appId: (await readSyncMeta(db, SYNC_META_APP_ID))!,
    installId: await readSyncMeta(db, SYNC_META_INSTALL_ID),
    armed: (await readSyncMeta(db, SYNC_META_ARMED)) === '1',
    nextSeq: await syncSequenceFloor(db),
    restoreEpoch: Number((await readSyncMeta(db, SYNC_META_RESTORE_EPOCH)) ?? '0'),
    prunedSeq: Number((await readSyncMeta(db, SYNC_META_PRUNED_SEQ)) ?? '0'),
  };
}

async function* technicalRows(db: OpeningsSqlDatabase) {
  for (const prefix of PRESERVED_META) {
    yield* scanTable<{ key: string; value: string }>(db, 'sync_meta', ['key'], 'key >= ? AND key < ?', [prefix, prefixEnd(prefix)]);
  }
}

const TABLES: Array<[DataSection, string, string[]]> = [
  ['conflicts', 'sync_conflicts', ['version_id']],
  ['tombstones', 'sync_tombstones', ['entity_kind', 'entity_id']],
  ['entities', 'sync_entity_state', ['entity_kind', 'entity_id']],
];

/** Walks the technical state once, feeding the streaming fingerprint and an optional journal writer. */
async function walkState(runtime: GenerationBackupRuntime, db: OpeningsSqlDatabase, writer?: JournalWriter) {
  const hash = new TextHash(runtime);
  const header = await headerOf(db);
  hash.add(JSON.stringify(['v2', await businessDigest(db), header ? await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED) : null, header ?? (await ownerOf(db))]));
  let maxSeq = 0;
  if (!header) return { header, maxSeq, fingerprint: hash.digest() };
  const emit = async (section: DataSection, row: Row) => {
    const field = section === 'technical' ? 'value' : 'payload';
    const body = row[field];
    if (typeof body === 'string') hash.add(JSON.stringify([section, { ...row, [field]: body.length }])).add(body);
    else hash.add(JSON.stringify([section, row]));
    await writer?.add(section, row);
  };
  for await (const op of scanTable<SyncOutboxRow>(db, 'sync_outbox', ['owner_id', 'app_id', 'seq'])) {
    maxSeq = Math.max(maxSeq, Number(op.seq));
    await emit(op.status === 'acked' ? 'acked' : 'pending', op);
  }
  for (const [section, table, keys] of TABLES) {
    const order = section === 'conflicts' ? keys : ['owner_id', 'app_id', ...keys];
    for await (const row of scanTable(db, table, order)) await emit(section, row);
  }
  for await (const row of technicalRows(db)) await emit('technical', { key: row.key, value: row.value });
  if (writer) {
    let after: string | null = null;
    for (;;) {
      const ids: Array<{ op_id: string }> = await db.getAll<{ op_id: string }>(
        `SELECT op_id FROM sync_outbox ${after === null ? '' : 'WHERE op_id > ?'} ORDER BY op_id LIMIT 2000`, after === null ? [] : [after]);
      for (const { op_id } of ids) await writer.addId(op_id);
      if (ids.length < 2000) break;
      after = ids[ids.length - 1]!.op_id;
    }
  }
  return { header, maxSeq, fingerprint: hash.digest() };
}

/** The version 1 fingerprint, JSON.stringify([business, reconciled, state]), computed piece by piece. */
async function legacyFingerprint(runtime: GenerationBackupRuntime, db: OpeningsSqlDatabase): Promise<string> {
  const hash = new TextHash(runtime);
  const header = await headerOf(db);
  const business = await businessDigest(db);
  if (!header) return syncPayloadDigest(JSON.stringify([business, null, emptyState(await ownerOf(db), null)]));
  hash.add(`[${JSON.stringify(business)},${JSON.stringify(await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED))},{`);
  const list = async (name: string, rows: AsyncIterable<object>) => {
    let first = true;
    for await (const row of rows) {
      hash.add(first ? `"${name}":[` : ',').add(JSON.stringify(row));
      first = false;
    }
    return !first;
  };
  if (await list('technical', (async function* () { for await (const r of technicalRows(db)) yield { key: r.key, value: r.value }; })())) hash.add('],');
  const { retryAt: _retry, ...legacy } = header;
  hash.add(JSON.stringify(legacy).slice(1, -1));
  const ops = (acked: boolean) => scanTable<SyncOutboxRow>(db, 'sync_outbox', ['owner_id', 'app_id', 'seq'], acked ? "status = 'acked'" : "status != 'acked'");
  const sections: Array<[string, AsyncIterable<object>]> = [['pending', ops(false)], ['acked', ops(true)],
    ...TABLES.map(([s, t, k]) => [s, scanTable(db, t, s === 'conflicts' ? k : ['owner_id', 'app_id', ...k])] as [string, AsyncIterable<object>])];
  for (const [name, rows] of sections) {
    hash.add(',');
    if (!(await list(name, rows))) hash.add(`"${name}":[`);
    hash.add(']');
  }
  return hash.add('}]').digest();
}

const fingerprint = async (runtime: GenerationBackupRuntime, db: OpeningsSqlDatabase, version: 1 | 2 | undefined) =>
  version === 2 ? (await walkState(runtime, db)).fingerprint : legacyFingerprint(runtime, db);

async function fileSha(runtime: GenerationBackupRuntime, path: string): Promise<string> {
  if (!runtime.fs.size || !runtime.fs.readRange || !runtime.hasher) return (await fileDigest(runtime, path)).sha256;
  const hash = runtime.hasher();
  for await (const part of fileChunks(runtime.fs, path, await runtime.fs.size(path))) hash.update(part);
  return hash.digest();
}

/** Capture the closed active database and publish the reconciliation journal before any swap. */
export async function beginSyncReconcile(
  runtime: GenerationBackupRuntime,
  input: { root: string; activeDb: string; owner: string; kind: 'local' | 'cloud'; targetSha256: string },
): Promise<SyncReconcileJournal> {
  if (await fileRestorePending(runtime, input.root)) throw new SqlitePreviewError('sqlitepreview_restore_interrupted');
  await resumeSyncReconcileJournal(runtime, input.root, input.activeDb, input.owner);
  const id = await runtime.randomHex(16);
  const hadActive = await runtime.fs.exists(input.activeDb);
  const empty = emptyState(input.owner, null);
  let state: Header = { ownerId: input.owner, appId: empty.appId, installId: null, armed: false, nextSeq: 1, restoreEpoch: 0, prunedSeq: 0, maxSeq: 0 };
  let sourceFingerprint = '';
  let sourceSha256 = '';
  let journal: SyncReconcileJournal;
  try {
    const writer = await JournalWriter.create(runtime, input.root, id);
    if (hadActive) {
      const walked = await withDatabase(runtime, input.activeDb, async (db) => {
        if ((await ownerOf(db)) !== input.owner) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
        return walkState(runtime, db, writer);
      });
      if (walked.header) state = { ...walked.header, maxSeq: walked.maxSeq };
      sourceFingerprint = walked.fingerprint;
      sourceSha256 = await fileSha(runtime, input.activeDb);
    }
    state.installId ??= await newInstallId();
    const index = await writer.finish();
    journal = {
      version: 2, id, kind: input.kind, activeDb: input.activeDb, owner: input.owner, hadActive,
      sourceFingerprint, sourceSha256, targetSha256: input.targetSha256, at: Date.now(), fingerprint: 2, state, index,
    };
    await writeJournal(runtime, input.root, journal);
  } catch (error) {
    // Blocks that no published record names are useless.
    if (!(await syncReconcilePending(runtime, input.root, input.activeDb).catch(() => true))) await dropBlocks(runtime, input.root).catch(() => undefined);
    throw storageFailure(error);
  }
  await faults?.afterCapture?.();
  return journal;
}

/** Rewrites a version 1 journal as blocks. The old journal stays authoritative until the manifest replaces it. */
async function migrateLegacy(runtime: GenerationBackupRuntime, root: string, legacy: LegacySyncReconcileJournal): Promise<SyncReconcileJournal> {
  try {
    const writer = await JournalWriter.create(runtime, root, legacy.id, false);
    let maxSeq = 0;
    const header: Header = { ...legacy.state, maxSeq: 0 };
    await readLegacyJournal(runtime, syncReconcileJournalPath(root), async (name, row) => {
      if (!row || typeof row !== 'object') throw unreadable();
      checkRow(header, name, row);
      if (name === 'pending' || name === 'acked') maxSeq = Math.max(maxSeq, Number(row.seq));
      await writer.add(name, row);
    });
    header.maxSeq = maxSeq;
    const journal: SyncReconcileJournal = { version: 2, ...recordOf(legacy), fingerprint: 1, state: header, index: await writer.finish() };
    parseManifest(JSON.stringify(journal));
    await publishSealed(runtime, syncReconcileJournalPath(root), journal);
    return journal;
  } catch (error) {
    throw storageFailure(error);
  }
}

async function unchangedSource(runtime: GenerationBackupRuntime, activeDb: string, sha: string, record: JournalRecord) {
  if (!sha || sha !== record.sourceSha256 || sha === record.targetSha256) return false;
  for (const side of ['-wal', '-journal']) {
    const path = `${activeDb}${side}`;
    if ((await runtime.fs.exists(path)) && (await fileSize(runtime, path)) > 0) return false;
  }
  return true;
}

/**
 * Settle a reconciliation left by an interruption. Call only after the file
 * restore journals are settled and before the database is reopened.
 */
export async function resumeSyncReconcileJournal(
  runtime: GenerationBackupRuntime,
  root: string,
  activeDb: string,
  owner: string,
): Promise<'idle' | 'discarded' | 'reconciled'> {
  const obligation = await readObligation(runtime, activeDb);
  let journal: SyncReconcileJournal | LegacySyncReconcileJournal | null = null;
  try {
    journal = (await runtime.fs.exists(root)) ? await readSyncReconcileJournal(runtime, root) : null;
  } catch (error) {
    if (await runtime.fs.exists(syncReconcileJournalPath(root))) {
      await runtime.fs.remove(`${syncReconcileJournalPath(root)}.tmp`).catch(() => undefined);
    }
    throw error;
  }
  const record = journal ?? obligation;
  if (!record) {
    await discardStaleReconcileTemps(runtime, root, activeDb);
    await dropBlocks(runtime, root);
    return 'idle';
  }
  await discardStaleReconcileTemps(runtime, root, activeDb);
  if (record.activeDb !== activeDb || record.owner !== owner || (obligation && obligation.id !== record.id)) {
    throw new SqlitePreviewError('sqlitepreview_sync_reconcile_identity_mismatch');
  }
  if (await fileRestorePending(runtime, root)) throw new SqlitePreviewError('sqlitepreview_restore_interrupted');
  if (!record.hadActive && !(await runtime.fs.exists(activeDb))) {
    await clearJournal(runtime, root, activeDb);
    return 'discarded';
  }
  await faults?.beforeReconcile?.();
  const sha = (await runtime.fs.exists(activeDb)) ? await fileSha(runtime, activeDb) : '';
  const identical = record.hadActive && (await unchangedSource(runtime, activeDb, sha, record));
  const outcome = await withDatabase(runtime, activeDb, async (db) => {
    if ((await ownerOf(db)) !== owner) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
    const foundation = await hasSyncFoundation(db);
    if (foundation && (await readSyncMeta(db, SYNC_META_RESTORE_RECONCILED)) === record.id) return 'reconciled' as const;
    const started = foundation && (await readProgress(db))?.id === record.id;
    if (record.hadActive && !started) {
      // A byte-identical file is the captured source itself.
      if (identical) return 'discarded' as const;
      const swappedBytes = sha === record.targetSha256 && sha !== record.sourceSha256;
      if (!swappedBytes && (await fingerprint(runtime, db, record.fingerprint)) === record.sourceFingerprint) return 'discarded' as const;
    }
    if (!journal) throw new SqlitePreviewError('sqlitepreview_sync_reconcile_journal_missing');
    const manifest = journal.version === 1 ? await migrateLegacy(runtime, root, journal) : journal;
    await reconcileSliced(db, journalSource(new JournalReader(runtime, root, manifest.id, manifest.index), manifest.state), manifest);
    return 'reconciled' as const;
  });
  await faults?.afterReconcile?.();
  await clearJournal(runtime, root, activeDb);
  await faults?.afterClear?.();
  return outcome;
}
