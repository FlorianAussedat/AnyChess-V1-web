/**
 * Version 1 of the remote sync contract. Transport-neutral.
 * Product sync stays disabled: no screen or service calls this module.
 */
import { syncPayloadDigest } from '../outbox.ts';
import type { SyncAppId } from '../appId.ts';
import { decodeLibraryPayload, isValidLibraryPayload, LIBRARY_PAYLOAD_VERSION, libraryPayloadParent } from '../payload.ts';

export const SYNC_PROTOCOL_VERSION = 1;
export const REMOTE_SYNC_ENABLED = false as const;

export const DAY_MS = 24 * 60 * 60 * 1000;

export const SYNC_LIMITS = {
  pushOps: 50,
  pushBytes: 2 * 1024 * 1024,
  payloadBytes: 1024 * 1024,
  pullRows: 200,
  pullBytes: 2 * 1024 * 1024,
  idLength: 200,
  retentionDays: 180,
  /** Deletes per installation over a rolling day. */
  massDeleteCount: 200,
  massDeleteMinimum: 20,
  /** Proposed per-space quota. Needs owner arbitration. */
  spaceBytes: 256 * 1024 * 1024,
  installations: 20,
  folderDepth: 64,
  opOverheadBytes: 512,
  entityOverheadBytes: 256,
} as const;

export type RemoteAppId = Exclude<SyncAppId, 'production'>;

export type EntityKindSpec = { minPayload: number; maxPayload: number; recreatable: boolean; rank: number };

/**
 * Kinds accepted by protocol 1. Later lots register more kinds on the server.
 * Version 1 is the opaque 05C harness format. Version 2 is the validated
 * canonical library format.
 */
export const REMOTE_ENTITY_KINDS: Readonly<Record<string, EntityKindSpec>> = {
  folder: { minPayload: 1, maxPayload: LIBRARY_PAYLOAD_VERSION, recreatable: false, rank: 1 },
  game: { minPayload: 1, maxPayload: LIBRARY_PAYLOAD_VERSION, recreatable: false, rank: 2 },
  annotation: { minPayload: 1, maxPayload: LIBRARY_PAYLOAD_VERSION, recreatable: true, rank: 3 },
};

export function entityKindSpec(kind: string): EntityKindSpec | null {
  return Object.prototype.hasOwnProperty.call(REMOTE_ENTITY_KINDS, kind) ? REMOTE_ENTITY_KINDS[kind] : null;
}

/** Reserved for lot 06. Carried inside a payload; a personal copy is never published automatically. */
export type ReservedProvenance = {
  publicationId: string;
  publicationVersion: number;
  source: string;
  partial: boolean;
  sourceEntityId: string | null;
};

export type SyncRequestScope = {
  protocol: number;
  /** Guard against a session change. The server always stores auth.uid(). */
  expectedUserId: string;
  appId: RemoteAppId;
  installId: string;
};

export type RemoteOpKind = 'upsert' | 'delete';

export type RemoteOp = {
  opId: string;
  /** Local outbox sequence. Lets the server know which receipts are still needed. */
  seq: number;
  entityKind: string;
  entityId: string;
  kind: RemoteOpKind;
  baseRevision: number;
  payloadVersion: number;
  payload: string;
  digest: string;
};

export type RemoteEntity = {
  entityKind: string;
  entityId: string;
  revision: number;
  changeSeq: number;
  deleted: boolean;
  payloadVersion: number;
  payload: string;
  digest: string;
  originInstallId: string;
  anchor: string;
};

export type ConflictReason =
  | 'revision_mismatch' | 'tombstoned' | 'entity_missing' | 'payload_downgrade' | 'stale_operation'
  | 'parent_missing' | 'parent_deleted' | 'has_children' | 'reference_cycle' | 'target_mismatch';
export const REJECT_CODES = ['op_id_reused', 'invalid_op', 'payload_too_large', 'unsupported_kind', 'unsupported_payload', 'digest_mismatch', 'invalid_payload'] as const;
export type RejectCode = (typeof REJECT_CODES)[number];
export const CONFLICT_REASONS: readonly ConflictReason[] = ['revision_mismatch', 'tombstoned', 'entity_missing', 'payload_downgrade', 'stale_operation',
  'parent_missing', 'parent_deleted', 'has_children', 'reference_cycle', 'target_mismatch'];

export type OpResult =
  | { opId: string; outcome: 'applied' | 'converged'; revision: number; changeSeq: number; proof: string; replayed: boolean }
  | { opId: string; outcome: 'conflict'; reason: ConflictReason; remote: RemoteEntity | null; replayed: boolean }
  | { opId: string; outcome: 'rejected'; code: RejectCode }
  /** Temporary refusal. No receipt is stored and the same operation may be sent again. */
  | { opId: string; outcome: 'deferred'; code: 'quota_exceeded' };

export type InstallationState = 'reconciling' | 'ready';
export const RECONCILE_MODES = ['initial', 'restore', 'expired', 'discontinuity'] as const;
export type ReconcileMode = (typeof RECONCILE_MODES)[number];

export type OpenRequest = SyncRequestScope & {
  restoreEpoch: number;
  /** Local cursor, or null when the local database has none. */
  cursor: string | null;
  /** Every local operation up to this sequence is settled. */
  settledSeq: number;
};
export type OpenResponse = {
  protocol: number;
  spaceEpoch: string;
  head: string;
  floor: string;
  liveCount: number;
  stateHash: string;
  generation: number;
  state: InstallationState;
  mode: ReconcileMode | null;
};

export type PushRequest = SyncRequestScope & {
  generation: number;
  settledSeq: number;
  ops: RemoteOp[];
  confirmMassDelete?: boolean;
};
export type PushResponse = { head: string; stateHash: string; results: OpResult[] };

export type LookupRequest = SyncRequestScope & { generation: number; ops: RemoteOp[] };
export type LookupResponse = { results: Array<OpResult | null> };

export type PullRequest = SyncRequestScope & { generation: number; cursor: string; limit: number };
/** Independent description of a page, computed by the server over the covered range. */
export type PageCheck = { rangeCount: number; pageHash: string };
export type PullResponse = PageCheck & { entities: RemoteEntity[]; cursor: string; floor: string; hasMore: boolean; stateHash: string };

export type SnapshotRequest = SyncRequestScope & { generation: number; page: string | null; limit: number };
export type SnapshotResponse = PageCheck & {
  entities: RemoteEntity[];
  nextPage: string | null;
  /** Cursor to pull from once every page is applied. */
  resumeCursor: string;
  /** Number of entities in the space at the first page. Null afterwards. */
  total: number | null;
};

export type CompleteReconcileRequest = SyncRequestScope & { generation: number; cursor: string; settledSeq: number };
export type CompleteReconcileResponse = { state: 'ready'; generation: number };

export interface SyncTransport {
  open(request: OpenRequest): Promise<OpenResponse>;
  push(request: PushRequest): Promise<PushResponse>;
  lookup(request: LookupRequest): Promise<LookupResponse>;
  pull(request: PullRequest): Promise<PullResponse>;
  snapshot(request: SnapshotRequest): Promise<SnapshotResponse>;
  completeReconcile(request: CompleteReconcileRequest): Promise<CompleteReconcileResponse>;
}

export const SYNC_RPC: Readonly<Record<keyof SyncTransport, string>> = {
  open: 'anychess_sync_v1_open',
  push: 'anychess_sync_v1_push',
  lookup: 'anychess_sync_v1_lookup',
  pull: 'anychess_sync_v1_pull',
  snapshot: 'anychess_sync_v1_snapshot',
  completeReconcile: 'anychess_sync_v1_complete_reconcile',
};

export const SYNC_ERROR_CODES = [
  'unauthenticated',
  'owner_mismatch',
  'unsupported_protocol',
  'unsupported_app',
  'invalid_request',
  'batch_too_large',
  'stale_generation',
  'reconcile_required',
  'cursor_expired',
  'invalid_cursor',
  'mass_delete_refused',
  'quota_exceeded',
  'rate_limited',
  'unavailable',
  'invalid_response',
] as const;
export type SyncErrorCode = (typeof SYNC_ERROR_CODES)[number];

export class SyncTransportError extends Error {
  readonly code: SyncErrorCode;
  readonly retryAfterMs: number | null;
  constructor(code: SyncErrorCode, retryAfterMs: number | null = null) {
    super(code);
    this.name = 'SyncTransportError';
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

export type ErrorDisposition = 'retry' | 'refresh_session' | 'reconcile' | 'stop';

export function syncErrorDisposition(code: SyncErrorCode): ErrorDisposition {
  switch (code) {
    case 'rate_limited':
    case 'unavailable':
    case 'invalid_response':
    case 'quota_exceeded':
      return 'retry';
    case 'unauthenticated':
      return 'refresh_session';
    case 'stale_generation':
    case 'reconcile_required':
    case 'cursor_expired':
    case 'invalid_cursor':
      return 'reconcile';
    default:
      return 'stop';
  }
}

const BACKOFF_MS = [2_000, 8_000, 30_000, 120_000, 900_000];

export function syncRetryDelayMs(attempt: number, error?: SyncTransportError): number {
  if (error?.code === 'rate_limited') {
    const wait = error.retryAfterMs;
    return wait != null && wait > 0 ? Math.min(wait, 60_000) : 5_000;
  }
  if (error?.code === 'quota_exceeded') return BACKOFF_MS[BACKOFF_MS.length - 1];
  return BACKOFF_MS[Math.min(Math.max(attempt, 1), BACKOFF_MS.length) - 1];
}

export type SyncCursor = { spaceEpoch: string; seq: number; anchor: string };

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The anchor is the head of the space's change chain at that position. */
export function encodeCursor(spaceEpoch: string, seq: number, anchor: string): string {
  return `v1.${spaceEpoch}.${seq}.${anchor}`;
}

export function decodeCursor(cursor: unknown): SyncCursor | null {
  if (typeof cursor !== 'string') return null;
  const match = /^v1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(0|[1-9][0-9]{0,14})\.([0-9a-f]{16})$/.exec(cursor);
  return match ? { spaceEpoch: match[1], seq: Number(match[2]), anchor: match[3] } : null;
}

export async function genesisAnchor(spaceEpoch: string): Promise<string> {
  return (await syncPayloadDigest(`genesis\n${spaceEpoch}`)).slice(0, 16);
}

export async function nextAnchor(previous: string, e: Pick<RemoteEntity, 'changeSeq' | 'entityKind' | 'entityId' | 'revision' | 'digest'>): Promise<string> {
  return (await syncPayloadDigest([previous, e.changeSeq, e.entityKind, e.entityId, e.revision, e.digest].join('\n'))).slice(0, 16);
}

const STATE_MOD = 2n ** 48n;

/** Contribution of one live entity to the space checksum. */
export function entityStateTerm(kind: string, id: string, revision: number, digest: string): bigint {
  let h = 0n;
  for (const byte of new TextEncoder().encode(`${kind}\n${id}`)) h = (h * 131n + BigInt(byte)) % STATE_MOD;
  const d = BigInt(`0x${digest.slice(0, 12)}`);
  return (d + h + BigInt(revision) * 2654435761n) % STATE_MOD;
}

export function addStateTerm(total: bigint, term: bigint): bigint {
  return (((total + term) % STATE_MOD) + STATE_MOD) % STATE_MOD;
}

export function formatStateHash(total: bigint): string {
  return total.toString(16).padStart(12, '0');
}

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Identity of a whole operation. A replay must match every field. */
export function remoteOpFingerprint(op: RemoteOp): Promise<string> {
  return syncPayloadDigest(
    [op.entityKind, op.entityId, op.kind, String(op.baseRevision), String(op.payloadVersion), op.digest].join('\n'),
  );
}

export function remoteAckProof(opId: string, digest: string): string {
  return `ack:${opId}:${digest}`;
}

export function validRemoteId(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= SYNC_LIMITS.idLength * 2 &&
    Array.from(value).length <= SYNC_LIMITS.idLength && !/[\u0000-\u001f\u007f]/.test(value) && wellFormed(value)
  );
}

export const isCounter = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < 1e15;
const counter = isCounter;

/** Lone surrogates cannot be stored faithfully by PostgreSQL. */
export function wellFormed(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0xd800 || c > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (c > 0xdbff || !(next >= 0xdc00 && next <= 0xdfff)) return false;
    i++;
  }
  return true;
}

export function validateRemoteOp(op: RemoteOp): RejectCode | null {
  if (!op || !validRemoteId(op.opId) || !validRemoteId(op.entityId)) return 'invalid_op';
  if (op.kind !== 'upsert' && op.kind !== 'delete') return 'invalid_op';
  if (!counter(op.baseRevision) || !counter(op.seq) || op.seq < 1 || !counter(op.payloadVersion)) return 'invalid_op';
  if (typeof op.payload !== 'string' || op.payload.includes('\u0000') || !wellFormed(op.payload)) return 'invalid_op';
  if (utf8Length(op.payload) > SYNC_LIMITS.payloadBytes) return 'payload_too_large';
  if (typeof op.digest !== 'string' || !/^[0-9a-f]{64}$/.test(op.digest)) return 'invalid_op';
  const spec = entityKindSpec(op.entityKind);
  if (!spec) return 'unsupported_kind';
  if (op.payloadVersion < spec.minPayload || op.payloadVersion > spec.maxPayload) return 'unsupported_payload';
  return null;
}

/** Schema check of a payload. Runs after the digest check and before any reference is read. */
export function validatePayload(kind: string, id: string, version: number, payload: string, deleted: boolean): RejectCode | null {
  if (version !== LIBRARY_PAYLOAD_VERSION) return null;
  return isValidLibraryPayload(kind, id, payload, deleted) ? null : 'invalid_payload';
}

export function remoteOpBytes(op: RemoteOp): number {
  return utf8Length(op.payload) + SYNC_LIMITS.opOverheadBytes;
}

/** Split operations into batches within the protocol limits. */
export function batchRemoteOps(ops: readonly RemoteOp[]): RemoteOp[][] {
  const batches: RemoteOp[][] = [];
  let current: RemoteOp[] = [];
  let bytes = 0;
  for (const op of ops) {
    const size = remoteOpBytes(op);
    if (current.length && (current.length >= SYNC_LIMITS.pushOps || bytes + size > SYNC_LIMITS.pushBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(op);
    bytes += size;
  }
  if (current.length) batches.push(current);
  return batches;
}

export function isMassDelete(deletes: number, liveCount: number): boolean {
  if (deletes > SYNC_LIMITS.massDeleteCount) return true;
  return deletes >= SYNC_LIMITS.massDeleteMinimum && deletes * 2 > liveCount;
}

/**
 * Parent of an entity, read from its payload.
 * Version 2 payloads are validated first and an invalid one throws.
 * Version 1 keeps the lenient 05C reading.
 */
export function entityParent(kind: string, id: string, payload: string, version = 1): { kind: string; id: string } | null {
  if (version === LIBRARY_PAYLOAD_VERSION) {
    if (kind === 'annotation' && payload === '') {
      const cut = id.lastIndexOf(':');
      return cut > 0 ? { kind: 'game', id: id.slice(0, cut) } : null;
    }
    return libraryPayloadParent(kind, id, decodeLibraryPayload(kind, id, payload));
  }
  if (kind === 'annotation') {
    const cut = id.lastIndexOf(':');
    return cut > 0 ? { kind: 'game', id: id.slice(0, cut) } : null;
  }
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  const parent = kind === 'game' ? body.folderId : kind === 'folder' ? body.parentId : null;
  return typeof parent === 'string' && parent ? { kind: 'folder', id: parent } : null;
}

/** Byte order of UTF-8, as PostgreSQL "C" collation. */
export function compareIds(a: string, b: string): number {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}

export function pageHash(entities: readonly Pick<RemoteEntity, 'entityKind' | 'entityId' | 'revision' | 'digest' | 'changeSeq'>[]): string {
  let total = 0n;
  for (const e of entities) total = addStateTerm(total, entityStateTerm(e.entityKind, e.entityId, e.revision, e.digest) + BigInt(e.changeSeq));
  return formatStateHash(total);
}
