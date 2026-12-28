/** Structural and ordering checks applied to every server response before it is used. */
import { syncPayloadDigest } from '../outbox.ts';
import {
  CONFLICT_REASONS,
  RECONCILE_MODES,
  REJECT_CODES,
  SYNC_LIMITS,
  SYNC_PROTOCOL_VERSION,
  SyncTransportError,
  UUID_PATTERN,
  compareIds,
  decodeCursor,
  entityKindSpec,
  entityWireBytes,
  LEGACY_05C_ENTITY_KINDS,
  type ContentChunk,
  type ContentItem,
  type ContentResponse,
  type OpRef,
  type VersionRef,
  type WireEntity,
  isCounter,
  pageHash,
  type PageCheck,
  remoteAckProof,
  utf8Length,
  validRemoteId,
  validatePayload,
  type CompleteReconcileResponse,
  type LookupResponse,
  type OpenResponse,
  type OpResult,
  type PullResponse,
  type PushResponse,
  type RemoteEntity,
  type RemoteOp,
  type SnapshotResponse,
  type SyncCursor,
} from './contract.ts';

export class InvalidSyncResponse extends SyncTransportError {
  readonly detail: string;
  constructor(detail: string) {
    super('invalid_response');
    this.detail = detail;
  }
}

function need(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new InvalidSyncResponse(detail);
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const hash = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{12}$/.test(v);

function cursorIn(raw: unknown, epoch: string, detail: string): SyncCursor {
  const c = decodeCursor(raw);
  need(c && c.spaceEpoch === epoch, detail);
  return c;
}

const digest = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

function checkHeader(e: Omit<RemoteEntity, 'payload'>) {
  need(object(e), 'entity');
  need(typeof e.entityKind === 'string' && validRemoteId(e.entityId), 'entity_id');
  need(isCounter(e.revision) && e.revision >= 1 && isCounter(e.changeSeq) && e.changeSeq >= 1, 'entity_revision');
  need(typeof e.deleted === 'boolean' && isCounter(e.payloadVersion) && e.payloadVersion >= 1, 'entity_flags');
  need(digest(e.digest), 'entity_payload');
  need(validRemoteId(e.originInstallId) && typeof e.anchor === 'string' && /^[0-9a-f]{16}$/.test(e.anchor), 'entity_origin');
}

export function checkVersionRef(r: VersionRef): void {
  checkHeader(r);
  need(!('payload' in r), 'version_inline');
  need(isCounter(r.bytes) && r.bytes <= SYNC_LIMITS.payloadBytes && (!r.deleted || r.bytes === 0), 'version_bytes');
}

export async function checkEntity(e: RemoteEntity): Promise<void> {
  checkHeader(e);
  need(typeof e.payload === 'string', 'entity_payload');
  need((e as WireEntity).content === undefined, 'entity_unresolved');
  if (e.deleted) need(e.payload === '', 'tombstone_payload');
  else {
    need(utf8Length(e.payload) <= SYNC_LIMITS.payloadBytes, 'entity_size');
    need((await syncPayloadDigest(e.payload)) === e.digest, 'entity_digest');
    need(validatePayload(e.entityKind, e.entityId, e.payloadVersion, e.payload, false) === null, 'entity_schema');
  }
}

async function checkWire(e: WireEntity, known: ReadonlySet<string>) {
  if (object(e) && e.content !== undefined) {
    checkHeader(e);
    need(e.content === 'deferred' || e.content === 'held', 'entity_content');
    need(!e.deleted && e.payload === '' && isCounter(e.bytes) && e.bytes <= SYNC_LIMITS.payloadBytes, 'entity_content');
    if (e.content === 'held') need(known.has(e.digest), 'entity_held');
    return;
  }
  need(!object(e) || e.bytes === undefined, 'entity_content');
  await checkEntity(e);
}

export type PageLimits = { maxBytes?: number; known?: readonly string[] };

async function checkPage(page: PageCheck & { entities: WireEntity[] }, limit: number, limits: PageLimits = {}) {
  const entities = page.entities;
  need(Array.isArray(entities) && entities.length <= limit, 'page_size');
  const known = new Set(limits.known ?? []);
  const seen = new Set<string>();
  let bytes = SYNC_LIMITS.envelopeBytes as number;
  for (const e of entities) {
    await checkWire(e, known);
    const k = `${e.entityKind}\n${e.entityId}`;
    need(!seen.has(k), 'page_duplicate');
    seen.add(k);
    // The contract bound holds only while the real header fits its fixed allowance.
    const header = utf8Length(JSON.stringify({ ...e, entityId: '', originInstallId: '', payload: '' }));
    need(header <= SYNC_LIMITS.entityWireBytes, 'page_bytes');
    bytes += entityWireBytes(e);
  }
  need(utf8Length(JSON.stringify({ ...page, entities: [] })) <= SYNC_LIMITS.envelopeBytes, 'page_bytes');
  need(bytes <= (limits.maxBytes ?? SYNC_LIMITS.responseBytes), 'page_bytes');
  need(page.rangeCount === entities.length, 'page_count');
  need(page.pageHash === pageHash(entities), 'page_hash');
}

export function checkOpen(r: OpenResponse): { head: SyncCursor; floor: SyncCursor } {
  need(object(r), 'open');
  if (r.protocol !== SYNC_PROTOCOL_VERSION) throw new SyncTransportError('unsupported_protocol');
  need(typeof r.spaceEpoch === 'string' && UUID_PATTERN.test(r.spaceEpoch), 'open_epoch');
  const head = cursorIn(r.head, r.spaceEpoch, 'open_head');
  const floor = cursorIn(r.floor, r.spaceEpoch, 'open_floor');
  need(floor.seq <= head.seq, 'open_floor_order');
  need(isCounter(r.liveCount) && hash(r.stateHash) && isCounter(r.generation) && r.generation >= 1, 'open_fields');
  need(
    (r.state === 'ready' && r.mode === null) || (r.state === 'reconciling' && r.mode !== null && RECONCILE_MODES.includes(r.mode)),
    'open_state',
  );
  return { head, floor };
}

/**
 * A pull page may only move the cursor to the last entity it carries.
 * Compaction raises floor to the newest removed change, and a cursor below floor
 * is refused, so no removed change can lie after a valid cursor.
 */
export async function checkPull(r: PullResponse, from: SyncCursor, limit: number, limits?: PageLimits): Promise<{ to: SyncCursor; floor: SyncCursor }> {
  need(object(r) && typeof r.hasMore === 'boolean' && hash(r.stateHash), 'pull');
  const to = cursorIn(r.cursor, from.spaceEpoch, 'pull_cursor');
  const floor = cursorIn(r.floor, from.spaceEpoch, 'pull_floor');
  need(floor.seq <= from.seq, 'pull_floor_order');
  await checkPage(r, limit, limits);
  let last = from.seq;
  for (const e of r.entities) {
    need(e.changeSeq > last, 'pull_order');
    last = e.changeSeq;
  }
  const tail = r.entities[r.entities.length - 1];
  if (r.hasMore) need(tail, 'pull_empty_more');
  if (tail) need(to.seq === tail.changeSeq && to.anchor === tail.anchor, 'pull_cursor_tail');
  else need(to.seq === from.seq && to.anchor === from.anchor, 'pull_cursor_empty');
  return { to, floor };
}

export type SnapshotPosition = { rank: number; id: string };

export async function checkSnapshot(
  r: SnapshotResponse, epoch: string, generation: number, limit: number, previous: SnapshotPosition | null, resume: string | null, limits?: PageLimits,
): Promise<SnapshotPosition | null> {
  need(object(r) && (previous === null ? isCounter(r.total) : r.total === null), 'snapshot');
  cursorIn(r.resumeCursor, epoch, 'snapshot_resume');
  need(resume === null || resume === r.resumeCursor, 'snapshot_resume_changed');
  await checkPage(r, limit, limits);
  let pos = previous;
  for (const e of r.entities) {
    const rank = entityKindSpec(e.entityKind, LEGACY_05C_ENTITY_KINDS)?.rank;
    if (rank === undefined) return pos;
    if (pos) need(rank > pos.rank || (rank === pos.rank && compareIds(e.entityId, pos.id) > 0), 'snapshot_order');
    pos = { rank, id: e.entityId };
  }
  if (r.nextPage !== null) {
    need(typeof r.nextPage === 'string' && r.entities.length > 0 && pos, 'snapshot_next');
    let parsed: unknown;
    try {
      parsed = JSON.parse(r.nextPage);
    } catch {
      throw new InvalidSyncResponse('snapshot_next');
    }
    need(Array.isArray(parsed) && parsed[0] === generation && parsed[1] === pos.rank && parsed[2] === pos.id, 'snapshot_next');
  }
  return pos;
}

export async function checkResult(op: OpRef, r: OpResult): Promise<void> {
  need(object(r) && r.opId === op.opId, 'result_id');
  switch (r.outcome) {
    case 'applied':
      need(r.proof === remoteAckProof(op.opId, op.digest), 'result_proof');
      need(r.revision === op.baseRevision + 1 && isCounter(r.changeSeq) && r.changeSeq >= 1, 'result_revision');
      need(typeof r.replayed === 'boolean', 'result_replayed');
      return;
    case 'converged':
      need(r.proof === remoteAckProof(op.opId, op.digest), 'result_proof');
      need(isCounter(r.revision) && isCounter(r.changeSeq), 'result_revision');
      need(r.revision >= 1 || (op.kind === 'delete' && r.changeSeq === 0), 'result_revision');
      need(typeof r.replayed === 'boolean', 'result_replayed');
      return;
    case 'conflict':
      need(CONFLICT_REASONS.includes(r.reason) && typeof r.replayed === 'boolean', 'result_conflict');
      if (r.remote !== null) {
        checkVersionRef(r.remote);
        need(r.remote.entityKind === op.entityKind && r.remote.entityId === op.entityId, 'result_remote');
      }
      return;
    case 'rejected':
      need(REJECT_CODES.includes(r.code), 'result_rejected');
      return;
    case 'deferred':
      need(r.code === 'quota_exceeded', 'result_deferred');
      return;
    default:
      throw new InvalidSyncResponse('result_outcome');
  }
}

export async function checkPush(r: PushResponse, ops: RemoteOp[], epoch: string): Promise<SyncCursor> {
  need(object(r) && Array.isArray(r.results) && r.results.length === ops.length && hash(r.stateHash), 'push');
  const head = cursorIn(r.head, epoch, 'push_head');
  let last = 0;
  for (let i = 0; i < ops.length; i++) {
    const res = r.results[i];
    await checkResult(ops[i], res);
    if (res.outcome === 'applied' || res.outcome === 'converged') {
      need(res.changeSeq <= head.seq, 'push_change');
      if (res.outcome === 'applied' && !res.replayed) {
        need(res.changeSeq > last, 'push_order');
        last = res.changeSeq;
      }
    }
  }
  return head;
}

export async function checkLookup(r: LookupResponse, ops: OpRef[]): Promise<void> {
  need(object(r) && Array.isArray(r.results) && r.results.length === ops.length, 'lookup');
  for (let i = 0; i < ops.length; i++) {
    const res = r.results[i];
    if (res === null) continue;
    await checkResult(ops[i], res);
    need(res.outcome === 'rejected' || (res.outcome !== 'deferred' && res.replayed), 'lookup_result');
  }
}

export function checkComplete(r: CompleteReconcileResponse, generation: number): void {
  need(object(r) && r.state === 'ready' && r.generation === generation, 'complete');
}

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x1000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x1000) as unknown as number[]);
  return btoa(binary);
}

export type CheckedChunk = { item: ContentItem; bytes: Uint8Array; total: number } | { item: ContentItem; missing: true };

/** Chunks must answer a non-empty prefix of the requested items and make progress. */
export function checkContent(r: ContentResponse, items: ContentItem[], maxBytes: number = SYNC_LIMITS.responseBytes, fragmentBytes: number = SYNC_LIMITS.payloadBytes): CheckedChunk[] {
  need(object(r) && Array.isArray(r.chunks) && r.chunks.length >= 1 && r.chunks.length <= items.length, 'content');
  let wire = 0;
  return r.chunks.map((c: ContentChunk, i) => {
    const item = items[i]!;
    need(object(c) && c.entityKind === item.entityKind && c.entityId === item.entityId && c.revision === item.revision &&
      c.digest === item.digest && c.offset === item.offset, 'content_item');
    if ('missing' in c) {
      need(c.missing === true && !('data' in c), 'content_missing');
      return { item, missing: true as const };
    }
    need(typeof c.data === 'string' && c.data.length % 4 === 0 && B64.test(c.data), 'content_data');
    wire += c.data.length;
    need(wire <= maxBytes, 'content_bytes');
    need(isCounter(c.total) && c.total <= SYNC_LIMITS.payloadBytes && item.offset <= c.total, 'content_total');
    const bytes = decodeBase64(c.data);
    need(item.offset + bytes.length <= c.total, 'content_range');
    need(bytes.length <= fragmentBytes, 'content_fragment');
    need(bytes.length > 0 || item.offset === c.total, 'content_progress');
    return { item, bytes, total: c.total };
  });
}
