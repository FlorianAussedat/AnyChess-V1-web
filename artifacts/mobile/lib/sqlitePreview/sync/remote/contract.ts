/**
 * Version 1 of the remote sync contract. Transport-neutral.
 * Product sync stays disabled: no screen or service calls this module.
 */
import { syncPayloadDigest } from '../outbox.ts';
import type { SyncAppId } from '../appId.ts';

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
} as const;

export type RemoteAppId = Exclude<SyncAppId, 'production'>;

export type EntityKindSpec = { minPayload: number; maxPayload: number; recreatable: boolean; rank: number };

/** Kinds accepted by protocol 1. Later lots register more kinds on the server. */
export const REMOTE_ENTITY_KINDS: Readonly<Record<string, EntityKindSpec>> = {
  folder: { minPayload: 1, maxPayload: 1, recreatable: false, rank: 1 },
  game: { minPayload: 1, maxPayload: 1, recreatable: false, rank: 2 },
  annotation: { minPayload: 1, maxPayload: 1, recreatable: true, rank: 3 },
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
};

export type ConflictReason = 'revision_mismatch' | 'tombstoned' | 'entity_missing' | 'payload_downgrade' | 'stale_operation';
export type RejectCode = 'op_id_reused' | 'invalid_op' | 'unsupported_kind' | 'unsupported_payload' | 'digest_mismatch';

export type OpResult =
  | { opId: string; outcome: 'applied' | 'converged'; revision: number; changeSeq: number; proof: string; replayed: boolean }
  | { opId: string; outcome: 'conflict'; reason: ConflictReason; remote: RemoteEntity | null; replayed: boolean }
  | { opId: string; outcome: 'rejected'; code: RejectCode };

export type InstallationState = 'reconciling' | 'ready';
export type ReconcileMode = 'initial' | 'restore' | 'expired';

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
export type PushResponse = { head: string; results: OpResult[] };

export type LookupRequest = SyncRequestScope & { generation: number; ops: RemoteOp[] };
export type LookupResponse = { results: Array<OpResult | null> };

export type PullRequest = SyncRequestScope & { generation: number; cursor: string; limit: number };
export type PullResponse = { entities: RemoteEntity[]; cursor: string; hasMore: boolean };

export type SnapshotRequest = SyncRequestScope & { generation: number; page: string | null; limit: number };
export type SnapshotResponse = {
  entities: RemoteEntity[];
  nextPage: string | null;
  /** Cursor to pull from once every page is applied. */
  resumeCursor: string;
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

export function encodeCursor(spaceEpoch: string, seq: number): string {
  return `v1.${spaceEpoch}.${seq}`;
}

export function decodeCursor(cursor: string): { spaceEpoch: string; seq: number } | null {
  const match = /^v1\.([0-9a-f-]{36})\.(0|[1-9][0-9]{0,14})$/.exec(cursor);
  return match ? { spaceEpoch: match[1], seq: Number(match[2]) } : null;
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
    Array.from(value).length <= SYNC_LIMITS.idLength && !/[\u0000-\u001f\u007f]/.test(value)
  );
}

const counter = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

export function validateRemoteOp(op: RemoteOp): RejectCode | null {
  if (!op || !validRemoteId(op.opId) || !validRemoteId(op.entityId)) return 'invalid_op';
  if (op.kind !== 'upsert' && op.kind !== 'delete') return 'invalid_op';
  if (!counter(op.baseRevision) || !counter(op.seq) || op.seq < 1 || !counter(op.payloadVersion)) return 'invalid_op';
  if (typeof op.payload !== 'string' || op.payload.includes('\u0000') || utf8Length(op.payload) > SYNC_LIMITS.payloadBytes) {
    return 'invalid_op';
  }
  if (typeof op.digest !== 'string' || !/^[0-9a-f]{64}$/.test(op.digest)) return 'invalid_op';
  const spec = entityKindSpec(op.entityKind);
  if (!spec) return 'unsupported_kind';
  if (op.payloadVersion < spec.minPayload || op.payloadVersion > spec.maxPayload) return 'unsupported_payload';
  return null;
}

export function remoteOpBytes(op: RemoteOp): number {
  return utf8Length(op.payload) + 512;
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
