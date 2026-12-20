/**
 * Openings repertoire on the admitted guest database.
 * Uses the openings tables already installed in sqlitepreview-guest.db.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { parsePgn } from '../repertoire/pgnParser.ts';
import { SqlitePreviewError } from './errors.ts';

export type GuestOpeningFolder = {
  id: string;
  name: string;
  parentId: string | null;
  fileCount: number;
};

export type GuestOpeningFile = {
  id: string;
  folderId: string;
  name: string;
  pgn: string;
  moves: string[];
};

function inputError(code: string): SqlitePreviewError {
  return new SqlitePreviewError(code, false);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function mainLine(pgn: string): string[] {
  const games = parsePgn(pgn);
  const root = games[0]?.root;
  const moves: string[] = [];
  let cursor = root;
  while (cursor) {
    moves.push(cursor.san);
    cursor = cursor.next;
  }
  return moves;
}

export async function listGuestOpeningFolders(
  db: OpeningsSqlDatabase,
): Promise<GuestOpeningFolder[]> {
  const rows = await db.getAll<{ id: string; name: string; parent_id: string | null; file_count: number }>(
    `SELECT f.id, f.name, f.parent_id,
            (SELECT COUNT(*) FROM files WHERE folder_id = f.id) AS file_count
     FROM folders f
     ORDER BY f.name COLLATE NOCASE, f.id`,
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    fileCount: Number(row.file_count ?? 0),
  }));
}

export async function createGuestOpeningFolder(
  db: OpeningsSqlDatabase,
  name: string,
): Promise<GuestOpeningFolder> {
  const trimmed = name.trim();
  if (!trimmed) throw inputError('sqlitepreview_folder_empty');
  const id = newId('opening');
  const now = String(Date.now());
  await db.run(
    `INSERT INTO folders (id, name, parent_id, side, enabled, system_key, sort_index, created_at, updated_at)
     VALUES (?, ?, NULL, 'white', 1, NULL, 0, ?, ?)`,
    [id, trimmed, now, now],
  );
  return { id, name: trimmed, parentId: null, fileCount: 0 };
}

export async function listGuestOpeningFiles(
  db: OpeningsSqlDatabase,
  folderId: string,
): Promise<GuestOpeningFile[]> {
  const rows = await db.getAll<{ id: string; folder_id: string; display_name: string | null; filename: string; pgn_text: string }>(
    `SELECT id, folder_id, display_name, filename, pgn_text FROM files
     WHERE folder_id = ? ORDER BY display_name COLLATE NOCASE, id`,
    [folderId],
  );
  return rows.map((row) => ({
    id: row.id,
    folderId: row.folder_id,
    name: row.display_name ?? row.filename,
    pgn: row.pgn_text,
    moves: mainLine(row.pgn_text),
  }));
}

export async function importGuestOpeningPgn(
  db: OpeningsSqlDatabase,
  folderId: string,
  name: string,
  pgn: string,
): Promise<GuestOpeningFile> {
  const folder = await db.getFirst<{ id: string }>('SELECT id FROM folders WHERE id = ?', [folderId]);
  if (!folder) throw inputError('sqlitepreview_folder_missing');
  const moves = mainLine(pgn);
  if (moves.length === 0) throw inputError('sqlitepreview_opening_empty');
  const id = newId('line');
  const now = String(Date.now());
  const title = name.trim() || 'Ligne';
  await db.run(
    `INSERT INTO files (id, folder_id, filename, display_name, imported_at, updated_at, enabled, priority, sort_index, summary_json, pgn_text)
     VALUES (?, ?, ?, ?, ?, ?, 1, NULL, 0, ?, ?)`,
    [id, folderId, `${title}.pgn`, title, now, now, JSON.stringify({ games: 1 }), pgn],
  );
  return { id, folderId, name: title, pgn, moves };
}

export async function readGuestOpeningFile(
  db: OpeningsSqlDatabase,
  fileId: string,
): Promise<GuestOpeningFile | null> {
  const row = await db.getFirst<{ id: string; folder_id: string; display_name: string | null; filename: string; pgn_text: string }>(
    'SELECT id, folder_id, display_name, filename, pgn_text FROM files WHERE id = ?',
    [fileId],
  );
  if (!row) return null;
  return {
    id: row.id,
    folderId: row.folder_id,
    name: row.display_name ?? row.filename,
    pgn: row.pgn_text,
    moves: mainLine(row.pgn_text),
  };
}
