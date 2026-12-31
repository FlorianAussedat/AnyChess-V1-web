/**
 * Historical GameLibraryStore surface backed by guest SQL tables.
 * Screens keep calling getActiveGameLibraryStore(); rows stay in
 * game_folders / games of sqlitepreview-guest.db.
 */
import { matchesLibraryPick } from '../gameLibrary/display.ts';
import { displayNameFromFilename } from '../gameLibrary/displayNameFromFilename.ts';
import { collectDescendantFolderIds } from '../gameLibrary/folders.ts';
import { fingerprintGame, importPgnGames } from '../gameLibrary/importPgnGames.ts';
import { subscribeLibraryChanges } from '../gameLibrary/libraryChanges.ts';
import { normalizeMoveComment } from '../gameLibrary/mainLineComments.ts';
import { extractClkFromComment } from '../gameLibrary/clk.ts';
import { gameContentStamp, type GameContentUpdate } from '../gameLibrary/gameContent.ts';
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
import { SQLITE_PREVIEW_GENERATION, SQLITE_PREVIEW_META } from './constants.ts';
import { SqlitePreviewError } from './errors.ts';
import { withGuestDatabase } from './guestAccess.ts';
import { ensureGuestLibrary } from './guestLibrary.ts';
import { assertOwnerSessionActive, requireActiveOwnerSession, type OwnerSessionContext } from './ownerSessionContext.ts';
import { captureFolderBase } from './sync/conflictState.ts';
import { annotationFingerprint, moveCommentKind, projectMoveComments } from './sync/annotations.ts';
import { coherentSource, commentsOf, gameEntityPayload, projectComments, readGameRow, sharedPrefix, storedMoves, writeComment, writeSource } from './sync/libraryEntities.ts';
import {
  librarySyncScope,
  recordAnnotationSync,
  recordFolderSync,
  recordGameSync,
  type LibrarySyncScope,
} from './sync/recordLibrary.ts';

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

async function withLibrary<T>(
  session: OwnerSessionContext,
  work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<T>,
): Promise<T> {
  assertOwnerSessionActive(session);
  return withGuestDatabase(async (db, spaceId) => {
    await ensureGuestLibrary(db, spaceId);
    return work(db, spaceId);
  }, session);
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

async function readDeletedIds(db: OpeningsSqlDatabase, spaceId: string): Promise<string[]> {
  const rows = await db.getAll<{ id: string }>(
    `SELECT id FROM game_deleted_entities WHERE workspace_id = ? AND generation = ? ORDER BY id`,
    [spaceId, GENERATION],
  );
  return rows.map((row) => row.id);
}

async function snapshotOf(db: OpeningsSqlDatabase, spaceId: string): Promise<GameLibrarySnapshot> {
  return {
    version: 2,
    folders: await readFolders(db, spaceId),
    games: await readGames(db, spaceId),
    syncDeletedIds: await readDeletedIds(db, spaceId),
  };
}

let libraryFault: ((stage: string) => void) | null = null;

export function setGuestLibraryFaultForTests(next: ((stage: string) => void) | null): void {
  libraryFault = next;
}

async function readGamePage(
  db: OpeningsSqlDatabase,
  spaceId: string,
  folderId: string | null | undefined,
  query: string,
  offset: number,
  limit: number,
): Promise<{ page: ImportedChessGame[]; nextCursor: string | null; total: number }> {
  const params: Array<string | number | null> = [spaceId, GENERATION];
  let where = 'g.workspace_id = ? AND g.generation = ?';
  if (folderId !== undefined) {
    where += ' AND g.folder_id IS ?';
    params.push(folderId);
  }
  if (!query) {
    const counted = await db.getFirst<{ n: number }>(
      `SELECT COUNT(*) AS n FROM games g WHERE ${where}`,
      params,
    );
    const total = Number(counted?.n ?? 0);
    const pageIds = (
      await db.getAll<{ id: string }>(
        `SELECT g.id FROM games g WHERE ${where} ORDER BY g.imported_at DESC, g.id LIMIT ? OFFSET ?`,
        [...params, limit, offset],
      )
    ).map((row) => row.id);
    const page: ImportedChessGame[] = [];
    for (const id of pageIds) {
      const row = await db.getFirst<GameRow>(
        `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
        [spaceId, GENERATION, id],
      );
      if (row) page.push(mapGame(row));
    }
    return {
      page,
      nextCursor: total > offset + limit ? String(offset + limit) : null,
      total,
    };
  }
  const light = await db.getAll<{
    id: string;
    display_name: string | null;
    headers_json: string;
  }>(
    `SELECT g.id, g.display_name, g.headers_json FROM games g
     WHERE ${where} ORDER BY g.imported_at DESC, g.id`,
    params,
  );
  const matches = light.filter((row) =>
    query
      ? matchesLibraryPick(
          {
            displayName: row.display_name ?? undefined,
            headers: JSON.parse(row.headers_json) as ImportedChessGame['headers'],
          },
          query,
        )
      : true,
  );
  const pageIds = matches.slice(offset, offset + limit).map((row) => row.id);
  const page: ImportedChessGame[] = [];
  for (const id of pageIds) {
    const row = await db.getFirst<GameRow>(
      `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
      [spaceId, GENERATION, id],
    );
    if (row) page.push(mapGame(row));
  }
  return {
    page,
    nextCursor: matches.length > offset + limit ? String(offset + limit) : null,
    total: matches.length,
  };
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
  scope: LibrarySyncScope | null,
): Promise<void> {
  const now = Date.now();
  const raw = game.source.rawPgn ?? '';
  const rawSha = await sha256Hex(raw);
  const comments = game.moves
    .filter((move) => (move.comment ?? '').trim())
    .map((move) => ({ ply: move.ply, comment: move.comment!.trim() }));
  const annotationFp = await annotationFingerprint(comments);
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
      annotationFp,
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
  const projected = await projectMoveComments(db, spaceId, GENERATION, game.id, game.moves, now);
  await recordGameSync(db, scope, game.id, 'create');
  if (!scope) return;
  const exact = commentsOf(storedMoves(JSON.stringify(game.moves)));
  const revisions = new Map(projected.map((c) => [c.ply, c.revision]));
  for (const ply of exact.keys()) {
    await recordAnnotationSync(db, scope, game.id, ply, revisions.get(ply) ?? 1, 'create');
  }
}

type LibraryAccess = <T>(work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<T>) => Promise<T>;

class GuestGameLibraryStore {
  private viewEpoch = 0;
  private readonly session: OwnerSessionContext;
  private readonly access: LibraryAccess;

  constructor(session: OwnerSessionContext, access?: LibraryAccess) {
    this.session = session;
    this.access = access ?? ((work) => withLibrary(session, work));
  }

  /** Calls back when changes from elsewhere were committed for this owner. */
  subscribeChanges(listener: () => void): () => void {
    return subscribeLibraryChanges((owner) => {
      if (owner !== this.session.owner || this.session.lifecycle !== 'active') return;
      listener();
    });
  }

  private syncScope(db: OpeningsSqlDatabase, spaceId: string) {
    return librarySyncScope(db, this.session.owner, spaceId, GENERATION);
  }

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

  discardCachedSnapshot() {
    this.viewEpoch += 1;
  }

  get supportsDocumentEdits() {
    return true;
  }

  get isPublishedSqlite() {
    return false;
  }

  async libraryCounts() {
    const snap = await this.getSnapshot();
    return { games: snap.games.length, folders: snap.folders.length, deleted: snap.syncDeletedIds?.length ?? 0 };
  }

  async getSnapshot(): Promise<GameLibrarySnapshot> {
    return this.access((db, spaceId) => snapshotOf(db, spaceId));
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
    const offset = Number(cursor ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('page_cursor_invalid');
    return this.access(async (db, spaceId) => {
      const folders = await readFolders(db, spaceId);
      const games = await readGamePage(db, spaceId, folderId, query, offset, 25);
      return {
        folders: folderId === undefined || cursor ? [] : sortFolders(folders, folderId),
        allFolders: folders,
        games: games.page,
        nextCursor: games.nextCursor,
      };
    });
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
    const offset = page.cursor ? Number(page.cursor.split(':')[0] ?? 0) : 0;
    const loaded = await this.access((db, spaceId) =>
      readGamePage(db, spaceId, filter.folderId, filter.query ?? '', offset, page.limit),
    );
    const rows = loaded.page;
    const items = rows.map((game) => ({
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
    return {
      items,
      nextCursor: loaded.nextCursor ? `${offset + page.limit}:${items.at(-1)?.id ?? ''}` : null,
      total: loaded.total,
    };
  }

  async getGame(id: string): Promise<ImportedChessGame | null> {
    return this.access(async (db, spaceId) => {
      const row = await db.getFirst<GameRow>(
        `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
        [spaceId, GENERATION, id],
      );
      return row ? mapGame(row) : null;
    });
  }

  async getFolder(id: string): Promise<GameLibraryFolder | null> {
    return this.access(async (db, spaceId) => {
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
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        await tx.run(
          `INSERT INTO game_folders
            (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, 1)`,
          [spaceId, GENERATION, id, trimmed, parentId, now, now],
        );
        await recordFolderSync(tx, await this.syncScope(tx, spaceId), id, 'create');
      });
    });
    const folder = await this.getFolder(id);
    if (!folder) throw inputError('sqlitepreview_folder_missing');
    return folder;
  }

  async moveFolder(id: string, parentId: string | null): Promise<GameLibraryFolder | null> {
    const folder = await this.getFolder(id);
    if (!folder || isUnfiledGameFolder(folder)) return null;
    if (parentId === id) throw inputError('sqlitepreview_folder_cycle');
    if (parentId && !(await this.getFolder(parentId))) throw inputError('sqlitepreview_folder_missing');
    if (parentId) {
      const descendants = collectDescendantFolderIds((await this.getSnapshot()).folders, id);
      if (descendants.includes(parentId)) throw inputError('sqlitepreview_folder_cycle');
    }
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        const scope = await this.syncScope(tx, spaceId);
        if (scope) await captureFolderBase(tx, spaceId, scope.ownerId, id);
        await tx.run(
          `UPDATE game_folders SET parent_id = ?, updated_at = ?, revision = revision + 1
           WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [parentId, Date.now(), spaceId, GENERATION, id],
        );
        await recordFolderSync(tx, scope, id, 'move');
      });
    });
    return this.getFolder(id);
  }

  async renameFolder(id: string, name: string): Promise<GameLibraryFolder | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const folder = await this.getFolder(id);
    if (!folder || isUnfiledGameFolder(folder)) return null;
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        const scope = await this.syncScope(tx, spaceId);
        if (scope) await captureFolderBase(tx, spaceId, scope.ownerId, id);
        await tx.run(
          `UPDATE game_folders SET name = ?, updated_at = ?, revision = revision + 1
           WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [trimmed, Date.now(), spaceId, GENERATION, id],
        );
        await recordFolderSync(tx, scope, id, 'rename');
      });
    });
    return this.getFolder(id);
  }

  async deleteFolder(
    folderId: string,
    options?: { deleteContents?: boolean },
  ): Promise<GameLibrarySnapshot> {
    const folder = await this.getFolder(folderId);
    if (folder && isUnfiledGameFolder(folder)) throw inputError('sqlitepreview_folder_reserved');
    const deleteContents = options?.deleteContents !== false;
    await this.access(async (db, spaceId) => {
      const folders = await readFolders(db, spaceId);
      const ids = collectDescendantFolderIds(folders, folderId);
      await db.withTransaction(async (tx) => {
        const now = Date.now();
        const scope = await this.syncScope(tx, spaceId);
        for (const id of ids) {
          const games = await tx.getAll<{ id: string }>(
            'SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND folder_id = ?',
            [spaceId, GENERATION, id],
          );
          if (deleteContents) {
            for (const game of games) {
              libraryFault?.('delete-folder-game');
              await recordGameSync(tx, scope, game.id, 'delete');
              await tx.run(
                'DELETE FROM game_sources WHERE workspace_id = ? AND generation = ? AND game_id = ?',
                [spaceId, GENERATION, game.id],
              );
              await tx.run(
                'DELETE FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?',
                [spaceId, GENERATION, game.id],
              );
              await tx.run('DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [
                spaceId,
                GENERATION,
                game.id,
              ]);
              await tx.run(
                `INSERT OR REPLACE INTO game_deleted_entities
                  (workspace_id, generation, id, entity_kind, deleted_at) VALUES (?, ?, ?, 'game', ?)`,
                [spaceId, GENERATION, game.id, now],
              );
            }
          } else {
            await tx.run(
              `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
               WHERE workspace_id = ? AND generation = ? AND folder_id = ?`,
              [UNFILED_GAME_FOLDER_ID, now, spaceId, GENERATION, id],
            );
            for (const game of games) await recordGameSync(tx, scope, game.id, 'move');
          }
        }
        for (const id of [...ids].reverse()) {
          await recordFolderSync(tx, scope, id, 'delete');
          await tx.run('DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?', [
            spaceId,
            GENERATION,
            id,
          ]);
          await tx.run(
            `INSERT OR REPLACE INTO game_deleted_entities
              (workspace_id, generation, id, entity_kind, deleted_at) VALUES (?, ?, ?, 'folder', ?)`,
            [spaceId, GENERATION, id, now],
          );
        }
      });
    });
    this.viewEpoch += 1;
    return this.getSnapshot();
  }

  async moveGame(gameId: string, folderId: string | null): Promise<ImportedChessGame | null> {
    const destination = folderId ?? UNFILED_GAME_FOLDER_ID;
    if (!(await this.getFolder(destination))) throw inputError('sqlitepreview_folder_missing');
    if (!(await this.getGame(gameId))) throw inputError('sqlitepreview_game_missing');
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        await tx.run(
          `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
           WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [destination, Date.now(), spaceId, GENERATION, gameId],
        );
        await recordGameSync(tx, await this.syncScope(tx, spaceId), gameId, 'move');
      });
    });
    return this.getGame(gameId);
  }

  async renameGame(gameId: string, name: string): Promise<ImportedChessGame | null> {
    const trimmed = name.trim();
    if (!trimmed) throw inputError('sqlitepreview_game_name_empty');
    if (!(await this.getGame(gameId))) return null;
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        await tx.run(
          `UPDATE games SET display_name = ?, updated_at = ?, revision = revision + 1
           WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [trimmed, Date.now(), spaceId, GENERATION, gameId],
        );
        await recordGameSync(tx, await this.syncScope(tx, spaceId), gameId, 'rename');
      });
    });
    return this.getGame(gameId);
  }

  async addGames(games: ImportedChessGame[]): Promise<GameLibrarySnapshot> {
    await this.insertFreshGames(games);
    return this.getSnapshot();
  }

  private async insertFreshGames(games: ImportedChessGame[]): Promise<ImportedChessGame[]> {
    const unfiled = await this.getUnfiledFolderId();
    const inserted: ImportedChessGame[] = [];
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        const scope = await this.syncScope(tx, spaceId);
        const existing = new Set(
          (await tx.getAll<{ content_fingerprint: string }>(
            'SELECT content_fingerprint FROM games WHERE workspace_id = ? AND generation = ?',
            [spaceId, GENERATION],
          )).map((row) => row.content_fingerprint),
        );
        for (const game of games) {
          if (existing.has(game.fingerprint)) continue;
          const stored = {
            ...game,
            folderId: game.folderId ?? unfiled,
            displayName:
              game.displayName?.trim() || displayNameFromFilename(game.source.fileName) || undefined,
          };
          await insertGame(tx, spaceId, stored.folderId ?? unfiled, stored, scope);
          existing.add(stored.fingerprint);
          inserted.push(stored);
        }
      });
    });
    this.viewEpoch += 1;
    return inserted;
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
    const useFile =
      options?.useFileNameAsDisplayName !== false ? displayNameFromFilename(fileName) : '';
    const prepared = result.imported.map((game, index) => ({
      ...game,
      displayName:
        options?.displayNames?.[index]?.trim() || game.displayName?.trim() || useFile || undefined,
      folderId,
    }));
    const imported = prepared.length ? await this.insertFreshGames(prepared) : [];
    const skipped = result.skippedDuplicates + (prepared.length - imported.length);
    const snapshot = imported.length ? await this.getSnapshot() : snap;
    return { ...result, imported, skippedDuplicates: skipped, snapshot };
  }

  async deleteGame(id: string): Promise<GameLibrarySnapshot> {
    await this.access(async (db, spaceId) => {
      await db.withTransaction(async (tx) => {
        await recordGameSync(tx, await this.syncScope(tx, spaceId), id, 'delete');
        await tx.run('DELETE FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?', [
          spaceId,
          GENERATION,
          id,
        ]);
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
        await tx.run(
          `INSERT OR REPLACE INTO game_deleted_entities
            (workspace_id, generation, id, entity_kind, deleted_at) VALUES (?, ?, ?, 'game', ?)`,
          [spaceId, GENERATION, id, Date.now()],
        );
      });
    });
    this.viewEpoch += 1;
    return this.getSnapshot();
  }

  async updateGameMoveComment(gameId: string, ply: number, comment: string): Promise<ImportedChessGame | null> {
    const next = normalizeMoveComment(comment);
    const found = await this.access(async (db, spaceId) =>
      db.withTransaction(async (tx) => {
        const game = await tx.getFirst<{ moves_json: string; revision: number }>(
          'SELECT moves_json, revision FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
          [spaceId, GENERATION, gameId],
        );
        if (!game) return false;
        const current = mapMoves(game.moves_json);
        const target = current.find((move) => move.ply === ply);
        if (!target) throw inputError('sqlitepreview_move_missing');
        const previous = target.comment?.trim() ?? '';
        if (previous === next) return true;
        const before = await tx.getFirst<{ revision: number }>(
          'SELECT revision FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ? AND kind = ?',
          [spaceId, GENERATION, gameId, moveCommentKind(ply)],
        );
        const scope = await this.syncScope(tx, spaceId);
        const gameBefore = scope ? await gameEntityPayload(tx, spaceId, (await readGameRow(tx, spaceId, gameId))!).catch(() => null) : null;
        const projected = await writeComment(tx, spaceId, gameId, ply, next || null);
        if (scope && gameBefore !== (await gameEntityPayload(tx, spaceId, (await readGameRow(tx, spaceId, gameId))!).catch(() => null))) {
          await recordGameSync(tx, scope, gameId, 'update');
        }
        const row = projected.find((item) => item.ply === ply);
        await recordAnnotationSync(
          tx,
          scope,
          gameId,
          ply,
          row ? row.revision : Number(before?.revision ?? game.revision) + 1,
          !next ? 'delete' : previous ? 'update' : 'create',
        );
        return true;
      }),
    );
    return found ? this.getGame(gameId) : null;
  }

  /**
   * Stores reader edits of an existing game in one transaction: moves, PGN
   * source, comment projections and the matching outbox operations.
   */
  async updateGameContent(gameId: string, update: GameContentUpdate): Promise<ImportedChessGame | null> {
    const found = await this.access(async (db, spaceId) =>
      db.withTransaction(async (tx) => {
        const row = await readGameRow(tx, spaceId, gameId);
        if (!row) return false;
        if (update.expectedStamp !== undefined) {
          const view = await tx.getFirst<GameRow>(
            `${GAME_SELECT} WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
            [spaceId, GENERATION, gameId],
          );
          if (!view || gameContentStamp(mapGame(view)) !== update.expectedStamp) throw inputError('sqlitepreview_game_changed');
        }
        const previousMoves = storedMoves(row.moves_json);
        const before = commentsOf(previousMoves);
        const revisions = new Map(
          (await tx.getAll<{ kind: string; revision: number }>(
            'SELECT kind, revision FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?',
            [spaceId, GENERATION, gameId],
          )).map((a) => [a.kind, Number(a.revision)]),
        );
        const incoming = storedMoves(JSON.stringify(update.moves));
        const wanted = commentsOf(incoming);
        const moves = update.structureChanged
          ? incoming
          : previousMoves.map((move, index) => {
              if (typeof move === 'string' || move.ply !== index + 1) return move;
              const next = { ...move };
              const comment = wanted.get(index + 1);
              if (comment === before.get(index + 1)) return next;
              delete next.comment;
              if (typeof next.clock === 'string') delete next.clock;
              if (comment !== undefined) {
                next.comment = comment;
                const clock = extractClkFromComment(comment);
                if (clock) next.clock = clock;
              }
              return next;
            });
        const after = commentsOf(moves);
        const shared = update.structureChanged ? sharedPrefix(row.initial_fen, previousMoves, update.initialFen, moves) : moves.length;
        const changed = [...new Set([...before.keys(), ...after.keys()])]
          .filter((ply) => before.get(ply) !== after.get(ply) || ply > shared)
          .sort((a, b) => a - b);
        if (!update.structureChanged && !changed.length) return true;
        const scope = await this.syncScope(tx, spaceId);
        const gameBefore = scope && !update.structureChanged ? await gameEntityPayload(tx, spaceId, row).catch(() => null) : null;
        const now = Date.now();
        const { projected, fingerprint } = await projectComments(tx, spaceId, gameId, moves, now);
        if (update.structureChanged) {
          const content = fingerprintGame(update.headers, update.initialFen, update.moves.map((m) => m.san));
          await tx.run(
            `UPDATE games SET headers_json = ?, initial_fen = ?, moves_json = ?, has_variations = ?, content_fingerprint = ?,
               moves_fingerprint = ?, annotation_fingerprint = ?, result = ?, white = ?, black = ?, game_date = ?,
               updated_at = ?, revision = revision + 1
             WHERE workspace_id = ? AND generation = ? AND id = ?`,
            [JSON.stringify(update.headers), update.initialFen, JSON.stringify(moves), update.hasVariations ? 1 : 0, content,
              content, fingerprint, update.headers.result ?? null, update.headers.white ?? null, update.headers.black ?? null,
              update.headers.date ?? null, now, spaceId, GENERATION, gameId],
          );
          await writeSource(tx, spaceId, gameId, coherentSource(update.rawPgn, moves), row.provenance_json ?? JSON.stringify({ source: 'sqlitepreview-library' }));
        } else {
          await tx.run(
            `UPDATE games SET moves_json = ?, annotation_fingerprint = ?, updated_at = ?, revision = revision + 1
             WHERE workspace_id = ? AND generation = ? AND id = ?`,
            [JSON.stringify(moves), fingerprint, now, spaceId, GENERATION, gameId],
          );
          if (Number(row.has_source)) {
            const raw = row.raw_pgn ?? '';
            const next = coherentSource(raw, moves);
            if (next !== raw) await writeSource(tx, spaceId, gameId, next, row.provenance_json);
          }
        }
        if (update.structureChanged) await recordGameSync(tx, scope, gameId, 'update');
        else if (scope && gameBefore !== (await gameEntityPayload(tx, spaceId, (await readGameRow(tx, spaceId, gameId))!).catch(() => null))) {
          await recordGameSync(tx, scope, gameId, 'update');
        }
        for (const ply of changed) {
          const comment = after.get(ply);
          const live = projected.find((item) => item.ply === ply);
          const revision = live ? live.revision : (revisions.get(moveCommentKind(ply)) ?? Number(row.revision)) + 1;
          await recordAnnotationSync(tx, scope, gameId, ply, revision, !comment ? 'delete' : before.has(ply) ? 'update' : 'create');
        }
        return true;
      }),
    );
    if (found) this.viewEpoch += 1;
    return found ? this.getGame(gameId) : null;
  }

  async markAnalyzed(
    id: string,
    _meta: { profileId: string; analyzedAt?: number },
  ): Promise<ImportedChessGame | null> {
    return this.getGame(id);
  }
}

export function createGuestGameLibraryStore(
  session: OwnerSessionContext = requireActiveOwnerSession(),
): GameLibraryStore {
  assertOwnerSessionActive(session);
  return new GuestGameLibraryStore(session) as unknown as GameLibraryStore;
}

export type GuestLibraryStore = GameLibraryStore & Pick<GuestGameLibraryStore, 'updateGameMoveComment' | 'updateGameContent' | 'subscribeChanges' | 'moveFolder'>;

/**
 * Test harness only: the product store bound to one explicit database, so that
 * two independent libraries can run in the same process.
 */
export function createDetachedGuestGameLibraryStoreForTests(db: OpeningsSqlDatabase, owner: string, spaceId: string): GuestLibraryStore {
  const session: OwnerSessionContext = { id: -1, owner, spaceId, generation: SQLITE_PREVIEW_GENERATION, epoch: 0, lifecycle: 'active', connection: db };
  let chain: Promise<unknown> = Promise.resolve();
  const access: LibraryAccess = (work) => {
    const run = chain.then(async () => {
      const stored = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]);
      const space = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.spaceId]);
      if (stored?.value !== owner || space?.value !== spaceId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
      await ensureGuestLibrary(db, spaceId);
      return work(db, spaceId);
    });
    // The chain must not keep the last result alive.
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  return new GuestGameLibraryStore(session, access) as unknown as GuestLibraryStore;
}
