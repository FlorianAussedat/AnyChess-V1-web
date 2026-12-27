/**
 * Logical identity of restorable SQLite content.
 * Physical SHA-256 stays the transfer integrity check. This digest ignores
 * SQLite file layout, so two snapshots of the same restorable rows match.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Bytes } from './backupDigest.ts';

export const SQLITE_CLOUD_LOGICAL_DIGEST_VERSION = 1;

const PAGE = 100;

function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(String(value));
}

async function hashText(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text));
}

async function hashQuery(db: OpeningsSqlDatabase, sql: string, order: string): Promise<string> {
  let rolling = await hashText('empty');
  let offset = 0;
  for (;;) {
    const rows = await db.getAll<Record<string, string | number | null>>(
      `${sql} ORDER BY ${order} LIMIT ${PAGE} OFFSET ${offset}`,
    );
    if (rows.length === 0) break;
    for (const row of rows) rolling = await hashText(`${rolling}:${await hashText(canonical(row))}`);
    if (rows.length < PAGE) break;
    offset += PAGE;
  }
  return rolling;
}

// Order and projections are part of the vc5 wire format. Optional tables
// may be absent in older snapshots. Never use SELECT * for future sync state.
const RESTORABLE = [
  { table: 'meta', columns: 'key, value', order: 'key' },
  {
    table: 'folders',
    columns: 'id, name, parent_id, side, enabled, system_key, sort_index, created_at, updated_at',
    order: 'id',
  },
  {
    table: 'files',
    columns:
      'id, folder_id, filename, display_name, imported_at, updated_at, enabled, priority, sort_index, summary_json, pgn_text',
    order: 'id',
  },
  { table: 'kv_docs', columns: 'key, value', order: 'key' },
  { table: 'sync_deleted', columns: 'id', order: 'id' },
  {
    table: 'migration_operations',
    columns:
      'operation_id, owner_id, source_revision, target_generation, state, progress_cursor, counters_json, digests_json, created_at, updated_at, detail_json',
    order: 'operation_id',
  },
  {
    table: 'game_library_meta',
    columns: 'workspace_id, generation, key, value',
    order: 'workspace_id, generation, key',
  },
  {
    table: 'game_folders',
    columns:
      'workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision',
    order: 'workspace_id, generation, id',
  },
  {
    table: 'games',
    columns:
      'workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint, annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black, game_date, imported_at, updated_at, revision, source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json',
    order: 'workspace_id, generation, id',
  },
  {
    table: 'game_sources',
    columns: 'workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json',
    order: 'workspace_id, generation, game_id',
  },
  {
    table: 'game_annotations',
    columns: 'workspace_id, generation, game_id, kind, payload_json, updated_at',
    order: 'workspace_id, generation, game_id, kind',
  },
  {
    table: 'game_deleted_entities',
    columns: 'workspace_id, generation, id, entity_kind, deleted_at',
    order: 'workspace_id, generation, id',
  },
];

// Key by table or table.column. Every exclusion requires a documented reason.
const EXCLUDED: Readonly<Record<string, string>> = {};

async function classifiedTables(db: OpeningsSqlDatabase): Promise<Set<string> | null> {
  const tables = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'",
  );
  const present = new Set<string>();
  for (const { name } of tables) {
    const projection = RESTORABLE.find((item) => item.table === name);
    if (!projection) {
      if (Object.prototype.hasOwnProperty.call(EXCLUDED, name) && EXCLUDED[name].trim()) continue;
      return null;
    }
    const expected = new Set(projection.columns.split(', '));
    const columns = await db.getAll<{ name: string }>('PRAGMA table_xinfo("' + name + '")');
    for (const column of columns) {
      const key = name + '.' + column.name;
      if (!expected.delete(column.name) && !EXCLUDED[key]?.trim()) return null;
    }
    if (expected.size) return null;
    present.add(name);
  }
  return present;
}

/** Unknown schema disables logical deduplication. Physical verification still applies. */
export async function sqliteCloudLogicalDigest(db: OpeningsSqlDatabase): Promise<string | null> {
  const present = await classifiedTables(db);
  if (!present || RESTORABLE.slice(0, 4).some((item) => !present.has(item.table))) return null;
  const parts = [`v${SQLITE_CLOUD_LOGICAL_DIGEST_VERSION}`];
  for (const { table, columns, order } of RESTORABLE) {
    if (present.has(table)) parts.push(await hashQuery(db, `SELECT ${columns} FROM ${table}`, order));
  }
  return hashText(parts.join('|'));
}

export function logicalDigestFromInventory(
  inventory: Record<string, unknown> | null | undefined,
): string | null {
  if (!inventory) return null;
  if (inventory.logicalVersion !== SQLITE_CLOUD_LOGICAL_DIGEST_VERSION) return null;
  return typeof inventory.logicalDigest === 'string' && /^[a-f0-9]{64}$/.test(inventory.logicalDigest)
    ? inventory.logicalDigest
    : null;
}
