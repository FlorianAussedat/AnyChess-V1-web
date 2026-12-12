import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { newLibraryFolderId } from '../folders.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import type { GameLibraryFolder, ImportedChessGame } from '../types.ts';
import type { GameLibraryRepository } from './GameLibraryRepository.ts';
import {
  annotationFingerprint,
  classifyDuplicate,
  fingerprintsForGame,
  mayOverwriteWithMovesOnlyMatch,
  sha256Hex,
} from './fingerprints.ts';
import { readActiveLibraryBackend } from './ensureGameLibrarySchema.ts';
import type {
  BatchImportResult,
  DuplicateHit,
  GameLibraryCounts,
  GameLibraryProjectionV2,
  GameLibraryScope,
  GameListItem,
  GamePlatform,
  GameSearchFilter,
  LibraryBackend,
  MigrationOperation,
  PageRequest,
  PageResult,
  StoredGameAnnotation,
  StoredGameRecord,
} from './types.ts';

type GameRow = {
  id: string;
  folder_id: string | null;
  display_name: string | null;
  moves_fingerprint: string;
  content_fingerprint: string;
  annotation_fingerprint: string;
  headers_json: string;
  initial_fen: string;
  moves_json: string;
  has_variations: number;
  result: string | null;
  white: string | null;
  black: string | null;
  game_date: string | null;
  imported_at: number;
  updated_at: number;
  revision: number;
  source_file_name: string | null;
  platform: string | null;
  external_id: string | null;
  unknown_fields_json: string | null;
  analysis_meta_json: string | null;
};

type FolderRow = {
  id: string;
  name: string;
  parent_id: string | null;
  system_key: string | null;
  sort_index: number | null;
  created_at: number;
  updated_at: number;
  revision: number;
};

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function emptyAnnotationFp(): string {
  return annotationFingerprint({ moves: [] });
}

export class SqliteGameLibraryRepository implements GameLibraryRepository {
  private readonly db: OpeningsSqlDatabase;
  private scope: GameLibraryScope | null = null;
  private writeCount = 0;

  constructor(db: OpeningsSqlDatabase) {
    this.db = db;
  }

  get backend(): LibraryBackend {
    return 'sqlite_v1';
  }

  /** Test helper — proves targeted writes do not rewrite the whole library. */
  getWriteCount(): number {
    return this.writeCount;
  }

  resetWriteCount(): void {
    this.writeCount = 0;
  }

  async getScope(): Promise<GameLibraryScope> {
    if (this.scope) return this.scope;
    return this.ensureGeneration();
  }

  async ensureGeneration(generation?: number): Promise<GameLibraryScope> {
    const control = await readControl(this.db);
    const workspaceId = control?.owner ?? 'guest';
    const gen =
      generation ??
      (await this.readMetaNumber(workspaceId, 0, 'active_generation')) ??
      1;
    await this.db.withTransaction(async (tx) => {
      await this.upsertLibraryMeta(tx, workspaceId, gen, 'active_generation', String(gen));
      const unfiled = await tx.getFirst<FolderRow>(
        `SELECT * FROM game_folders
         WHERE workspace_id = ? AND generation = ? AND system_key = ?`,
        [workspaceId, gen, 'unfiled'],
      );
      if (!unfiled) {
        const now = Date.now();
        await tx.run(
          `INSERT INTO game_folders
            (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
           VALUES (?, ?, ?, ?, NULL, 'unfiled', 0, ?, ?, 1)`,
          [workspaceId, gen, UNFILED_GAME_FOLDER_ID, 'Non classées', now, now],
        );
        this.writeCount += 1;
      }
    });
    this.scope = { workspaceId, generation: gen };
    return this.scope;
  }

  async createFolder(
    name: string,
    parentId: string | null = null,
    options?: { systemKey?: 'unfiled'; id?: string },
  ): Promise<GameLibraryFolder> {
    const scope = await this.getScope();
    await this.assertOwner(scope);
    const trimmed = name.trim();
    if (!trimmed) throw new Error('folder_empty_name');
    if (parentId) {
      const parent = await this.getFolder(parentId);
      if (!parent) throw new Error('folder_parent_missing');
    }
    const now = Date.now();
    const folder: GameLibraryFolder = {
      id: options?.id ?? newLibraryFolderId(),
      name: trimmed,
      parentId,
      systemKey: options?.systemKey,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      await tx.run(
        `INSERT INTO game_folders
          (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 1)`,
        [
          scope.workspaceId,
          scope.generation,
          folder.id,
          folder.name,
          folder.parentId,
          folder.systemKey ?? null,
          folder.createdAt,
          folder.updatedAt,
        ],
      );
      this.writeCount += 1;
    });
    return folder;
  }

  async updateFolder(
    id: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<GameLibraryFolder | null> {
    const scope = await this.getScope();
    const current = await this.getFolder(id);
    if (!current || isUnfiledGameFolder(current)) return null;
    const name = patch.name?.trim() ?? current.name;
    if (!name) return null;
    const parentId =
      patch.parentId === undefined ? current.parentId : patch.parentId;
    if (parentId) {
      const parent = await this.getFolder(parentId);
      if (!parent) throw new Error('folder_parent_missing');
    }
    const updatedAt = Date.now();
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      await tx.run(
        `UPDATE game_folders
         SET name = ?, parent_id = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [name, parentId, updatedAt, scope.workspaceId, scope.generation, id],
      );
      this.writeCount += 1;
    });
    return this.getFolder(id);
  }

  async listFolders(parentId: string | null = null): Promise<GameLibraryFolder[]> {
    const scope = await this.getScope();
    const rows = await this.db.getAll<FolderRow>(
      `SELECT * FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND parent_id IS ?
       ORDER BY CASE WHEN system_key = 'unfiled' THEN 0 ELSE 1 END, name COLLATE NOCASE`,
      [scope.workspaceId, scope.generation, parentId],
    );
    return rows.map(folderFromRow);
  }

  async getFolder(id: string): Promise<GameLibraryFolder | null> {
    const scope = await this.getScope();
    const row = await this.db.getFirst<FolderRow>(
      `SELECT * FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
    return row ? folderFromRow(row) : null;
  }

  async createGame(game: StoredGameRecord): Promise<StoredGameRecord> {
    const scope = await this.getScope();
    await this.assertOwner(scope);
    const prepared = await this.prepareRecord(game, scope);
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      await this.insertGameTx(tx, scope, prepared);
    });
    return (await this.getGame(prepared.id, { includePgn: true }))!;
  }

  async updateGame(
    id: string,
    patch: Partial<StoredGameRecord>,
  ): Promise<StoredGameRecord | null> {
    const scope = await this.getScope();
    const existing = await this.getGame(id, { includePgn: true });
    if (!existing) return null;
    const merged: StoredGameRecord = {
      ...existing,
      ...patch,
      id,
      source: { ...existing.source, ...(patch.source ?? {}) },
      updatedAt: Date.now(),
      revision: existing.revision + 1,
    };
    const prepared = await this.prepareRecord(merged, scope);
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      const before = await tx.getFirst<{ revision: number }>(
        `SELECT revision FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      if (!before || before.revision !== existing.revision) {
        throw new Error('game_revision_conflict');
      }
      await tx.run(
        `UPDATE games SET
          folder_id = ?, display_name = ?, moves_fingerprint = ?, content_fingerprint = ?,
          annotation_fingerprint = ?, headers_json = ?, initial_fen = ?, moves_json = ?,
          has_variations = ?, result = ?, white = ?, black = ?, game_date = ?,
          updated_at = ?, revision = ?, source_file_name = ?, platform = ?, external_id = ?,
          unknown_fields_json = ?, analysis_meta_json = ?
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [
          prepared.folderId ?? null,
          prepared.displayName ?? null,
          fingerprintsForGame(prepared).moves,
          prepared.fingerprint,
          fingerprintsForGame(prepared).annotation,
          JSON.stringify(prepared.headers),
          prepared.initialFen,
          JSON.stringify(prepared.moves),
          prepared.hasVariations ? 1 : 0,
          prepared.headers.result ?? null,
          prepared.headers.white ?? null,
          prepared.headers.black ?? null,
          prepared.headers.date ?? null,
          prepared.updatedAt ?? Date.now(),
          prepared.revision,
          prepared.source.fileName ?? null,
          prepared.platform ?? null,
          prepared.externalId ?? null,
          prepared.unknownFields ? JSON.stringify(prepared.unknownFields) : null,
          prepared.analysis ? JSON.stringify(prepared.analysis) : null,
          scope.workspaceId,
          scope.generation,
          id,
        ],
      );
      this.writeCount += 1;
      if (prepared.source.rawPgn != null) {
        await tx.run(
          `UPDATE game_sources SET raw_pgn = ?, raw_pgn_sha256 = ?, provenance_json = ?
           WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
          [
            prepared.source.rawPgn,
            sha256Hex(prepared.source.rawPgn),
            prepared.platform
              ? JSON.stringify({ platform: prepared.platform, externalId: prepared.externalId })
              : null,
            scope.workspaceId,
            scope.generation,
            id,
          ],
        );
        this.writeCount += 1;
      }
      if (prepared.annotations) {
        await tx.run(
          `DELETE FROM game_annotations
           WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
          [scope.workspaceId, scope.generation, id],
        );
        this.writeCount += 1;
        for (const ann of prepared.annotations) {
          await tx.run(
            `INSERT INTO game_annotations
              (workspace_id, generation, game_id, kind, payload_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [
              scope.workspaceId,
              scope.generation,
              id,
              ann.kind,
              JSON.stringify(ann.payload),
              ann.updatedAt,
            ],
          );
          this.writeCount += 1;
        }
      }
    });
    return this.getGame(id, { includePgn: true });
  }

  async getGame(
    id: string,
    options?: { includePgn?: boolean },
  ): Promise<StoredGameRecord | null> {
    const scope = await this.getScope();
    const row = await this.db.getFirst<GameRow>(
      `SELECT * FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
    if (!row) return null;
    let rawPgn: string | undefined;
    let provenance: { platform?: GamePlatform; externalId?: string } | undefined;
    if (options?.includePgn !== false) {
      const source = await this.db.getFirst<{
        raw_pgn: string;
        provenance_json: string | null;
      }>(
        `SELECT raw_pgn, provenance_json FROM game_sources
         WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      rawPgn = source?.raw_pgn;
      provenance = parseJson(source?.provenance_json, undefined);
    }
    const annotations = await this.db.getAll<{
      kind: string;
      payload_json: string;
      updated_at: number;
    }>(
      `SELECT kind, payload_json, updated_at FROM game_annotations
       WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
    return rowToRecord(row, rawPgn, annotations, provenance);
  }

  async listGamesPage(
    filter: GameSearchFilter,
    page: PageRequest,
  ): Promise<PageResult<GameListItem>> {
    return this.queryPage(filter, page, false);
  }

  async search(
    filter: GameSearchFilter,
    page: PageRequest,
  ): Promise<PageResult<GameListItem>> {
    return this.queryPage(filter, page, true);
  }

  async moveGame(
    gameId: string,
    folderId: string | null,
  ): Promise<StoredGameRecord | null> {
    const scope = await this.getScope();
    const targetId = folderId ?? UNFILED_GAME_FOLDER_ID;
    const folder = await this.getFolder(targetId);
    if (!folder) throw new Error('folder_not_found');
    const updatedAt = Date.now();
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      const existing = await tx.getFirst<{ id: string }>(
        `SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, gameId],
      );
      if (!existing) return;
      await tx.run(
        `UPDATE games
         SET folder_id = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [targetId, updatedAt, scope.workspaceId, scope.generation, gameId],
      );
      this.writeCount += 1;
    });
    return this.getGame(gameId, { includePgn: true });
  }

  async deleteGame(id: string): Promise<boolean> {
    const scope = await this.getScope();
    let deleted = false;
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      const existing = await tx.getFirst<{ id: string }>(
        `SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      if (!existing) return;
      await tx.run(
        `DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      this.writeCount += 1;
      await tx.run(
        `INSERT INTO game_deleted_entities
          (workspace_id, generation, id, entity_kind, deleted_at)
         VALUES (?, ?, ?, 'game', ?)
         ON CONFLICT(workspace_id, generation, id) DO UPDATE SET
           entity_kind = 'game', deleted_at = excluded.deleted_at`,
        [scope.workspaceId, scope.generation, id, Date.now()],
      );
      this.writeCount += 1;
      deleted = true;
    });
    return deleted;
  }

  async deleteFolder(
    id: string,
    options?: { deleteContents?: boolean },
  ): Promise<boolean> {
    const scope = await this.getScope();
    const folder = await this.getFolder(id);
    if (!folder || isUnfiledGameFolder(folder)) return false;
    const deleteContents = options?.deleteContents !== false;
    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      const descendants = await this.collectDescendantIds(tx, scope, id);
      if (deleteContents) {
        for (const folderId of descendants) {
          const games = await tx.getAll<{ id: string }>(
            `SELECT id FROM games
             WHERE workspace_id = ? AND generation = ? AND folder_id = ?`,
            [scope.workspaceId, scope.generation, folderId],
          );
          for (const game of games) {
            await tx.run(
              `DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
              [scope.workspaceId, scope.generation, game.id],
            );
            await tx.run(
              `INSERT INTO game_deleted_entities
                (workspace_id, generation, id, entity_kind, deleted_at)
               VALUES (?, ?, ?, 'game', ?)
               ON CONFLICT(workspace_id, generation, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
              [scope.workspaceId, scope.generation, game.id, Date.now()],
            );
            this.writeCount += 2;
          }
        }
      } else {
        for (const folderId of descendants) {
          await tx.run(
            `UPDATE games SET folder_id = ?, revision = revision + 1
             WHERE workspace_id = ? AND generation = ? AND folder_id = ?`,
            [UNFILED_GAME_FOLDER_ID, scope.workspaceId, scope.generation, folderId],
          );
          this.writeCount += 1;
        }
      }
      for (const folderId of [...descendants].reverse()) {
        await tx.run(
          `DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [scope.workspaceId, scope.generation, folderId],
        );
        await tx.run(
          `INSERT INTO game_deleted_entities
            (workspace_id, generation, id, entity_kind, deleted_at)
           VALUES (?, ?, ?, 'folder', ?)
           ON CONFLICT(workspace_id, generation, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
          [scope.workspaceId, scope.generation, folderId, Date.now()],
        );
        this.writeCount += 2;
      }
    });
    return true;
  }

  async batchImport(
    games: StoredGameRecord[],
    options?: { detectDuplicates?: boolean },
  ): Promise<BatchImportResult> {
    const scope = await this.getScope();
    const detect = options?.detectDuplicates !== false;
    const imported: StoredGameRecord[] = [];
    const duplicates: DuplicateHit[] = [];
    let skippedIdentical = 0;
    let preservedDivergent = 0;

    await this.db.withTransaction(async (tx) => {
      await this.assertOwnerTx(tx, scope);
      // Preload fingerprint index once per batch (avoids O(n²) per-row scans).
      const indexRows = detect
        ? await tx.getAll<{
            id: string;
            revision: number;
            moves_fingerprint: string;
            content_fingerprint: string;
            annotation_fingerprint: string;
            initial_fen: string;
            platform: string | null;
            external_id: string | null;
            raw_pgn_sha256: string | null;
          }>(
            `SELECT g.id, g.revision, g.moves_fingerprint, g.content_fingerprint,
                    g.annotation_fingerprint, g.initial_fen, g.platform, g.external_id,
                    s.raw_pgn_sha256
             FROM games g
             LEFT JOIN game_sources s
               ON s.workspace_id = g.workspace_id
              AND s.generation = g.generation
              AND s.game_id = g.id
             WHERE g.workspace_id = ? AND g.generation = ?`,
            [scope.workspaceId, scope.generation],
          )
        : [];
      const byId = new Map(indexRows.map((r) => [r.id, r]));
      const byContent = new Map<string, typeof indexRows>();
      const byMoves = new Map<string, typeof indexRows>();
      const byExternal = new Map<string, typeof indexRows>();
      const byFen = new Map<string, typeof indexRows>();
      for (const row of indexRows) {
        const push = (
          map: Map<string, typeof indexRows>,
          key: string | null | undefined,
        ) => {
          if (!key) return;
          const list = map.get(key) ?? [];
          list.push(row);
          map.set(key, list);
        };
        push(byContent, row.content_fingerprint);
        push(byMoves, row.moves_fingerprint);
        push(byFen, row.initial_fen);
        if (row.external_id) push(byExternal, row.external_id);
      }

      for (const game of games) {
        const prepared = await this.prepareRecord(game, scope);
        const fps = fingerprintsForGame(prepared);
        const existingSameId = byId.get(prepared.id);
        if (existingSameId) {
          if (
            existingSameId.content_fingerprint === fps.content &&
            existingSameId.annotation_fingerprint === fps.annotation
          ) {
            skippedIdentical += 1;
            duplicates.push({
              relation: 'identical',
              existingId: existingSameId.id,
              existingRevision: existingSameId.revision,
            });
            continue;
          }
          preservedDivergent += 1;
          duplicates.push({
            relation: 'reimport_locally_modified',
            existingId: existingSameId.id,
            existingRevision: existingSameId.revision,
          });
          continue;
        }
        if (detect) {
          const candidates = new Map<string, (typeof indexRows)[number]>();
          for (const row of [
            ...(byContent.get(fps.content) ?? []),
            ...(byMoves.get(fps.moves) ?? []),
            ...(byFen.get(prepared.initialFen) ?? []),
            ...(prepared.externalId
              ? (byExternal.get(prepared.externalId) ?? [])
              : []),
          ]) {
            candidates.set(row.id, row);
          }
          const hits: DuplicateHit[] = [];
          for (const row of candidates.values()) {
            const relation = classifyDuplicate(
              {
                moves: fps.moves,
                content: fps.content,
                annotation: fps.annotation,
                rawPgnSha256: fps.rawPgnSha256,
                platform: prepared.platform,
                externalId: prepared.externalId,
                initialFen: prepared.initialFen,
              },
              {
                moves: row.moves_fingerprint,
                content: row.content_fingerprint,
                annotation: row.annotation_fingerprint,
                rawPgnSha256: row.raw_pgn_sha256 ?? '',
                platform: row.platform,
                externalId: row.external_id,
                initialFen: row.initial_fen,
              },
            );
            if (relation !== 'distinct') {
              hits.push({
                relation,
                existingId: row.id,
                existingRevision: row.revision,
              });
            }
          }
          const identical = hits.find((h) => h.relation === 'identical');
          if (identical) {
            skippedIdentical += 1;
            duplicates.push(identical);
            continue;
          }
          const annotatedConflict = hits.find(
            (h) =>
              h.relation === 'same_moves_different_annotations' ||
              h.relation === 'reimport_locally_modified',
          );
          if (annotatedConflict) {
            preservedDivergent += 1;
            duplicates.push(annotatedConflict);
          } else if (hits.length) {
            duplicates.push(...hits);
          }
        }
        await this.insertGameTx(tx, scope, prepared);
        imported.push(prepared);
        // Keep in-batch index coherent for subsequent rows.
        const indexed = {
          id: prepared.id,
          revision: prepared.revision ?? 1,
          moves_fingerprint: fps.moves,
          content_fingerprint: fps.content,
          annotation_fingerprint: fps.annotation,
          initial_fen: prepared.initialFen,
          platform: prepared.platform ?? null,
          external_id: prepared.externalId ?? null,
          raw_pgn_sha256: fps.rawPgnSha256,
        };
        byId.set(prepared.id, indexed);
        const push = (
          map: Map<string, typeof indexRows>,
          key: string | null | undefined,
        ) => {
          if (!key) return;
          const list = map.get(key) ?? [];
          list.push(indexed);
          map.set(key, list);
        };
        push(byContent, indexed.content_fingerprint);
        push(byMoves, indexed.moves_fingerprint);
        push(byFen, indexed.initial_fen);
        push(byExternal, indexed.external_id);
      }
    });

    return { imported, skippedIdentical, preservedDivergent, duplicates };
  }

  async detectDuplicates(game: StoredGameRecord): Promise<DuplicateHit[]> {
    const scope = await this.getScope();
    const prepared = await this.prepareRecord(game, scope);
    const fps = fingerprintsForGame(prepared);
    return this.db.withTransaction(async (tx) =>
      this.detectDuplicatesTx(tx, scope, prepared, fps),
    );
  }

  async count(filter?: GameSearchFilter): Promise<GameLibraryCounts> {
    const scope = await this.getScope();
    const params: SqlValue[] = [scope.workspaceId, scope.generation];
    let gameSql =
      'SELECT COUNT(*) AS c FROM games WHERE workspace_id = ? AND generation = ?';
    if (filter?.folderId !== undefined) {
      gameSql += ' AND folder_id IS ?';
      params.push(filter.folderId);
    }
    const games = await this.db.getFirst<{ c: number }>(gameSql, params);
    const folders = await this.db.getFirst<{ c: number }>(
      `SELECT COUNT(*) AS c FROM game_folders WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const deleted = await this.db.getFirst<{ c: number }>(
      `SELECT COUNT(*) AS c FROM game_deleted_entities WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const annotations = await this.db.getFirst<{ c: number }>(
      `SELECT COUNT(*) AS c FROM game_annotations WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    return {
      games: Number(games?.c ?? 0),
      folders: Number(folders?.c ?? 0),
      deleted: Number(deleted?.c ?? 0),
      annotations: Number(annotations?.c ?? 0),
    };
  }

  async projectSnapshotV2(options?: {
    includePgn?: boolean;
  }): Promise<GameLibraryProjectionV2> {
    const scope = await this.getScope();
    const folders = await this.db.getAll<FolderRow>(
      `SELECT * FROM game_folders WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const games = await this.db.getAll<GameRow>(
      `SELECT * FROM games WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const deleted = await this.db.getAll<{ id: string }>(
      `SELECT id FROM game_deleted_entities WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const includePgn = options?.includePgn !== false;
    const projected: ImportedChessGame[] = [];
    for (const row of games) {
      let rawPgn: string | undefined;
      if (includePgn) {
        const source = await this.db.getFirst<{ raw_pgn: string }>(
          `SELECT raw_pgn FROM game_sources
           WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
          [scope.workspaceId, scope.generation, row.id],
        );
        rawPgn = source?.raw_pgn;
      }
      projected.push(rowToRecord(row, rawPgn, [], undefined));
    }
    return {
      version: 2,
      folders: folders.map(folderFromRow),
      games: projected,
      syncDeletedIds: deleted.map((d) => d.id),
    };
  }

  async prepareMigrationOperation(
    input: Omit<MigrationOperation, 'createdAt' | 'updatedAt' | 'state'> & {
      state?: MigrationOperation['state'];
    },
  ): Promise<MigrationOperation> {
    // Works even when AsyncStorage writes are refused — SQL journal only.
    const now = Date.now();
    const op: MigrationOperation = {
      ...input,
      state: input.state ?? 'prepared',
      createdAt: now,
      updatedAt: now,
    };
    await this.db.withTransaction(async (tx) => {
      const existing = await tx.getFirst<{ operation_id: string }>(
        `SELECT operation_id FROM migration_operations WHERE operation_id = ?`,
        [op.operationId],
      );
      if (existing) throw new Error('migration_operation_exists');
      await tx.run(
        `INSERT INTO migration_operations
          (operation_id, owner_id, source_revision, target_generation, state,
           progress_cursor, counters_json, digests_json, created_at, updated_at, detail_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          op.operationId,
          op.ownerId,
          op.sourceRevision,
          op.targetGeneration,
          op.state,
          op.progressCursor,
          JSON.stringify(op.counters),
          JSON.stringify(op.digests),
          op.createdAt,
          op.updatedAt,
          op.detail ? JSON.stringify(op.detail) : null,
        ],
      );
      this.writeCount += 1;
    });
    return op;
  }

  async getMigrationOperation(
    operationId: string,
  ): Promise<MigrationOperation | null> {
    const row = await this.db.getFirst<{
      operation_id: string;
      owner_id: string;
      source_revision: string;
      target_generation: number;
      state: string;
      progress_cursor: string | null;
      counters_json: string;
      digests_json: string;
      created_at: number;
      updated_at: number;
      detail_json: string | null;
    }>(`SELECT * FROM migration_operations WHERE operation_id = ?`, [
      operationId,
    ]);
    if (!row) return null;
    return {
      operationId: row.operation_id,
      ownerId: row.owner_id,
      sourceRevision: row.source_revision,
      targetGeneration: row.target_generation,
      state: row.state as MigrationOperation['state'],
      progressCursor: row.progress_cursor,
      counters: parseJson(row.counters_json, {
        foldersCopied: 0,
        gamesCopied: 0,
        sourcesCopied: 0,
        annotationsCopied: 0,
        deletedCopied: 0,
        bytesCopied: 0,
      }),
      digests: parseJson(row.digests_json, {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      detail: parseJson(row.detail_json, undefined),
    };
  }

  async updateMigrationOperation(
    operationId: string,
    patch: Partial<
      Pick<
        MigrationOperation,
        'state' | 'progressCursor' | 'counters' | 'digests' | 'detail'
      >
    >,
  ): Promise<MigrationOperation | null> {
    const current = await this.getMigrationOperation(operationId);
    if (!current) return null;
    const next: MigrationOperation = {
      ...current,
      ...patch,
      counters: patch.counters ?? current.counters,
      digests: patch.digests ?? current.digests,
      updatedAt: Date.now(),
    };
    await this.db.run(
      `UPDATE migration_operations SET
        state = ?, progress_cursor = ?, counters_json = ?, digests_json = ?,
        updated_at = ?, detail_json = ?
       WHERE operation_id = ?`,
      [
        next.state,
        next.progressCursor,
        JSON.stringify(next.counters),
        JSON.stringify(next.digests),
        next.updatedAt,
        next.detail ? JSON.stringify(next.detail) : null,
        operationId,
      ],
    );
    this.writeCount += 1;
    return next;
  }

  /** Confirms lot 02B never activates SQLite as the live library backend. */
  async assertNotActivated(): Promise<void> {
    const backend = await readActiveLibraryBackend(this.db);
    if (backend !== 'async_v1') {
      throw new Error('library_backend_activated_prematurely');
    }
  }

  private async queryPage(
    filter: GameSearchFilter,
    page: PageRequest,
    withTextSearch: boolean,
  ): Promise<PageResult<GameListItem>> {
    const scope = await this.getScope();
    const limit = Math.max(1, Math.min(page.limit, 500));
    const params: SqlValue[] = [scope.workspaceId, scope.generation];
    const where: string[] = ['workspace_id = ?', 'generation = ?'];

    if (filter.folderId !== undefined) {
      where.push('folder_id IS ?');
      params.push(filter.folderId);
    }
    if (filter.white) {
      where.push('white = ?');
      params.push(filter.white);
    }
    if (filter.black) {
      where.push('black = ?');
      params.push(filter.black);
    }
    if (filter.result) {
      where.push('result = ?');
      params.push(filter.result);
    }
    if (filter.platform) {
      where.push('platform = ?');
      params.push(filter.platform);
    }
    if (withTextSearch && filter.query?.trim()) {
      const q = `%${filter.query.trim().toLowerCase()}%`;
      where.push(
        `(LOWER(COALESCE(display_name,'')) LIKE ? OR LOWER(COALESCE(white,'')) LIKE ? OR LOWER(COALESCE(black,'')) LIKE ? OR LOWER(COALESCE(result,'')) LIKE ?)`,
      );
      params.push(q, q, q, q);
    }

    if (page.cursor) {
      const [importedAtRaw, ...idParts] = page.cursor.split(':');
      const importedAt = Number(importedAtRaw);
      const id = idParts.join(':');
      if (Number.isFinite(importedAt) && id) {
        where.push(
          '(imported_at < ? OR (imported_at = ? AND id < ?))',
        );
        params.push(importedAt, importedAt, id);
      }
    }

    const sql = `SELECT id, folder_id, display_name, content_fingerprint, moves_fingerprint,
        annotation_fingerprint, headers_json, initial_fen, has_variations,
        imported_at, updated_at, revision, platform, external_id
      FROM games
      WHERE ${where.join(' AND ')}
      ORDER BY imported_at DESC, id DESC
      LIMIT ?`;
    params.push(limit + 1);

    const rows = await this.db.getAll<{
      id: string;
      folder_id: string | null;
      display_name: string | null;
      content_fingerprint: string;
      moves_fingerprint: string;
      annotation_fingerprint: string;
      headers_json: string;
      initial_fen: string;
      has_variations: number;
      imported_at: number;
      updated_at: number;
      revision: number;
      platform: string | null;
      external_id: string | null;
    }>(sql, params);

    const hasMore = rows.length > limit;
    const slice = hasMore ? rows.slice(0, limit) : rows;
    const items: GameListItem[] = slice.map((row) => ({
      id: row.id,
      displayName: row.display_name ?? undefined,
      folderId: row.folder_id,
      fingerprint: row.content_fingerprint,
      movesFingerprint: row.moves_fingerprint,
      annotationFingerprint: row.annotation_fingerprint,
      headers: parseJson(row.headers_json, {}),
      initialFen: row.initial_fen,
      hasVariations: row.has_variations === 1,
      importedAt: row.imported_at,
      updatedAt: row.updated_at,
      revision: row.revision,
      platform: (row.platform as GamePlatform | null) ?? null,
      externalId: row.external_id,
    }));
    const last = slice[slice.length - 1];
    return {
      items,
      nextCursor: hasMore && last ? `${last.imported_at}:${last.id}` : null,
    };
  }

  private async prepareRecord(
    game: StoredGameRecord,
    scope: GameLibraryScope,
  ): Promise<StoredGameRecord> {
    const fps = fingerprintsForGame(game);
    const folderId =
      game.folderId ??
      (
        await this.db.getFirst<{ id: string }>(
          `SELECT id FROM game_folders
           WHERE workspace_id = ? AND generation = ? AND system_key = 'unfiled'`,
          [scope.workspaceId, scope.generation],
        )
      )?.id ??
      UNFILED_GAME_FOLDER_ID;
    return {
      ...game,
      folderId,
      fingerprint: game.fingerprint || fps.content,
      revision: game.revision ?? 1,
      updatedAt: game.updatedAt ?? Date.now(),
    };
  }

  private async insertGameTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    game: StoredGameRecord,
  ): Promise<void> {
    const fps = fingerprintsForGame(game);
    // Guard: moves-only match must not overwrite annotated game.
    const movesMatch = await tx.getFirst<{
      id: string;
      annotation_fingerprint: string;
    }>(
      `SELECT id, annotation_fingerprint FROM games
       WHERE workspace_id = ? AND generation = ? AND moves_fingerprint = ?`,
      [scope.workspaceId, scope.generation, fps.moves],
    );
    if (
      movesMatch &&
      !mayOverwriteWithMovesOnlyMatch(
        movesMatch.annotation_fingerprint,
        fps.annotation,
        emptyAnnotationFp(),
      ) &&
      movesMatch.id === game.id
    ) {
      throw new Error('moves_only_overwrite_forbidden');
    }

    await tx.run(
      `INSERT INTO games (
        workspace_id, generation, id, folder_id, display_name,
        moves_fingerprint, content_fingerprint, annotation_fingerprint,
        headers_json, initial_fen, moves_json, has_variations,
        result, white, black, game_date, imported_at, updated_at, revision,
        source_file_name, platform, external_id, unknown_fields_json, analysis_meta_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        scope.workspaceId,
        scope.generation,
        game.id,
        game.folderId ?? null,
        game.displayName ?? null,
        fps.moves,
        fps.content,
        fps.annotation,
        JSON.stringify(game.headers),
        game.initialFen,
        JSON.stringify(game.moves),
        game.hasVariations ? 1 : 0,
        game.headers.result ?? null,
        game.headers.white ?? null,
        game.headers.black ?? null,
        game.headers.date ?? null,
        game.source.importedAt,
        game.updatedAt ?? game.source.importedAt,
        game.revision ?? 1,
        game.source.fileName ?? null,
        game.platform ?? null,
        game.externalId ?? null,
        game.unknownFields ? JSON.stringify(game.unknownFields) : null,
        game.analysis ? JSON.stringify(game.analysis) : null,
      ],
    );
    this.writeCount += 1;
    await tx.run(
      `INSERT INTO game_sources
        (workspace_id, generation, game_id, raw_pgn, raw_pgn_sha256, provenance_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        scope.workspaceId,
        scope.generation,
        game.id,
        game.source.rawPgn ?? '',
        fps.rawPgnSha256,
        JSON.stringify({
          platform: game.platform ?? null,
          externalId: game.externalId ?? null,
        }),
      ],
    );
    this.writeCount += 1;
    for (const ann of game.annotations ?? []) {
      await tx.run(
        `INSERT INTO game_annotations
          (workspace_id, generation, game_id, kind, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          scope.workspaceId,
          scope.generation,
          game.id,
          ann.kind,
          JSON.stringify(ann.payload),
          ann.updatedAt,
        ],
      );
      this.writeCount += 1;
    }
  }

  private async detectDuplicatesTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    game: StoredGameRecord,
    fps: ReturnType<typeof fingerprintsForGame>,
  ): Promise<DuplicateHit[]> {
    const candidates = await tx.getAll<{
      id: string;
      revision: number;
      moves_fingerprint: string;
      content_fingerprint: string;
      annotation_fingerprint: string;
      initial_fen: string;
      platform: string | null;
      external_id: string | null;
    }>(
      `SELECT g.id, g.revision, g.moves_fingerprint, g.content_fingerprint,
              g.annotation_fingerprint, g.initial_fen, g.platform, g.external_id
       FROM games g
       WHERE g.workspace_id = ? AND g.generation = ?
         AND (
           g.content_fingerprint = ?
           OR g.moves_fingerprint = ?
           OR g.initial_fen = ?
           OR (g.external_id IS NOT NULL AND g.external_id = ?)
         )`,
      [
        scope.workspaceId,
        scope.generation,
        fps.content,
        fps.moves,
        game.initialFen,
        game.externalId ?? null,
      ],
    );
    const hits: DuplicateHit[] = [];
    for (const row of candidates) {
      if (row.id === game.id) continue;
      const source = await tx.getFirst<{ raw_pgn_sha256: string }>(
        `SELECT raw_pgn_sha256 FROM game_sources
         WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
        [scope.workspaceId, scope.generation, row.id],
      );
      const relation = classifyDuplicate(
        {
          moves: fps.moves,
          content: fps.content,
          annotation: fps.annotation,
          rawPgnSha256: fps.rawPgnSha256,
          platform: game.platform,
          externalId: game.externalId,
          initialFen: game.initialFen,
        },
        {
          moves: row.moves_fingerprint,
          content: row.content_fingerprint,
          annotation: row.annotation_fingerprint,
          rawPgnSha256: source?.raw_pgn_sha256 ?? '',
          platform: row.platform,
          externalId: row.external_id,
          initialFen: row.initial_fen,
        },
      );
      if (relation !== 'distinct') {
        hits.push({
          relation,
          existingId: row.id,
          existingRevision: row.revision,
        });
      }
    }
    return hits;
  }

  private async collectDescendantIds(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    rootId: string,
  ): Promise<string[]> {
    const all = await tx.getAll<{ id: string; parent_id: string | null }>(
      `SELECT id, parent_id FROM game_folders WHERE workspace_id = ? AND generation = ?`,
      [scope.workspaceId, scope.generation],
    );
    const children = new Map<string | null, string[]>();
    for (const row of all) {
      const key = row.parent_id;
      const list = children.get(key) ?? [];
      list.push(row.id);
      children.set(key, list);
    }
    const out: string[] = [];
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop()!;
      out.push(id);
      for (const child of children.get(id) ?? []) stack.push(child);
    }
    return out;
  }

  private async assertOwner(scope: GameLibraryScope): Promise<void> {
    await this.db.withTransaction(async (tx) => this.assertOwnerTx(tx, scope));
  }

  private async assertOwnerTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
  ): Promise<void> {
    const control = await readControl(tx);
    if (control && control.owner !== scope.workspaceId) {
      throw new Error('owner_mismatch');
    }
    if (control?.pending) {
      throw new Error('owner_pending');
    }
  }

  private async readMetaNumber(
    workspaceId: string,
    generation: number,
    key: string,
  ): Promise<number | null> {
    const row = await this.db.getFirst<{ value: string }>(
      `SELECT value FROM game_library_meta
       WHERE workspace_id = ? AND generation = ? AND key = ?`,
      [workspaceId, generation, key],
    );
    if (!row) return null;
    const n = Number(row.value);
    return Number.isSafeInteger(n) ? n : null;
  }

  private async upsertLibraryMeta(
    tx: OpeningsSqlDatabase,
    workspaceId: string,
    generation: number,
    key: string,
    value: string,
  ): Promise<void> {
    const existing = await tx.getFirst<{ value: string }>(
      `SELECT value FROM game_library_meta
       WHERE workspace_id = ? AND generation = ? AND key = ?`,
      [workspaceId, generation, key],
    );
    if (existing) {
      await tx.run(
        `UPDATE game_library_meta SET value = ?
         WHERE workspace_id = ? AND generation = ? AND key = ?`,
        [value, workspaceId, generation, key],
      );
    } else {
      await tx.run(
        `INSERT INTO game_library_meta (workspace_id, generation, key, value)
         VALUES (?, ?, ?, ?)`,
        [workspaceId, generation, key, value],
      );
    }
    this.writeCount += 1;
  }
}

function folderFromRow(row: FolderRow): GameLibraryFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    systemKey: row.system_key === 'unfiled' ? 'unfiled' : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToRecord(
  row: GameRow,
  rawPgn: string | undefined,
  annotations: Array<{ kind: string; payload_json: string; updated_at: number }>,
  provenance: { platform?: GamePlatform; externalId?: string } | undefined,
): StoredGameRecord {
  const headers = parseJson(row.headers_json, {});
  const moves = parseJson(row.moves_json, []);
  const analysis = parseJson(row.analysis_meta_json, undefined);
  const unknownFields = parseJson(row.unknown_fields_json, undefined);
  const ann: StoredGameAnnotation[] = annotations.map((a) => ({
    kind: a.kind,
    payload: parseJson(a.payload_json, null),
    updatedAt: a.updated_at,
  }));
  return {
    id: row.id,
    displayName: row.display_name ?? undefined,
    fingerprint: row.content_fingerprint,
    updatedAt: row.updated_at,
    headers,
    initialFen: row.initial_fen,
    moves,
    hasVariations: row.has_variations === 1,
    folderId: row.folder_id,
    source: {
      fileName: row.source_file_name ?? undefined,
      importedAt: row.imported_at,
      rawPgn,
    },
    analysis,
    revision: row.revision,
    platform:
      (row.platform as GamePlatform | null) ??
      provenance?.platform ??
      null,
    externalId: row.external_id ?? provenance?.externalId ?? null,
    unknownFields,
    annotations: ann.length ? ann : undefined,
  };
}
