import type {
  RepertoireStoreSnapshot,
  StoredPgnFile,
  RepertoireFolder,
} from '../repertoire/storage/types.ts';
import { coerceRepertoireStore, emptyRepertoireStore } from '../repertoire/storage/types.ts';
import type { OpeningsSqlDatabase, SqlValue } from './OpeningsSqliteDatabase.ts';
import {
  OPENINGS_ENGINE_META_KEY,
  OPENINGS_ENGINE_META_VALUE,
  OPENINGS_SQLITE_SCHEMA_SQL,
} from './schema.ts';
import {
  isRepertoireBodyKey,
  repertoireBodyKey,
} from '../repertoire/storage/repertoireBodyShards.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { isOpeningStatsBatchKey, OPENING_STATS_META_KEY } from '../openingStats/types.ts';

export function isOpeningsCorpusStorageKey(key: string): boolean {
  if (key === StorageKeys.repertoires.key) return true;
  if (key === StorageKeys.repertoiresLegacyV1.key) return true;
  if (isRepertoireBodyKey(key)) return true;
  if (key === OPENING_STATS_META_KEY) return true;
  if (isOpeningStatsBatchKey(key)) return true;
  // Keep mastery + enrichments + folder sheets out of AsyncStorage to avoid a second quota cliff.
  if (key === StorageKeys.openingLineMastery.key) return true;
  if (key === StorageKeys.openingEnrichments.key) return true;
  if (key === StorageKeys.openingFolderSheets.key) return true;
  if (key === StorageKeys.openingReviewLineActivation.key) return true;
  return false;
}

export async function ensureOpeningsSchema(db: OpeningsSqlDatabase): Promise<void> {
  await db.withTransaction(async (tx) => {
    const version = await tx.getFirst<{ user_version: number }>('PRAGMA user_version');
    // Lot 02A invariant: refuse unknown future PRAGMA user_version values.
    // Game-library DDL uses meta.library.schema, not user_version.
    if (version?.user_version !== 0) throw new Error('sqlite_unknown_version');
    const tables = await tx.getAll<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    if (tables.length) {
      const names = new Set(tables.map((row) => row.name));
      // Extra tables (game_*) are allowed; openings core must still be present.
      if (!['meta', 'files', 'folders', 'sync_deleted', 'kv_docs'].every((name) => names.has(name)))
        throw new Error('sqlite_schema_incomplete');
      const engine = await tx.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
        OPENINGS_ENGINE_META_KEY,
      ]);
      if (engine?.value !== OPENINGS_ENGINE_META_VALUE) throw new Error('sqlite_unknown_engine');
      const fk = await tx.getAll<{ table: string; from: string; to: string }>(
        'PRAGMA foreign_key_list(files)',
      );
      if (!fk.some((ref) => ref.table === 'folders' && ref.from === 'folder_id' && ref.to === 'id'))
        throw new Error('sqlite_foreign_keys');
      if (await tx.getFirst('PRAGMA foreign_key_check')) throw new Error('sqlite_foreign_keys');
      return;
    }
    await tx.exec(OPENINGS_SQLITE_SCHEMA_SQL);
    await tx.run('INSERT INTO meta (key, value) VALUES (?, ?)', [
      OPENINGS_ENGINE_META_KEY,
      OPENINGS_ENGINE_META_VALUE,
    ]);
  });
}
export async function clearOpeningsCorpus(db: OpeningsSqlDatabase): Promise<void> {
  await db.withTransaction(async (db) => {
    await db.run('DELETE FROM files');
    await db.run('DELETE FROM folders');
    await db.run('DELETE FROM sync_deleted');
    await db.run('DELETE FROM kv_docs');
  });
}

function intOrNull(value: boolean | undefined): number | null {
  if (value === undefined) return null;
  return value ? 1 : 0;
}

function boolFromSql(value: SqlValue): boolean | undefined {
  if (value === null || value === undefined) return undefined;
  return Number(value) !== 0;
}

export async function replaceRepertoireSnapshot(
  db: OpeningsSqlDatabase,
  snapshot: RepertoireStoreSnapshot,
): Promise<void> {
  await db.withTransaction(async (db) => {
    await db.run('DELETE FROM files');
    await db.run('DELETE FROM folders');
    await db.run('DELETE FROM sync_deleted');

    for (const folder of snapshot.folders) {
      await db.run(
        `INSERT INTO folders (id, name, parent_id, side, enabled, system_key, sort_index, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          folder.id,
          folder.name,
          folder.parentId ?? null,
          folder.side ?? null,
          intOrNull(folder.enabled),
          folder.systemKey ?? null,
          folder.sortIndex ?? null,
          folder.createdAt,
          folder.updatedAt,
        ],
      );
    }

    for (const file of snapshot.files) {
      await db.run(
        `INSERT INTO files (id, folder_id, filename, display_name, imported_at, updated_at, enabled, priority, sort_index, summary_json, pgn_text)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          file.id,
          file.folderId,
          file.filename,
          file.displayName ?? null,
          file.importedAt,
          file.updatedAt ?? null,
          intOrNull(file.enabled),
          intOrNull(file.priority),
          file.sortIndex ?? null,
          JSON.stringify(file.summary),
          file.pgnText,
        ],
      );
    }

    for (const id of snapshot.syncDeletedIds ?? []) {
      await db.run('INSERT INTO sync_deleted (id) VALUES (?)', [id]);
    }

    // Keep a projected stub index + body envelopes for cloud sync readers.
    await projectRepertoireSyncDocs(db, snapshot);
  });
}

async function projectRepertoireSyncDocs(
  db: OpeningsSqlDatabase,
  snapshot: RepertoireStoreSnapshot,
): Promise<void> {
  const stubFiles = snapshot.files.map((file) => ({
    ...file,
    pgnText: '',
  }));
  const index: RepertoireStoreSnapshot = {
    version: 2,
    folders: snapshot.folders,
    files: stubFiles,
    ...(snapshot.syncDeletedIds?.length ? { syncDeletedIds: [...snapshot.syncDeletedIds] } : {}),
  };
  await upsertKvDoc(db, StorageKeys.repertoires.key, JSON.stringify(index));
  // Remove previous body docs then rewrite current set.
  const existingBodies = await listKvKeysByPrefix(db, 'anychess.repertoire.body.');
  for (const key of existingBodies) {
    await db.run('DELETE FROM kv_docs WHERE key = ?', [key]);
  }
  for (const file of snapshot.files) {
    const envelope = JSON.stringify({
      version: 1,
      pgnText: file.pgnText,
      updatedAt: file.updatedAt ?? file.importedAt,
    });
    await upsertKvDoc(db, repertoireBodyKey(file.id), envelope);
  }
}

export async function loadRepertoireSnapshot(
  db: OpeningsSqlDatabase,
): Promise<RepertoireStoreSnapshot> {
  const folderRows = await db.getAll<Record<string, SqlValue>>('SELECT * FROM folders');
  const fileRows = await db.getAll<Record<string, SqlValue>>('SELECT * FROM files');
  const deletedRows = await db.getAll<{ id: SqlValue }>('SELECT id FROM sync_deleted');

  if (!folderRows.length && !fileRows.length && !deletedRows.length) {
    return emptyRepertoireStore();
  }

  const folders: RepertoireFolder[] = folderRows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    parentId: row.parent_id == null ? null : String(row.parent_id),
    side: row.side === 'white' || row.side === 'black' ? row.side : undefined,
    enabled: boolFromSql(row.enabled),
    systemKey: row.system_key === 'unfiled' ? 'unfiled' : undefined,
    sortIndex: row.sort_index == null ? undefined : Number(row.sort_index),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));

  const files: StoredPgnFile[] = fileRows.map((row) => {
    const summary = JSON.parse(String(row.summary_json));
    if (!summary || typeof summary !== 'object' || Array.isArray(summary))
      throw new Error('sqlite_invalid_summary');
    return {
      id: String(row.id),
      folderId: String(row.folder_id),
      filename: String(row.filename),
      displayName: row.display_name == null ? undefined : String(row.display_name),
      importedAt: String(row.imported_at),
      updatedAt: row.updated_at == null ? undefined : String(row.updated_at),
      enabled: boolFromSql(row.enabled),
      priority: boolFromSql(row.priority),
      sortIndex: row.sort_index == null ? undefined : Number(row.sort_index),
      summary,
      pgnText: String(row.pgn_text ?? ''),
    };
  });

  const raw = {
    version: 2 as const,
    folders,
    files,
    syncDeletedIds: deletedRows.map((r) => String(r.id)),
  };
  const checked = coerceRepertoireStore(raw);
  if (
    !checked ||
    checked.files.length !== files.length ||
    checked.folders.length !== folders.length
  )
    throw new Error('sqlite_invalid_corpus');
  return checked;
}

export async function upsertKvDoc(
  db: OpeningsSqlDatabase,
  key: string,
  value: string,
): Promise<void> {
  await db.run('DELETE FROM kv_docs WHERE key = ?', [key]);
  await db.run('INSERT INTO kv_docs (key, value) VALUES (?, ?)', [key, value]);
}

export async function readKvDoc(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: SqlValue }>('SELECT value FROM kv_docs WHERE key = ?', [
    key,
  ]);
  return row?.value == null ? null : String(row.value);
}

export async function deleteKvDoc(db: OpeningsSqlDatabase, key: string): Promise<void> {
  await db.run('DELETE FROM kv_docs WHERE key = ?', [key]);
}

export async function listKvKeysByPrefix(
  db: OpeningsSqlDatabase,
  prefix: string,
): Promise<string[]> {
  const rows = await db.getAll<{ key: SqlValue }>('SELECT key FROM kv_docs WHERE key LIKE ?', [
    `${prefix}%`,
  ]);
  return rows.map((r) => String(r.key));
}

/**
 * Apply a cloud/KV write for a corpus key into SQLite.
 * Repertoire index writes hydrate stubs with existing PGN when bodies are absent.
 */
export async function applyCorpusKvWrite(
  db: OpeningsSqlDatabase,
  key: string,
  value: string | null,
): Promise<void> {
  return db.withTransaction((tx) => applyProjection(tx, key, value));
}

async function applyProjection(db: OpeningsSqlDatabase, key: string, value: string | null) {
  if (value == null) {
    if (key === StorageKeys.repertoires.key) {
      await db.withTransaction(async (db) => {
        await db.run('DELETE FROM files');
        await db.run('DELETE FROM folders');
        await db.run('DELETE FROM sync_deleted');
        for (const bodyKey of await listKvKeysByPrefix(db, 'anychess.repertoire.body.')) {
          await db.run('DELETE FROM kv_docs WHERE key = ?', [bodyKey]);
        }
        await db.run('DELETE FROM kv_docs WHERE key = ?', [StorageKeys.repertoires.key]);
      });
      return;
    }
    await deleteKvDoc(db, key);
    return;
  }

  if (key === StorageKeys.repertoires.key) {
    const parsed = coerceRepertoireStore(JSON.parse(value));
    if (!parsed) throw new Error('sqlite_invalid_index');
    // Merge stub index with existing PGN / body envelopes when cloud sends stubs.
    const current = await loadRepertoireSnapshot(db);
    const pgnById = new Map(current.files.map((f) => [f.id, f.pgnText]));
    for (const file of parsed.files) {
      if (file.pgnText) continue;
      const fromDb = pgnById.get(file.id);
      if (fromDb) {
        file.pgnText = fromDb;
        continue;
      }
      const body = await readKvDoc(db, repertoireBodyKey(file.id));
      if (!body) continue;
      const env = JSON.parse(body);
      if (typeof env?.pgnText !== 'string') throw new Error('sqlite_invalid_body');
      file.pgnText = env.pgnText;
    }
    await replaceRepertoireSnapshot(db, parsed);
    return;
  }

  if (isRepertoireBodyKey(key)) {
    await upsertKvDoc(db, key, value);
    const env = JSON.parse(value);
    const fileId = key.slice('anychess.repertoire.body.'.length, -'.v1'.length);
    if (!fileId || typeof env?.pgnText !== 'string') throw new Error('sqlite_invalid_body');
    await db.run('UPDATE files SET pgn_text = ?, updated_at = ? WHERE id = ?', [
      env.pgnText,
      env.updatedAt ?? null,
      fileId,
    ]);
    return;
  }

  await upsertKvDoc(db, key, value);
}
