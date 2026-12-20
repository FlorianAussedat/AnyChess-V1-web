/**
 * Guest chess library for SQLite Essai.
 * Reads and writes only the admitted space in sqlitepreview-guest.db.
 * No AsyncStorage, cloud, account switch, or historical router.
 */
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { fingerprintGame, importPgnGames } from '../gameLibrary/importPgnGames.ts';
import type { ImportedChessGame, ImportedGameMove } from '../gameLibrary/types.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../gameLibrary/unfiledFolder.ts';
import { SQLITE_PREVIEW_GENERATION } from './constants.ts';
import { SqlitePreviewError } from './errors.ts';

export type GuestLibraryFolder = {
  id: string;
  name: string;
  systemKey: string | null;
  gameCount: number;
};

export type GuestLibraryGame = {
  id: string;
  folderId: string | null;
  displayName: string;
  white: string;
  black: string;
  result: string;
  moves: string[];
  pgn: string;
  initialFen: string;
};

function inputError(code: string): SqlitePreviewError {
  return new SqlitePreviewError(code, false);
}

const GENERATION = Number(SQLITE_PREVIEW_GENERATION);

async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const Crypto = await import('expo-crypto');
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function moveSans(moves: ImportedGameMove[] | string[]): string[] {
  return moves.map((move) => (typeof move === 'string' ? move : move.san));
}

const LIBRARY_ADOPT_META = 'sqlitepreview.library.adopt.v1';

export async function ensureGuestLibrary(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<void> {
  if (!spaceId) throw new SqlitePreviewError('sqlitepreview_identity_incoherent');
  await db.withTransaction(async (tx) => {
    const unfiled = await tx.getFirst<{ id: string }>(
      'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
      [spaceId, GENERATION, UNFILED_GAME_FOLDER_ID],
    );
    if (!unfiled) {
      const now = Date.now();
      await tx.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, NULL, 'unfiled', 0, ?, ?, 1)`,
        [spaceId, GENERATION, UNFILED_GAME_FOLDER_ID, 'À classer', now, now],
      );
    }
  });
  const adopted = await db.getFirst<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [LIBRARY_ADOPT_META],
  );
  if (adopted?.value === spaceId) return;
  await adoptLegacyGuestGames(db, spaceId);
  const existing = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [LIBRARY_ADOPT_META]);
  if (!existing) {
    await db.run('INSERT INTO meta (key, value) VALUES (?, ?)', [LIBRARY_ADOPT_META, spaceId]);
  } else if (existing.value !== spaceId) {
    await db.run('UPDATE meta SET value = ? WHERE key = ?', [spaceId, LIBRARY_ADOPT_META]);
  }
}

async function adoptLegacyGuestGames(db: OpeningsSqlDatabase, spaceId: string): Promise<void> {
  const rows = await db.getAll<{ id: string; moves_json: string; raw_pgn: string | null }>(
    `SELECT g.id, g.moves_json, s.raw_pgn
     FROM games g
     LEFT JOIN game_sources s
       ON s.workspace_id = g.workspace_id AND s.generation = g.generation AND s.game_id = g.id
     WHERE g.workspace_id = ? AND g.generation = ?`,
    [spaceId, GENERATION],
  );
  for (const row of rows) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.moves_json);
    } catch {
      throw new SqlitePreviewError('sqlitepreview_business_missing');
    }
    if (!Array.isArray(parsed) || parsed.length === 0) continue;
    const legacyMoves = typeof parsed[0] === 'string';
    if (!legacyMoves) {
      const headersRow = await db.getFirst<{ headers_json: string; initial_fen: string; content_fingerprint: string; moves_json: string }>(
        'SELECT headers_json, initial_fen, content_fingerprint, moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
        [spaceId, GENERATION, row.id],
      );
      if (!headersRow) continue;
      const headers = JSON.parse(headersRow.headers_json) as ImportedChessGame['headers'];
      const sans = (JSON.parse(headersRow.moves_json) as Array<ImportedGameMove | string>).map((move) =>
        typeof move === 'string' ? move : move.san,
      );
      const canonical = fingerprintGame(headers, headersRow.initial_fen, sans);
      if (headersRow.content_fingerprint === canonical) continue;
      await db.run(
        `UPDATE games SET content_fingerprint = ?, moves_fingerprint = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [canonical, canonical, spaceId, GENERATION, row.id],
      );
      continue;
    }
    if (!row.raw_pgn) throw new SqlitePreviewError('sqlitepreview_business_missing');
    const imported = importPgnGames(row.raw_pgn, { fileName: 'essai.pgn' });
    const game = imported.imported[0];
    if (!game) throw new SqlitePreviewError('sqlitepreview_business_missing');
    const content = game.fingerprint;
    await db.run(
      `UPDATE games
       SET moves_json = ?, initial_fen = ?, headers_json = ?, content_fingerprint = ?, moves_fingerprint = ?,
           white = ?, black = ?, result = ?, updated_at = ?, revision = revision + 1
       WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [
        JSON.stringify(game.moves),
        game.initialFen,
        JSON.stringify(game.headers),
        content,
        content,
        game.headers.white ?? null,
        game.headers.black ?? null,
        game.headers.result ?? null,
        Date.now(),
        spaceId,
        GENERATION,
        row.id,
      ],
    );
  }
}

export async function listGuestFolders(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<GuestLibraryFolder[]> {
  const rows = await db.getAll<{ id: string; name: string; system_key: string | null; game_count: number }>(
    `SELECT f.id, f.name, f.system_key,
            (SELECT COUNT(*) FROM games g
              WHERE g.workspace_id = f.workspace_id AND g.generation = f.generation AND g.folder_id = f.id) AS game_count
     FROM game_folders f
     WHERE f.workspace_id = ? AND f.generation = ?
     ORDER BY CASE WHEN f.system_key = 'unfiled' THEN 0 ELSE 1 END, f.name COLLATE NOCASE, f.id`,
    [spaceId, GENERATION],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    systemKey: row.system_key,
    gameCount: Number(row.game_count ?? 0),
  }));
}

export async function createGuestFolder(
  db: OpeningsSqlDatabase,
  spaceId: string,
  name: string,
): Promise<GuestLibraryFolder> {
  const trimmed = name.trim();
  if (!trimmed) throw inputError('sqlitepreview_folder_empty');
  const id = newId('folder');
  const now = Date.now();
  await db.run(
    `INSERT INTO game_folders
      (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
     VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?, 1)`,
    [spaceId, GENERATION, id, trimmed, now, now],
  );
  return { id, name: trimmed, systemKey: null, gameCount: 0 };
}

async function readGuestFolder(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string,
): Promise<{ id: string; name: string; system_key: string | null } | null> {
  return db.getFirst<{ id: string; name: string; system_key: string | null }>(
    'SELECT id, name, system_key FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, GENERATION, folderId],
  );
}

export async function renameGuestFolder(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string,
  name: string,
): Promise<GuestLibraryFolder> {
  const trimmed = name.trim();
  if (!trimmed) throw inputError('sqlitepreview_folder_empty');
  const folder = await readGuestFolder(db, spaceId, folderId);
  if (!folder) throw inputError('sqlitepreview_folder_missing');
  if (isUnfiledGameFolder({ id: folder.id, systemKey: folder.system_key === 'unfiled' ? 'unfiled' : undefined })) {
    throw inputError('sqlitepreview_folder_reserved');
  }
  await db.run(
    `UPDATE game_folders SET name = ?, updated_at = ?, revision = revision + 1
     WHERE workspace_id = ? AND generation = ? AND id = ?`,
    [trimmed, Date.now(), spaceId, GENERATION, folderId],
  );
  const folders = await listGuestFolders(db, spaceId);
  const renamed = folders.find((item) => item.id === folderId);
  if (!renamed) throw inputError('sqlitepreview_folder_missing');
  return renamed;
}

/** Removes a user folder and moves its games to À classer. Games stay in the library. */
export async function deleteGuestFolder(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string,
): Promise<void> {
  const folder = await readGuestFolder(db, spaceId, folderId);
  if (!folder) throw inputError('sqlitepreview_folder_missing');
  if (isUnfiledGameFolder({ id: folder.id, systemKey: folder.system_key === 'unfiled' ? 'unfiled' : undefined })) {
    throw inputError('sqlitepreview_folder_reserved');
  }
  const child = await db.getFirst<{ id: string }>(
    'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND parent_id = ?',
    [spaceId, GENERATION, folderId],
  );
  if (child) throw inputError('sqlitepreview_folder_has_children');
  await db.withTransaction(async (tx) => {
    await tx.run(
      `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
       WHERE workspace_id = ? AND generation = ? AND folder_id = ?`,
      [UNFILED_GAME_FOLDER_ID, Date.now(), spaceId, GENERATION, folderId],
    );
    await tx.run(
      'DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
      [spaceId, GENERATION, folderId],
    );
  });
}

type GuestGameRow = {
  id: string;
  folder_id: string | null;
  display_name: string | null;
  white: string | null;
  black: string | null;
  result: string | null;
  moves_json: string;
  initial_fen: string;
  raw_pgn: string | null;
};

function mapGuestGame(row: GuestGameRow): GuestLibraryGame {
  return {
    id: row.id,
    folderId: row.folder_id,
    displayName: row.display_name ?? `${row.white ?? '?'} – ${row.black ?? '?'}`,
    white: row.white ?? '?',
    black: row.black ?? '?',
    result: row.result ?? '*',
    moves: moveSans(JSON.parse(row.moves_json) as ImportedGameMove[] | string[]),
    pgn: row.raw_pgn ?? '',
    initialFen: row.initial_fen,
  };
}

const GAME_SELECT = `SELECT g.id, g.folder_id, g.display_name, g.white, g.black, g.result, g.moves_json, g.initial_fen, s.raw_pgn
     FROM games g
     LEFT JOIN game_sources s
       ON s.workspace_id = g.workspace_id AND s.generation = g.generation AND s.game_id = g.id`;

export async function listGuestGames(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string | null,
): Promise<GuestLibraryGame[]> {
  const rows = await db.getAll<GuestGameRow>(
    `${GAME_SELECT}
     WHERE g.workspace_id = ? AND g.generation = ? AND g.folder_id IS ?
     ORDER BY g.imported_at DESC, g.id`,
    [spaceId, GENERATION, folderId],
  );
  return rows.map(mapGuestGame);
}

export async function getGuestGame(
  db: OpeningsSqlDatabase,
  spaceId: string,
  gameId: string,
): Promise<GuestLibraryGame | null> {
  const row = await db.getFirst<GuestGameRow>(
    `${GAME_SELECT}
     WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
    [spaceId, GENERATION, gameId],
  );
  return row ? mapGuestGame(row) : null;
}

export async function listAllGuestGames(
  db: OpeningsSqlDatabase,
  spaceId: string,
): Promise<GuestLibraryGame[]> {
  const rows = await db.getAll<GuestGameRow>(
    `${GAME_SELECT}
     WHERE g.workspace_id = ? AND g.generation = ?
     ORDER BY g.imported_at DESC, g.id`,
    [spaceId, GENERATION],
  );
  return rows.map(mapGuestGame);
}

export async function importGuestPgn(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string,
  pgn: string,
): Promise<{ imported: number; skippedDuplicates: number; skippedInvalid: number; errors: string[] }> {
  const folder = await db.getFirst<{ id: string }>(
    'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, GENERATION, folderId],
  );
  if (!folder) throw inputError('sqlitepreview_folder_missing');
  const existing = await db.getAll<{ content_fingerprint: string }>(
    'SELECT content_fingerprint FROM games WHERE workspace_id = ? AND generation = ?',
    [spaceId, GENERATION],
  );
  const parsed = importPgnGames(pgn, {
    fileName: 'import.pgn',
    existingFingerprints: new Set(existing.map((row) => row.content_fingerprint)),
  });
  await db.withTransaction(async (tx) => {
    for (const game of parsed.imported) {
      await insertGame(tx, spaceId, folderId, game);
    }
  });
  return {
    imported: parsed.imported.length,
    skippedDuplicates: parsed.skippedDuplicates,
    skippedInvalid: parsed.skippedInvalid,
    errors: parsed.errors,
  };
}

async function insertGame(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string,
  game: ImportedChessGame,
): Promise<void> {
  const now = Date.now();
  const raw = game.source.rawPgn ?? '';
  const rawSha = await sha256Hex(raw);
  await db.run(
    `INSERT INTO games (
      workspace_id, generation, id, folder_id, display_name, moves_fingerprint, content_fingerprint,
      annotation_fingerprint, headers_json, initial_fen, moves_json, has_variations, result, white, black,
      game_date, imported_at, updated_at, revision, source_file_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      spaceId,
      GENERATION,
      game.id,
      folderId,
      game.displayName ?? null,
      game.fingerprint,
      game.fingerprint,
      'none',
      JSON.stringify(game.headers),
      game.initialFen,
      JSON.stringify(game.moves),
      game.hasVariations ? 1 : 0,
      game.headers.result ?? null,
      game.headers.white ?? null,
      game.headers.black ?? null,
      game.headers.date ?? null,
      now,
      now,
      game.source.fileName ?? 'import.pgn',
    ],
  );
  await db.run(
    `INSERT INTO game_sources (workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [spaceId, GENERATION, game.id, raw, rawSha, JSON.stringify({ source: 'sqlitepreview-import' })],
  );
}

export async function moveGuestGame(
  db: OpeningsSqlDatabase,
  spaceId: string,
  gameId: string,
  folderId: string,
): Promise<void> {
  const folder = await db.getFirst<{ id: string }>(
    'SELECT id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, GENERATION, folderId],
  );
  if (!folder) throw inputError('sqlitepreview_folder_missing');
  const game = await db.getFirst<{ id: string }>(
    'SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, GENERATION, gameId],
  );
  if (!game) throw inputError('sqlitepreview_game_missing');
  await db.run(
    `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
     WHERE workspace_id = ? AND generation = ? AND id = ?`,
    [folderId, Date.now(), spaceId, GENERATION, gameId],
  );
}

export async function renameGuestGame(
  db: OpeningsSqlDatabase,
  spaceId: string,
  gameId: string,
  name: string,
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw inputError('sqlitepreview_game_name_empty');
  const game = await db.getFirst<{ id: string }>(
    'SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
    [spaceId, GENERATION, gameId],
  );
  if (!game) throw inputError('sqlitepreview_game_missing');
  await db.run(
    `UPDATE games SET display_name = ?, updated_at = ?, revision = revision + 1
     WHERE workspace_id = ? AND generation = ? AND id = ?`,
    [trimmed, Date.now(), spaceId, GENERATION, gameId],
  );
}

export async function deleteGuestGame(
  db: OpeningsSqlDatabase,
  spaceId: string,
  gameId: string,
): Promise<void> {
  await db.withTransaction(async (tx) => {
    await tx.run(
      'DELETE FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?',
      [spaceId, GENERATION, gameId],
    );
    await tx.run('DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [
      spaceId,
      GENERATION,
      gameId,
    ]);
  });
}
