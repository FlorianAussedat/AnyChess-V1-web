/**
 * Historical GameLibraryStore surface backed by guest SQL tables.
 * Screens keep calling getActiveGameLibraryStore(); rows stay in
 * game_folders / games of sqlitepreview-guest.db.
 */
import { matchesLibraryPick } from '../gameLibrary/display.ts';
import { importPgnGames } from '../gameLibrary/importPgnGames.ts';
import { importSelectedPgnGames } from '../gameLibrary/importSelectedPgnGames.ts';
import { indexPgnGamesLight, type PgnGameIndexEntry } from '../gameLibrary/indexPgnGamesLight.ts';
import type { GameLibraryStore } from '../gameLibrary/GameLibraryStore.ts';
import type {
  GameLibraryFolder,
  GameLibrarySnapshot,
  ImportedChessGame,
  ImportedGameMove,
  ImportPgnResult,
} from '../gameLibrary/types.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../gameLibrary/unfiledFolder.ts';
import type { GameSearchFilter, PageRequest } from '../gameLibrary/sqlite/types.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_GENERATION } from './constants.ts';
import { SqlitePreviewError } from './errors.ts';
import { withGuestDatabase } from './guestAccess.ts';
import { ensureGuestLibrary } from './guestLibrary.ts';

const GENERATION = Number(SQLITE_PREVIEW_GENERATION);

type FolderRow = {
  id: string;
  name: string;
  parent_id: string | null;
  system_key: string | null;
  created_at: number;
  updated_at: number;
};

type GameRow = {
  id: string;
  folder_id: string | null;
  display_name: string | null;
  content_fingerprint: string;
  headers_json: string;
  initial_fen: string;
  moves_json: string;
  has_variations: number;
  imported_at: number;
  updated_at: number;
  source_file_name: string | null;
  raw_pgn: string | null;
};

const GAME_SELECT = `SELECT g.id, g.folder_id, g.display_name, g.content_fingerprint, g.headers_json,
       g.initial_fen, g.moves_json, g.has_variations, g.imported_at, g.updated_at, g.source_file_name, s.raw_pgn
     FROM games g
     LEFT JOIN game_sources s
       ON s.workspace_id = g.workspace_id AND s.generation = g.generation AND s.game_id = g.id`;

function inputError(code: string): SqlitePreviewError {
  return new SqlitePreviewError(code, false);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function mapFolder(row: FolderRow): GameLibraryFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    systemKey: row.system_key === 'unfiled' ? 'unfiled' : undefined,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapMoves(raw: string): ImportedGameMove[] {
  const parsed = JSON.parse(raw) as Array<ImportedGameMove | string>;
  return parsed.map((move, index) =>
    typeof move === 'string'
      ? { ply: index + 1, san: move, fenAfter: '' }
      : move,
  );
}

function mapGame(row: GameRow): ImportedChessGame {
  return {
    id: row.id,
    displayName: row.display_name ?? undefined,
    fingerprint: row.content_fingerprint,
    updatedAt: Number(row.updated_at),
    headers: JSON.parse(row.headers_json) as ImportedChessGame['headers'],
    initialFen: row.initial_fen,
    moves: mapMoves(row.moves_json),
    hasVariations: Number(row.has_variations) === 1,
    folderId: row.folder_id,
    source: {
      fileName: row.source_file_name ?? undefined,
      importedAt: Number(row.imported_at),
      rawPgn: row.raw_pgn ?? undefined,
    },
  };
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  const Crypto = await import('expo-crypto');
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
}

async function withLibrary<T>(work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<T>): Promise<T> {
  return withGuestDatabase(async (db, spaceId) => {
    await ensureGuestLibrary(db, spaceId);
    return work(db, spaceId);
  });
}

async function readFolders(db: OpeningsSqlDatabase, spaceId: string): Promise<GameLibraryFolder[]> {
  const rows = await db.getAll<FolderRow>(
    `SELECT id, name, parent_id, system_key, created_at, updated_at
     FROM game_folders WHERE workspace_id = ? AND generation = ?`,
    [spaceId, GENERATION],
  );
  return rows.map(mapFolder);
}

async function readGames(db: OpeningsSqlDatabase, spaceId: string): Promise<ImportedChessGame[]> {
  const rows = await db.getAll<GameRow>(
    `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? ORDER BY g.imported_at DESC, g.id`,
    [spaceId, GENERATION],
  );
  return rows.map(mapGame);
}

async function snapshotOf(db: OpeningsSqlDatabase, spaceId: string): Promise<GameLibrarySnapshot> {
  return { version: 2, folders: await readFolders(db, spaceId), games: await readGames(db, spaceId) };
}

function sortFolders(folders: GameLibraryFolder[], parentId: string | null): GameLibraryFolder[] {
  return folders
    .filter((folder) => (folder.parentId ?? null) === parentId)
    .sort((a, b) => {
      if (isUnfiledGameFolder(a) && !isUnfiledGameFolder(b)) return -1;
      if (!isUnfiledGameFolder(a) && isUnfiledGameFolder(b)) return 1;
      return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
    });
}

function sortGames(games: ImportedChessGame[], folderId?: string | null): ImportedChessGame[] {
  const rows =
    folderId === undefined ? games : games.filter((game) => (game.folderId ?? null) === folderId);
  return [...rows].sort((a, b) => (b.source.importedAt ?? 0) - (a.source.importedAt ?? 0));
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
      game.source.importedAt ?? now,
      now,
      game.source.fileName ?? 'import.pgn',
    ],
  );
  await db.run(
    `INSERT INTO game_sources (workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [spaceId, GENERATION, game.id, raw, rawSha, JSON.stringify({ source: 'sqlitepreview-library' })],
  );
}

class GuestGameLibraryStore {
  private viewEpoch = 0;

  capturePresentation() {
    const epoch = this.viewEpoch;
    return async (commit: () => void) => {
      if (epoch !== this.viewEpoch) throw Error('stale_library');
      commit();
    };
  }

  getLastLoadError() {
    return null;
  }

  isUnreadable() {
    return false;
  }

  discardCachedSnapshot() {}

  get supportsDocumentEdits() {
    return true;
  }

  get isPublishedSqlite() {
    return false;
  }

  async libraryCounts() {
    const snap = await this.getSnapshot();
    return { games: snap.games.length, folders: snap.folders.length, deleted: 0 };
  }

  async getSnapshot(): Promise<GameLibrarySnapshot> {
    return withLibrary((db, spaceId) => snapshotOf(db, spaceId));
  }

  async ensureUnfiledFolder(): Promise<GameLibraryFolder> {
    const folder = await this.getFolder(UNFILED_GAME_FOLDER_ID);
    if (!folder) throw inputError('sqlitepreview_folder_missing');
    return folder;
  }

  async getUnfiledFolderId(): Promise<string> {
    await this.ensureUnfiledFolder();
    return UNFILED_GAME_FOLDER_ID;
  }

  async listGames(folderId?: string | null): Promise<ImportedChessGame[]> {
    return sortGames((await this.getSnapshot()).games, folderId);
  }

  async listFolders(parentId: string | null = null): Promise<GameLibraryFolder[]> {
    return sortFolders((await this.getSnapshot()).folders, parentId);
  }

  async browse(folderId: string | null | undefined, cursor: string | null, query = '') {
    const snap = await this.getSnapshot();
    const offset = Number(cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('page_cursor_invalid');
    const rows = sortGames(snap.games, folderId);
    const matches = query ? rows.filter((game) => matchesLibraryPick(game, query)) : rows;
    return {
      folders: folderId === undefined || cursor ? [] : sortFolders(snap.folders, folderId),
      allFolders: snap.folders,
      games: matches.slice(offset, offset + 25),
      nextCursor: matches.length > offset + 25 ? String(offset + 25) : null,
    };
  }

  async readFolderView(folderId: string | null) {
    const snap = await this.getSnapshot();
    return {
      folders: sortFolders(snap.folders, folderId),
      games: sortGames(snap.games, folderId),
      allFolders: snap.folders,
    };
  }

  async searchPage(filter: GameSearchFilter, page: PageRequest) {
    const snap = await this.getSnapshot();
    const rows = sortGames(snap.games, filter.folderId).filter((game) =>
      filter.query ? matchesLibraryPick(game, filter.query) : true,
    );
    const offset = page.cursor ? Number(page.cursor.split(':')[0] ?? 0) : 0;
    const items = rows.slice(offset, offset + page.limit).map((game) => ({
      id: game.id,
      displayName: game.displayName,
      folderId: game.folderId ?? null,
      fingerprint: game.fingerprint,
      movesFingerprint: game.fingerprint,
      annotationFingerprint: 'none',
      headers: game.headers,
      initialFen: game.initialFen,
      hasVariations: game.hasVariations,
      importedAt: game.source.importedAt,
      updatedAt: game.updatedAt,
      revision: 1,
    }));
    const next = offset + page.limit;
    return {
      items,
      nextCursor: next < rows.length ? `${next}:${items.at(-1)?.id ?? ''}` : null,
      total: rows.length,
    };
  }

  async getGame(id: string): Promise<ImportedChessGame | null> {
    return withLibrary(async (db, spaceId) => {
      const row = await db.getFirst<GameRow>(
        `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
        [spaceId, GENERATION, id],
      );
      return row ? mapGame(row) : null;
    });
  }

  async getFolder(id: string): Promise<GameLibraryFolder | null> {
    return withLibrary(async (db, spaceId) => {
      const row = await db.getFirst<FolderRow>(
        `SELECT id, name, parent_id, system_key, created_at, updated_at
         FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [spaceId, GENERATION, id],
      );
      return row ? mapFolder(row) : null;
    });
  }

  async createFolder(name: string, parentId: string | null = null): Promise<GameLibraryFolder> {
    const trimmed = name.trim();
    if (!trimmed) throw inputError('sqlitepreview_folder_empty');
    if (parentId && !(await this.getFolder(parentId))) throw inputError('sqlitepreview_folder_missing');
    const id = newId('folder');
    const now = Date.now();
    await withLibrary(async (db, spaceId) => {
      await db.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, 1)`,
        [spaceId, GENERATION, id, trimmed, parentId, now, now],
      );
    });
    const folder = await this.getFolder(id);
    if (!folder) throw inputError('sqlitepreview_folder_missing');
    return folder;
  }

  async renameFolder(id: string, name: string): Promise<GameLibraryFolder | null> {
    const trimmed = name.trim();
    if (!trimmed) throw inputError('sqlitepreview_folder_empty');
    const folder = await this.getFolder(id);
    if (!folder) return null;
    if (isUnfiledGameFolder(folder)) throw inputError('sqlitepreview_folder_reserved');
    await withLibrary(async (db, spaceId) => {
      await db.run(
        `UPDATE game_folders SET name = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [trimmed, Date.now(), spaceId, GENERATION, id],
      );
    });
    return this.getFolder(id);
  }

  async deleteFolder(folderId: string): Promise<void> {
    const folder = await this.getFolder(folderId);
    if (!folder) throw inputError('sqlitepreview_folder_missing');
    if (isUnfiledGameFolder(folder)) throw inputError('sqlitepreview_folder_reserved');
    await withLibrary(async (db, spaceId) => {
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
        await tx.run('DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?', [
          spaceId,
          GENERATION,
          folderId,
        ]);
      });
    });
  }

  async moveGame(gameId: string, folderId: string | null): Promise<ImportedChessGame | null> {
    const destination = folderId ?? UNFILED_GAME_FOLDER_ID;
    if (!(await this.getFolder(destination))) throw inputError('sqlitepreview_folder_missing');
    if (!(await this.getGame(gameId))) throw inputError('sqlitepreview_game_missing');
    await withLibrary(async (db, spaceId) => {
      await db.run(
        `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [destination, Date.now(), spaceId, GENERATION, gameId],
      );
    });
    return this.getGame(gameId);
  }

  async renameGame(gameId: string, name: string): Promise<ImportedChessGame | null> {
    const trimmed = name.trim();
    if (!trimmed) throw inputError('sqlitepreview_game_name_empty');
    if (!(await this.getGame(gameId))) return null;
    await withLibrary(async (db, spaceId) => {
      await db.run(
        `UPDATE games SET display_name = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [trimmed, Date.now(), spaceId, GENERATION, gameId],
      );
    });
    return this.getGame(gameId);
  }

  async addGames(games: ImportedChessGame[]): Promise<GameLibrarySnapshot> {
    const unfiled = await this.getUnfiledFolderId();
    await withLibrary(async (db, spaceId) => {
      const existing = new Set(
        (await db.getAll<{ content_fingerprint: string }>(
          'SELECT content_fingerprint FROM games WHERE workspace_id = ? AND generation = ?',
          [spaceId, GENERATION],
        )).map((row) => row.content_fingerprint),
      );
      await db.withTransaction(async (tx) => {
        for (const game of games) {
          if (existing.has(game.fingerprint)) continue;
          await insertGame(tx, spaceId, game.folderId ?? unfiled, game);
          existing.add(game.fingerprint);
        }
      });
    });
    this.viewEpoch += 1;
    return this.getSnapshot();
  }

  async importPgnText(
    pgnText: string,
    fileName?: string,
    options?: {
      displayNames?: Record<number, string>;
      folderId?: string | null;
      useFileNameAsDisplayName?: boolean;
      gameIndices?: number[];
      indexEntries?: PgnGameIndexEntry[];
    },
  ): Promise<ImportPgnResult & { snapshot: GameLibrarySnapshot; parsedCount?: number }> {
    const snap = await this.getSnapshot();
    const existing = new Set(snap.games.map((game) => game.fingerprint));
    const result =
      options?.gameIndices && options.gameIndices.length > 0
        ? importSelectedPgnGames(
            pgnText,
            options.indexEntries ?? indexPgnGamesLight(pgnText).entries,
            options.gameIndices,
            {
              fileName,
              existingFingerprints: existing,
              importedAt: Date.now(),
              displayNamesByIndex: options.displayNames,
            },
          )
        : importPgnGames(pgnText, {
            fileName,
            existingFingerprints: existing,
            importedAt: Date.now(),
          });
    const folderId = options?.folderId ?? UNFILED_GAME_FOLDER_ID;
    const imported = result.imported.map((game, index) => ({
      ...game,
      displayName: options?.displayNames?.[index]?.trim() || game.displayName,
      folderId,
    }));
    const snapshot = imported.length ? await this.addGames(imported) : snap;
    return { ...result, imported, snapshot };
  }

  async deleteGame(id: string): Promise<GameLibrarySnapshot> {
    await withLibrary(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        await tx.run('DELETE FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?', [
          spaceId,
          GENERATION,
          id,
        ]);
        await tx.run('DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [
          spaceId,
          GENERATION,
          id,
        ]);
      });
    });
    this.viewEpoch += 1;
    return this.getSnapshot();
  }

  async markAnalyzed(id: string): Promise<ImportedChessGame | null> {
    return this.getGame(id);
  }
}

export function createGuestGameLibraryStore(): GameLibraryStore {
  return new GuestGameLibraryStore() as unknown as GameLibraryStore;
}
