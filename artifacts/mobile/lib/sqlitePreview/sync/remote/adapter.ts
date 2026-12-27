import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import type { SyncOutboxRow } from '../outbox.ts';
import type { SyncEntityKind } from '../schema.ts';
import { compareIds, entityKindSpec, LEGACY_05C_ENTITY_KINDS, REMOTE_ENTITY_KINDS, type EntityKinds, type RemoteEntity, type RemoteOp } from './contract.ts';

export type LocalEntity = { entityKind: SyncEntityKind; entityId: string; payload: string };
export type LocalScan = { entities: LocalEntity[]; next: string | null };

/** Business side of the protocol. */
export interface SyncLocalAdapter {
  list(db: OpeningsSqlDatabase): Promise<LocalEntity[]>;
  read(db: OpeningsSqlDatabase, entityKind: SyncEntityKind, entityId: string): Promise<LocalEntity | null>;
  /** Writes remote content inside the caller's transaction and records no outbox operation. */
  apply(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<void>;
  /** Payload version this adapter reads and writes. */
  readonly payloadVersion?: number;
  /** Payload profile. Defaults to the final contract. */
  readonly kinds?: EntityKinds;
  /**
   * Whether `entity` can be written now. A blocked entity waits for later
   * entities of the same stream. Unresolved references become conflicts
   * unless canDefer identifies an incomplete publication.
   */
  blocked?(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<string | null>;
  /**
   * Applies a blocked parent together with its blocked children when neither
   * can be written alone. Returns false when the group cannot be written.
   */
  regroup?(db: OpeningsSqlDatabase, parent: RemoteEntity, children: RemoteEntity[]): Promise<boolean>;
  /** Only for clean entities whose counterpart may arrive in a later cycle. */
  canDefer?(db: OpeningsSqlDatabase, entity: RemoteEntity, reason: string): Promise<boolean>;
  /** Bounded iteration over local entities. */
  batches?(db: OpeningsSqlDatabase): AsyncIterable<LocalEntity[]>;
  ids?(db: OpeningsSqlDatabase): AsyncIterable<Array<Pick<LocalEntity, 'entityKind' | 'entityId'>>>;
  /** Resumable step over local entities in a stable order. */
  scan?(db: OpeningsSqlDatabase, after: string | null, size: number, withPayload?: boolean): Promise<LocalScan>;
  /** Called after remote changes were committed. */
  committed?(): void;
}

export const profileOf = (adapter: SyncLocalAdapter): EntityKinds => adapter.kinds ?? REMOTE_ENTITY_KINDS;
export const rankOf = (kind: string) => entityKindSpec(kind, LEGACY_05C_ENTITY_KINDS)?.rank ?? 99;

export async function scanLocal(adapter: SyncLocalAdapter, db: OpeningsSqlDatabase, after: string | null, size: number, withPayload = true): Promise<LocalScan> {
  if (adapter.scan) return adapter.scan(db, after, size, withPayload);
  const all = (await adapter.list(db)).sort((a, b) => rankOf(a.entityKind) - rankOf(b.entityKind) || compareIds(a.entityId, b.entityId));
  const from = after === null ? null : (JSON.parse(after) as [number, string]);
  const rest = from ? all.filter((e) => rankOf(e.entityKind) > from[0] || (rankOf(e.entityKind) === from[0] && compareIds(e.entityId, from[1]) > 0)) : all;
  const entities = rest.slice(0, size);
  const last = entities[entities.length - 1];
  return { entities, next: rest.length > size && last ? JSON.stringify([rankOf(last.entityKind), last.entityId]) : null };
}

export function remoteOpFromOutbox(row: SyncOutboxRow, payloadVersion = 2): RemoteOp {
  return {
    opId: row.op_id,
    seq: Number(row.seq),
    entityKind: row.entity_kind,
    entityId: row.entity_id,
    kind: row.op_kind === 'delete' ? 'delete' : 'upsert',
    baseRevision: Number(row.base_revision),
    payloadVersion,
    payload: row.payload,
    digest: row.digest,
  };
}
