/**
 * Local sync foundation schema. Product schema 2 adds these tables.
 * library.schema stays 1: the library tables themselves are unchanged except
 * for the additive game_annotations.revision column.
 */
export const SQLITE_PREVIEW_SCHEMA_V1 = '1';
export const SQLITE_PREVIEW_SCHEMA_V2 = '2';

export const SYNC_FOUNDATION_TABLES = [
  'sync_meta',
  'sync_entity_state',
  'sync_outbox',
  'sync_checkpoint',
  'sync_conflicts',
  'sync_tombstones',
] as const;

export const SYNC_FOUNDATION_INDEXES = [
  'idx_sync_outbox_owner_status_seq',
  'idx_sync_outbox_entity_seq',
  'idx_sync_conflicts_entity',
  'idx_sync_tombstones_deleted',
] as const;

/** Exact columns of each technical table. Digest classification and validation use this list. */
export const SYNC_FOUNDATION_COLUMNS: Readonly<Record<(typeof SYNC_FOUNDATION_TABLES)[number], readonly string[]>> = {
  sync_meta: ['key', 'value'],
  sync_entity_state: [
    'owner_id', 'app_id', 'entity_kind', 'entity_id', 'local_revision', 'remote_revision',
    'base_revision', 'digest', 'deleted', 'updated_at', 'revision_counter',
  ],
  sync_outbox: [
    'op_id', 'owner_id', 'app_id', 'seq', 'entity_kind', 'entity_id', 'op_kind', 'local_revision',
    'base_revision', 'digest', 'payload', 'status', 'created_at', 'updated_at', 'attempt_count',
    'last_error', 'ack_proof', 'origin_install_id', 'restore_epoch',
  ],
  sync_checkpoint: ['owner_id', 'app_id', 'pull_cursor', 'push_seq', 'invalidated', 'updated_at'],
  sync_conflicts: [
    'version_id', 'owner_id', 'app_id', 'entity_kind', 'entity_id', 'op_id', 'op_kind', 'revision',
    'digest', 'payload', 'origin', 'reason', 'created_at',
  ],
  sync_tombstones: ['owner_id', 'app_id', 'entity_kind', 'entity_id', 'deleted_at', 'local_revision', 'parent_id'],
};

export const SYNC_META_INSTALL_ID = 'install_id';
export const SYNC_META_APP_ID = 'app_id';
export const SYNC_META_ARMED = 'armed';
export const SYNC_META_NEXT_SEQ = 'next_seq';
/** Written inside the reconciliation transaction on the restored database. */
export const SYNC_META_RESTORE_RECONCILED = 'restore_reconciled';
/** Incremented by every restore. Operations from an older epoch are never republished blindly. */
export const SYNC_META_RESTORE_EPOCH = 'restore_epoch';
/** Highest sequence of a pruned acknowledgement. */
export const SYNC_META_PRUNED_SEQ = 'pruned_seq';

export const SYNC_OUTBOX_STATUSES = [
  'pending',
  'in_flight',
  'acked',
  'retry',
  'conflict',
  'blocked',
] as const;

export type SyncOutboxStatus = (typeof SYNC_OUTBOX_STATUSES)[number];

export const SYNC_ENTITY_KINDS = ['folder', 'game', 'annotation'] as const;
export type SyncEntityKind = (typeof SYNC_ENTITY_KINDS)[number];

export const SYNC_OP_KINDS = ['create', 'update', 'delete', 'move', 'rename'] as const;
export type SyncOpKind = (typeof SYNC_OP_KINDS)[number];

/** Acked rows older than the tombstone retention window may be pruned. */
export const SYNC_ACKED_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
export const SYNC_TOMBSTONE_RETENTION_MS = SYNC_ACKED_RETENTION_MS;

export type SyncConflictOrigin = 'local' | 'restored' | 'remote';

export const SYNC_FOUNDATION_SQL = `
CREATE TABLE IF NOT EXISTS sync_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

-- local_revision, digest and deleted describe one content together.
-- local_revision = 0 with digest NULL means the content of this file is unknown.
-- revision_counter is the monotonic high-water mark used to number new operations.
-- remote_revision is the highest remote revision known to this device.
-- base_revision is the remote revision on which the current content is based.
CREATE TABLE IF NOT EXISTS sync_entity_state (
  owner_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  local_revision INTEGER NOT NULL,
  remote_revision INTEGER,
  base_revision INTEGER NOT NULL DEFAULT 0,
  digest TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  revision_counter INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, app_id, entity_kind, entity_id)
);

CREATE TABLE IF NOT EXISTS sync_outbox (
  op_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op_kind TEXT NOT NULL,
  local_revision INTEGER NOT NULL,
  base_revision INTEGER NOT NULL,
  digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  ack_proof TEXT,
  origin_install_id TEXT NOT NULL,
  restore_epoch INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner_id, app_id, seq)
);

CREATE TABLE IF NOT EXISTS sync_checkpoint (
  owner_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  pull_cursor TEXT NOT NULL DEFAULT '0',
  push_seq INTEGER NOT NULL DEFAULT 0,
  invalidated INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, app_id)
);

CREATE TABLE IF NOT EXISTS sync_conflicts (
  version_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op_id TEXT,
  op_kind TEXT NOT NULL,
  revision INTEGER NOT NULL,
  digest TEXT NOT NULL,
  payload TEXT NOT NULL,
  origin TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_tombstones (
  owner_id TEXT NOT NULL,
  app_id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  deleted_at INTEGER NOT NULL,
  local_revision INTEGER NOT NULL,
  parent_id TEXT,
  PRIMARY KEY (owner_id, app_id, entity_kind, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_owner_status_seq
  ON sync_outbox(owner_id, app_id, status, seq);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_entity_seq
  ON sync_outbox(owner_id, app_id, entity_kind, entity_id, seq);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_entity
  ON sync_conflicts(owner_id, app_id, entity_kind, entity_id, revision);
CREATE INDEX IF NOT EXISTS idx_sync_tombstones_deleted
  ON sync_tombstones(owner_id, app_id, deleted_at);
`;
