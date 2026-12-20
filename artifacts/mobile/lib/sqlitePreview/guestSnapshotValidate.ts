import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import {
  SQLITE_PREVIEW_GENERATION,
  SQLITE_PREVIEW_META,
  SQLITE_PREVIEW_ORIGIN,
  SQLITE_PREVIEW_OWNER,
  SQLITE_PREVIEW_SCHEMA,
} from './constants.ts';

export type GuestSnapshotIdentity = {
  spaceId: string;
  generation: string;
  owner: string;
  origin: string;
};

const REQUIRED_TABLES = [
  'meta',
  'folders',
  'files',
  'kv_docs',
  'game_folders',
  'games',
  'game_sources',
] as const;

async function metaValue(db: OpeningsSqlDatabase, key: string): Promise<string | null> {
  const row = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

/**
 * Integrity, identity, and business checks used before a generation is published
 * and again before a quarantined restore becomes active.
 */
export async function validateGuestSnapshot(
  db: OpeningsSqlDatabase,
  expectedSpaceId: string,
  expectedGeneration: string,
): Promise<GuestSnapshotIdentity> {
  await db.exec('PRAGMA foreign_keys = ON');
  const integrity = await db.getAll<Record<string, string>>('PRAGMA integrity_check');
  const integrityValue = integrity[0] ? Object.values(integrity[0])[0] : null;
  if (integrityValue !== 'ok') throw new Error('sqlitepreview_backup_integrity');
  const foreignKeys = await db.getAll<Record<string, string>>('PRAGMA foreign_key_check');
  if (foreignKeys.length > 0) throw new Error('sqlitepreview_backup_foreign_keys');

  const tables = await db.getAll<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'");
  const names = new Set(tables.map((row) => row.name));
  for (const table of REQUIRED_TABLES) {
    if (!names.has(table)) throw new Error('sqlitepreview_backup_empty');
  }

  const spaceId = await metaValue(db, SQLITE_PREVIEW_META.spaceId);
  const generation = await metaValue(db, SQLITE_PREVIEW_META.generation);
  const owner = await metaValue(db, SQLITE_PREVIEW_META.owner);
  const origin = await metaValue(db, SQLITE_PREVIEW_META.origin);
  const schema = await metaValue(db, SQLITE_PREVIEW_META.schema);
  if (
    !spaceId ||
    spaceId !== expectedSpaceId ||
    generation !== expectedGeneration ||
    generation !== SQLITE_PREVIEW_GENERATION ||
    owner !== SQLITE_PREVIEW_OWNER ||
    origin !== SQLITE_PREVIEW_ORIGIN ||
    schema !== SQLITE_PREVIEW_SCHEMA
  ) {
    throw new Error('sqlitepreview_backup_identity_mismatch');
  }

  const games = await db.getAll<{
    workspace_id: string;
    generation: number;
    id: string;
    folder_id: string | null;
  }>('SELECT workspace_id, generation, id, folder_id FROM games');
  for (const game of games) {
    if (game.workspace_id !== spaceId || String(game.generation) !== generation) {
      throw new Error('sqlitepreview_backup_business_mismatch');
    }
    const source = await db.getFirst<{ raw_pgn: string }>(
      'SELECT raw_pgn FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?',
      [game.workspace_id, game.generation, game.id],
    );
    if (!source?.raw_pgn) throw new Error('sqlitepreview_backup_business_mismatch');
    if (game.folder_id) {
      const folder = await db.getFirst<{ id: string }>(
        'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
        [game.workspace_id, game.generation, game.folder_id],
      );
      if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
    }
  }

  const files = await db.getAll<{ id: string; folder_id: string }>('SELECT id, folder_id FROM files');
  for (const file of files) {
    const folder = await db.getFirst<{ id: string }>('SELECT id FROM folders WHERE id = ?', [file.folder_id]);
    if (!folder) throw new Error('sqlitepreview_backup_business_mismatch');
  }

  const openingFolders = await db.getAll<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM folders',
  );
  const openingIds = new Set(openingFolders.map((folder) => folder.id));
  for (const folder of openingFolders) {
    if (folder.parent_id && !openingIds.has(folder.parent_id)) {
      throw new Error('sqlitepreview_backup_business_mismatch');
    }
  }

  await db.getAll<{ key: string }>('SELECT key FROM kv_docs');
  return { spaceId, generation, owner, origin };
}

export type GuestBackupInventory = {
  libraryFolderCount: number;
  folderCount: number;
  fileCount: number;
  gameCount: number;
  documentCount: number;
  preferencesIncluded: boolean;
};

export async function readGuestBackupInventory(db: OpeningsSqlDatabase): Promise<GuestBackupInventory> {
  const library = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM game_folders');
  const folders = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM folders');
  const files = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM files');
  const games = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM games');
  const docs = await db.getFirst<{ n: number }>('SELECT COUNT(*) AS n FROM kv_docs');
  const prefs = await db.getFirst<{ value: string }>(
    "SELECT value FROM kv_docs WHERE key = 'anychess.preferences.user.v1'",
  );
  return {
    libraryFolderCount: Number(library?.n ?? 0),
    folderCount: Number(folders?.n ?? 0),
    fileCount: Number(files?.n ?? 0),
    gameCount: Number(games?.n ?? 0),
    documentCount: Number(docs?.n ?? 0),
    preferencesIncluded: Boolean(prefs?.value),
  };
}
