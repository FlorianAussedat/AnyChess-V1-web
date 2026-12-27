/**
 * Logical identity of restorable SQLite content.
 * Physical SHA-256 stays the transfer integrity check. This digest ignores
 * SQLite file layout, so two snapshots of the same restorable rows match.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Bytes } from './backupDigest.ts';

export const SQLITE_CLOUD_LOGICAL_DIGEST_VERSION = 2;

/**
 * Technical sync tables are classified and excluded from logical identity.
 * A technical-only change must not create a new backup. Business columns,
 * including game_annotations.revision, stay inside the digest.
 */
export const SQLITE_CLOUD_DIGEST_EXCLUDED_TABLES = [
  'sync_meta',
  'sync_entity_state',
  'sync_outbox',
  'sync_checkpoint',
  'sync_conflicts',
  'sync_tombstones',
] as const;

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

async function tableExists(db: OpeningsSqlDatabase, name: string): Promise<boolean> {
  const row = await db.getFirst<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [name],
  );
  return Boolean(row?.name);
}

async function hashQuery(
  db: OpeningsSqlDatabase,
  sql: string,
  order: string,
): Promise<string> {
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

/** Digest of restorable rows. Does not include SQLite header or page layout. */
export async function sqliteCloudLogicalDigest(db: OpeningsSqlDatabase): Promise<string> {
  const parts = [
    `v${SQLITE_CLOUD_LOGICAL_DIGEST_VERSION}`,
    await hashQuery(db, 'SELECT key, value FROM meta', 'key'),
    await hashQuery(
      db,
      'SELECT id, name, parent_id, side, enabled, system_key, sort_index, created_at, updated_at FROM folders',
      'id',
    ),
    await hashQuery(
      db,
      'SELECT id, folder_id, filename, display_name, imported_at, updated_at, enabled, priority, sort_index, summary_json, pgn_text FROM files',
      'id',
    ),
    await hashQuery(db, 'SELECT key, value FROM kv_docs', 'key'),
  ];
  if (await tableExists(db, 'sync_deleted')) {
    parts.push(await hashQuery(db, 'SELECT id FROM sync_deleted', 'id'));
  }
  if (await tableExists(db, 'migration_operations')) {
    parts.push(
      await hashQuery(
        db,
        'SELECT operation_id, owner_id, source_revision, target_generation, state, progress_cursor, counters_json, digests_json, created_at, updated_at, detail_json FROM migration_operations',
        'operation_id',
      ),
    );
  }
  if (await tableExists(db, 'game_library_meta')) {
    parts.push(await hashQuery(db, 'SELECT workspace_id, generation, key, value FROM game_library_meta', 'workspace_id, generation, key'));
  }
  if (await tableExists(db, 'game_folders')) {
    parts.push(
      await hashQuery(
        db,
        'SELECT workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision FROM game_folders',
        'workspace_id, generation, id',
      ),
    );
  }
  if (await tableExists(db, 'games')) {
    parts.push(
      await hashQuery(
        db,
        `SELECT workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
                annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black,
                game_date, imported_at, updated_at, revision, source_file_name, platform, external_id,
                unknown_fields_json, analysis_meta_json
         FROM games`,
        'workspace_id, generation, id',
      ),
    );
  }
  if (await tableExists(db, 'game_sources')) {
    parts.push(
      await hashQuery(
        db,
        'SELECT workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json FROM game_sources',
        'workspace_id, generation, game_id',
      ),
    );
  }
  if (await tableExists(db, 'game_annotations')) {
    const annotationColumns = await db.getAll<{ name: string }>('PRAGMA table_info(game_annotations)');
    const hasRevision = annotationColumns.some((column) => column.name === 'revision');
    parts.push(
      await hashQuery(
        db,
        hasRevision
          ? 'SELECT workspace_id, generation, game_id, kind, payload_json, updated_at, revision FROM game_annotations'
          : 'SELECT workspace_id, generation, game_id, kind, payload_json, updated_at FROM game_annotations',
        'workspace_id, generation, game_id, kind',
      ),
    );
  }
  if (await tableExists(db, 'game_deleted_entities')) {
    parts.push(
      await hashQuery(
        db,
        'SELECT workspace_id, generation, id, entity_kind, deleted_at FROM game_deleted_entities',
        'workspace_id, generation, id',
      ),
    );
  }
  return hashText(parts.join('|'));
}

export function logicalDigestFromInventory(inventory: Record<string, unknown> | null | undefined): string | null {
  if (!inventory) return null;
  if (inventory.logicalVersion !== SQLITE_CLOUD_LOGICAL_DIGEST_VERSION) return null;
  return typeof inventory.logicalDigest === 'string' && /^[a-f0-9]{64}$/.test(inventory.logicalDigest)
    ? inventory.logicalDigest
    : null;
}
