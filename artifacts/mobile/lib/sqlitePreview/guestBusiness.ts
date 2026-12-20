import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { parsePgn } from '../repertoire/pgnParser.ts';
import { SQLITE_PREVIEW_GENERATION } from './constants.ts';
import { SqlitePreviewError } from './errors.ts';

export const SQLITE_PREVIEW_SYNTHETIC_PGN = `[Event "SQLite Essai"]
[Site "AnyChess"]
[Date "2026.12.19"]
[Round "1"]
[White "Essai"]
[Black "Invite"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
`;

export type GuestBusinessSnapshot = {
  folderId: string;
  folderName: string;
  fileId: string;
  gameId: string;
  white: string;
  black: string;
  result: string;
  moves: string[];
  pgn: string;
};

function mainLine(pgn: string): { headers: Record<string, string>; moves: string[] } {
  const games = parsePgn(pgn);
  if (games.length !== 1) throw new SqlitePreviewError('sqlitepreview_pgn_game_count');
  const moves: string[] = [];
  let cursor = games[0].root;
  while (cursor) {
    moves.push(cursor.san);
    cursor = cursor.next;
  }
  return { headers: games[0].headers, moves };
}

export async function writeSyntheticGuestBusiness(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<GuestBusinessSnapshot> {
  const parsed = mainLine(SQLITE_PREVIEW_SYNTHETIC_PGN);
  const generation = Number(SQLITE_PREVIEW_GENERATION);
  const folderId = 'folder-essai';
  const fileId = 'file-essai';
  const gameId = 'game-essai';
  const now = Date.now();
  await db.withTransaction(async (tx) => {
    await tx.run(
      `INSERT INTO folders (id, name, parent_id, side, enabled, system_key, sort_index, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, 1, NULL, 0, ?, ?)`,
      [folderId, 'Dossier Essai', String(now), String(now)],
    );
    await tx.run(
      `INSERT INTO files (id, folder_id, filename, display_name, imported_at, updated_at, enabled, priority, sort_index, summary_json, pgn_text)
       VALUES (?, ?, ?, ?, ?, ?, 1, NULL, 0, ?, ?)`,
      [
        fileId,
        folderId,
        'essai.pgn',
        'Partie Essai',
        String(now),
        String(now),
        JSON.stringify({ games: 1 }),
        SQLITE_PREVIEW_SYNTHETIC_PGN,
      ],
    );
    await tx.run(
      `INSERT INTO game_folders (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, NULL, NULL, 0, ?, ?, 1)`,
      [spaceId, generation, folderId, 'Dossier Essai', now, now],
    );
    await tx.run(
      `INSERT INTO games (
        workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
        annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black,
        game_date, imported_at, updated_at, revision, source_file_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        spaceId,
        generation,
        gameId,
        folderId,
        'Partie Essai',
        parsed.moves.join(' '),
        parsed.moves.join(' '),
        'none',
        JSON.stringify(parsed.headers),
        'start',
        JSON.stringify(parsed.moves),
        parsed.headers.Result ?? '1-0',
        parsed.headers.White ?? 'Essai',
        parsed.headers.Black ?? 'Invite',
        parsed.headers.Date ?? '',
        now,
        now,
        'essai.pgn',
      ],
    );
    await tx.run(
      `INSERT INTO game_sources (workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [spaceId, generation, gameId, SQLITE_PREVIEW_SYNTHETIC_PGN, 'synthetic', JSON.stringify({ source: 's2' })],
    );
  });
  return readGuestBusiness(db, spaceId);
}

export async function readGuestBusiness(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<GuestBusinessSnapshot> {
  const generation = Number(SQLITE_PREVIEW_GENERATION);
  const folder = await db.getFirst<{ id: string; name: string }>(
    'SELECT id, name FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, generation, 'folder-essai'],
  );
  const file = await db.getFirst<{ id: string; pgn_text: string }>(
    'SELECT id, pgn_text FROM files WHERE id = ?',
    ['file-essai'],
  );
  const game = await db.getFirst<{
    id: string;
    white: string;
    black: string;
    result: string;
    moves_json: string;
  }>(
    'SELECT id, white, black, result, moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, generation, 'game-essai'],
  );
  if (!folder || !file || !game) throw new SqlitePreviewError('sqlitepreview_business_missing');
  return {
    folderId: folder.id,
    folderName: folder.name,
    fileId: file.id,
    gameId: game.id,
    white: game.white,
    black: game.black,
    result: game.result,
    moves: (JSON.parse(game.moves_json) as Array<string | { san: string }>).map((move) =>
      typeof move === 'string' ? move : move.san,
    ),
    pgn: file.pgn_text,
  };
}

export function sameGuestBusiness(left: GuestBusinessSnapshot, right: GuestBusinessSnapshot): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
