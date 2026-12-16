import { checkSnapshotBudget } from './snapshotBudget.ts';
import type { OpeningsSqlDatabase, SqlValue } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { readControl } from '../../openingsSqlite/workspaceControl.ts';
import { newLibraryFolderId } from '../folders.ts';
import { isUnfiledGameFolder, UNFILED_GAME_FOLDER_ID } from '../unfiledFolder.ts';
import type {
  GameLibraryFolder,
  ImportedChessGame,
  ImportedGameHeaders,
} from '../types.ts';
import type { GameLibraryRepository } from './GameLibraryRepository.ts';
import {
  classifyDuplicate,
  emptyAnnotationFp,
  fingerprintsForGame,
  mayOverwriteWithMovesOnlyMatch,
  sha256Hex,
} from './fingerprints.ts';
import { readActiveLibraryBackend } from './ensureGameLibrarySchema.ts';
import {
  LIBRARY_CONTROL_GENERATION,
  META_ACTIVE_GENERATION,
  META_PREPARING_GENERATION,
} from './generationMeta.ts';
import { optionalJson, requireJson } from './jsonStrict.ts';
import { assertMigrationStateTransition } from './migrationContract.ts';
import type { GameAnalysisMeta } from '../types.ts';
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
  MigrationOperationState,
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

type IndexRow = {
  id: string;
  revision: number;
  moves_fingerprint: string;
  content_fingerprint: string;
  annotation_fingerprint: string;
  initial_fen: string;
  platform: string | null;
  external_id: string | null;
  raw_pgn_sha256: string | null;
};

type Fingerprints = Awaited<ReturnType<typeof fingerprintsForGame>>;

type MigrationRow = {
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
};

type Provenance = { platform?: GamePlatform; externalId?: string };

const MIGRATION_STATES: readonly MigrationOperationState[] = [
  'prepared',
  'copying',
  'validating',
  'published',
  'failed',
  'aborted',
];

const COUNTER_KEYS = [
  'foldersCopied',
  'gamesCopied',
  'sourcesCopied',
  'annotationsCopied',
  'deletedCopied',
  'bytesCopied',
] as const;

const DIGEST_KEYS = [
  'sourceDocumentSha256',
  'targetGenerationSha256',
  'lastBatchSha256',
] as const;

const DIGEST_SHAPE = /^(unreadable:)?[0-9a-f]{64}$/;

function externalKey(
  platform: string | null | undefined,
  externalId: string | null | undefined,
): string | null {
  if (!platform || !externalId) return null;
  return `${platform}\0${externalId}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertCounters(
  value: unknown,
): asserts value is MigrationOperation['counters'] {
  if (!isPlainObject(value)) throw new Error('migration_counters_invalid');
  for (const key of Object.keys(value)) {
    if (!(COUNTER_KEYS as readonly string[]).includes(key)) {
      throw new Error('migration_counters_invalid');
    }
  }
  for (const key of COUNTER_KEYS) {
    const n = value[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) {
      throw new Error('migration_counters_invalid');
    }
  }
}

function assertDigests(
  value: unknown,
): asserts value is MigrationOperation['digests'] {
  if (!isPlainObject(value)) throw new Error('migration_digests_invalid');
  for (const key of Object.keys(value)) {
    if (!(DIGEST_KEYS as readonly string[]).includes(key)) {
      throw new Error('migration_digests_invalid');
    }
    const digest = value[key];
    if (digest === undefined) continue;
    if (typeof digest !== 'string' || !DIGEST_SHAPE.test(digest)) {
      throw new Error('migration_digests_invalid');
    }
  }
}

function assertSourceRevision(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !DIGEST_SHAPE.test(value)) {
    throw new Error('migration_source_revision_invalid');
  }
}

function assertDetail(value: unknown): void {
  if (value !== undefined && !isPlainObject(value)) {
    throw new Error('migration_detail_invalid');
  }
}

function assertMigrationState(value: unknown): asserts value is MigrationOperationState {
  if (!MIGRATION_STATES.includes(value as MigrationOperationState)) {
    throw new Error('migration_state_invalid');
  }
}

export type GenerationPublishAuthorization = {
  /**
   * Explicit opt-in for moving the active generation pointer.
   * Required for `ensureActiveGeneration` — accidental publish is forbidden.
   */
  allowPublish: true;
  /** Who is authorizing the publish (tests or future 02C coordinator). */
  reason: 'test' | 'migration_02c';
};

export class SqliteGameLibraryRepository implements GameLibraryRepository {
  private readonly db: OpeningsSqlDatabase;
  /** Hint only — every operation re-resolves the scope from the SQL control plane. */
  private scope: GameLibraryScope | null = null;
  /**
   * First owner this instance successfully bound to. A later control-plane
   * owner change retires the instance until `reattachToBoundOwner`.
   */
  private boundOwnerId: string | null = null;
  /** Durable invalidation after owner mismatch — reuse is forbidden. */
  private epoch?: number;
  private generation?: number;
  private retired = false;
  private writeCount = 0;

  constructor(db: OpeningsSqlDatabase) {
    this.db = db;
  }

  get backend(): LibraryBackend {
    return 'sqlite_v1';
  }

  /** True once this instance observed an owner mismatch and was retired. */
  isRetired(): boolean {
    return this.retired;
  }

  /** Test helper — proves targeted writes do not rewrite the whole library. */
  getWriteCount(): number {
    return this.writeCount;
  }

  resetWriteCount(): void {
    this.writeCount = 0;
  }

  /** Drops the cached scope hint (account switch, async races). Does not clear retirement. */
  invalidateScope(): void {
    this.scope = null;
  }

  /**
   * Controlled central re-bind after an account switch. The only way to reuse
   * a retired instance — clears retirement then resolves the current control owner.
   */
  async reattachToBoundOwner(): Promise<GameLibraryScope> {
    this.retired = false;
    this.epoch = undefined;
    this.generation = undefined;
    this.scope = null;
    this.boundOwnerId = null;
    return this.db.withTransaction(tx => this.resolveScope(tx));
  }

  async getScope(): Promise<GameLibraryScope> {
    return this.db.withTransaction(tx => this.resolveScope(tx));
  }

  /**
   * Binds the generation of the CURRENT control owner. Never defaults to
   * guest and never overwrites an existing active generation.
   */
  async ensureGeneration(): Promise<GameLibraryScope> {
    const scope = await this.db.withTransaction(async (tx) => {
      const control = await this.readBoundControl(tx);
      this.assertOwnerContinuity(control.owner);
      let active = await this.readActiveGeneration(tx, control.owner);
      if (active === null) {
        if(await tx.getFirst("SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key='migration_lock'",[control.owner])) throw new Error('generation_reserved');
        active = 1;
        await this.upsertLibraryMeta(
          tx,
          control.owner,
          LIBRARY_CONTROL_GENERATION,
          META_ACTIVE_GENERATION,
          String(active),
        );
      }
      await this.ensureUnfiledFolderTx(tx, control.owner, active);
      return { workspaceId: control.owner, generation: active };
    });
    this.bindScope(scope);
    return scope;
  }

  /** Publication requires a physically reopened and verified target. */
  async ensureActiveGeneration(
    _generation: number,
    _authorization?: GenerationPublishAuthorization,
  ): Promise<GameLibraryScope> {
    throw new Error('generation_publish_forbidden');
  }

  /**
   * Records a target generation to be filled later. The active generation is
   * left untouched; only an empty unfiled folder is created in the target.
   */
  async prepareGeneration(targetGeneration: number): Promise<GameLibraryScope> {
    assertGenerationNumber(targetGeneration);
    return this.db.withTransaction(async (tx) => {
      const control = await this.readBoundControl(tx);
      this.assertOwnerContinuity(control.owner);
      const active = await this.readActiveGeneration(tx, control.owner);
      if (active === null) throw new Error('generation_unbound');
      if (await tx.getFirst("SELECT 1 FROM game_library_meta WHERE workspace_id=? AND generation=0 AND key='migration_lock'",[control.owner])) throw new Error('generation_reserved');
      if (await tx.getFirst('SELECT 1 FROM migration_operations WHERE owner_id=? AND target_generation=?',[control.owner,targetGeneration])) throw new Error('generation_reserved');
      if (targetGeneration === active) throw new Error('generation_is_active');
      await this.upsertLibraryMeta(
        tx,
        control.owner,
        LIBRARY_CONTROL_GENERATION,
        META_PREPARING_GENERATION,
        String(targetGeneration),
      );
      await this.ensureUnfiledFolderTx(tx, control.owner, targetGeneration);
      return { workspaceId: control.owner, generation: targetGeneration };
    });
  }

  async createFolder(
    name: string,
    parentId: string | null = null,
    options?: { systemKey?: 'unfiled'; id?: string },
  ): Promise<GameLibraryFolder> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('folder_empty_name');
    return this.scoped(async (tx, scope) => {
      const isUnfiled = options?.systemKey === 'unfiled';
      const id =
        options?.id ?? (isUnfiled ? UNFILED_GAME_FOLDER_ID : newLibraryFolderId());
      if (isUnfiled) {
        if (parentId) throw new Error('folder_unfiled_parent');
        const existingUnfiled = await this.findUnfiledFolderIdTx(tx, scope);
        if (existingUnfiled) throw new Error('folder_unfiled_exists');
      } else if (id === UNFILED_GAME_FOLDER_ID) {
        throw new Error('folder_reserved_id');
      }
      if (parentId) {
        const parent = await this.getFolderTx(tx, scope, parentId);
        if (!parent) throw new Error('folder_parent_missing');
      }
      const clash = await this.getFolderTx(tx, scope, id);
      if (clash) throw new Error('folder_exists');
      const now = Date.now();
      const folder: GameLibraryFolder = {
        id,
        name: trimmed,
        parentId,
        systemKey: options?.systemKey,
        createdAt: now,
        updatedAt: now,
      };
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
      return folder;
    });
  }

  async updateFolder(
    id: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<GameLibraryFolder | null> {
    return this.scoped(async (tx, scope) => {
      const current = await this.getFolderTx(tx, scope, id);
      if (!current || isUnfiledGameFolder(current)) return null;
      const name = patch.name?.trim() ?? current.name;
      if (!name) return null;
      const parentId =
        patch.parentId === undefined ? current.parentId : patch.parentId;
      if (patch.parentId !== undefined && parentId !== current.parentId) {
        await this.assertFolderMoveAllowedTx(tx, scope, id, parentId);
      }
      const updatedAt = Date.now();
      await tx.run(
        `UPDATE game_folders
         SET name = ?, parent_id = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [name, parentId, updatedAt, scope.workspaceId, scope.generation, id],
      );
      this.writeCount += 1;
      return this.getFolderTx(tx, scope, id);
    });
  }

  /** Page tombstones for backup export. UI snapshots stay budget-gated. */
  async listDeletedPage(offset: number, limit = 100) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('page_cursor_invalid');
    if (!Number.isFinite(limit)) throw new Error('page_limit_invalid');
    const size = Math.max(1, Math.min(Math.floor(limit), 500));
    return this.scoped(async (tx, scope) => {
      const rows = await tx.getAll<{ id: string }>(
        `SELECT id FROM game_deleted_entities
         WHERE workspace_id = ? AND generation = ?
         ORDER BY id
         LIMIT ? OFFSET ?`,
        [scope.workspaceId, scope.generation, size + 1, offset],
      );
      return rows.map((row) => row.id);
    });
  }

  async folderSlice(parentId: string | null | undefined, offset: number) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('page_cursor_invalid');
    return this.scoped(async (tx, scope) => {
      const rows = await tx.getAll<FolderRow>(
        `SELECT * FROM game_folders
         WHERE workspace_id = ? AND generation = ? ${parentId === undefined ? '' : 'AND parent_id IS ?'}
         ORDER BY CASE WHEN system_key = 'unfiled' THEN 0 ELSE 1 END, name COLLATE NOCASE, id
         LIMIT 26 OFFSET ?`,
        [scope.workspaceId, scope.generation, ...(parentId === undefined ? [] : [parentId]), offset],
      );
      return rows.map(folderFromRow);
    });
  }

  async listFolders(parentId: string | null = null): Promise<GameLibraryFolder[]> {
    return this.scoped(async (tx, scope) => {
      const rows = await tx.getAll<FolderRow>(
        `SELECT * FROM game_folders
         WHERE workspace_id = ? AND generation = ? AND parent_id IS ?
         ORDER BY CASE WHEN system_key = 'unfiled' THEN 0 ELSE 1 END, name COLLATE NOCASE`,
        [scope.workspaceId, scope.generation, parentId],
      );
      return rows.map(folderFromRow);
    });
  }

  async getFolder(id: string): Promise<GameLibraryFolder | null> {
    return this.scoped((tx, scope) => this.getFolderTx(tx, scope, id));
  }

  async createGame(game: StoredGameRecord): Promise<StoredGameRecord> {
    return this.scoped(async (tx, scope) => {
      const { record, fps } = await this.prepareRecord(game, scope, tx);
      const existing = await tx.getFirst<{
        moves_fingerprint: string;
        annotation_fingerprint: string;
      }>(
        `SELECT moves_fingerprint, annotation_fingerprint FROM games
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, record.id],
      );
      if (existing) {
        if (
          existing.moves_fingerprint === fps.moves &&
          !mayOverwriteWithMovesOnlyMatch(
            existing.annotation_fingerprint,
            fps.annotation,
            await emptyAnnotationFp(),
          )
        ) {
          throw new Error('moves_only_overwrite_forbidden');
        }
        throw new Error('game_exists');
      }
      await this.insertGameTx(tx, scope, record, fps);
      const created = await this.loadGameTx(tx, scope, record.id, true);
      if (!created) throw new Error('game_missing_after_insert');
      return created;
    });
  }

  async updateGame(
    id: string,
    patch: Partial<StoredGameRecord>,
  ): Promise<StoredGameRecord | null> {
    return this.scoped(async (tx, scope) => {
      const existing = await this.loadGameTx(tx, scope, id, true);
      if (!existing) return null;
      if (patch.revision !== undefined && patch.revision !== existing.revision) {
        throw new Error('game_revision_conflict');
      }
      const merged: StoredGameRecord = {
        ...existing,
        ...patch,
        id,
        source: { ...existing.source, ...(patch.source ?? {}) },
        updatedAt: Date.now(),
        revision: existing.revision + 1,
      };
      const { record, fps } = await this.prepareRecord(merged, scope, tx);
      await tx.run(
        `UPDATE games SET
          folder_id = ?, display_name = ?, moves_fingerprint = ?, content_fingerprint = ?,
          annotation_fingerprint = ?, headers_json = ?, initial_fen = ?, moves_json = ?,
          has_variations = ?, result = ?, white = ?, black = ?, game_date = ?,
          updated_at = ?, revision = ?, source_file_name = ?, platform = ?, external_id = ?,
          unknown_fields_json = ?, analysis_meta_json = ?
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [
          record.folderId ?? null,
          record.displayName ?? null,
          fps.moves,
          fps.content,
          fps.annotation,
          JSON.stringify(record.headers),
          record.initialFen,
          JSON.stringify(record.moves),
          record.hasVariations ? 1 : 0,
          record.headers.result ?? null,
          record.headers.white ?? null,
          record.headers.black ?? null,
          record.headers.date ?? null,
          record.updatedAt ?? Date.now(),
          record.revision,
          record.source.fileName ?? null,
          record.platform ?? null,
          record.externalId ?? null,
          record.unknownFields ? JSON.stringify(record.unknownFields) : null,
          record.analysis ? JSON.stringify(record.analysis) : null,
          scope.workspaceId,
          scope.generation,
          id,
        ],
      );
      this.writeCount += 1;
      const sourceTouched =
        patch.source?.rawPgn !== undefined ||
        patch.platform !== undefined ||
        patch.externalId !== undefined;
      if (sourceTouched) {
        await tx.run(
          `UPDATE game_sources SET raw_pgn = ?, raw_pgn_sha256 = ?, provenance_json = ?
           WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
          [
            record.source.rawPgn ?? '',
            fps.rawPgnSha256,
            JSON.stringify({
              platform: record.platform ?? null,
              externalId: record.externalId ?? null,
            }),
            scope.workspaceId,
            scope.generation,
            id,
          ],
        );
        this.writeCount += 1;
      }
      if (patch.annotations !== undefined) {
        await tx.run(
          `DELETE FROM game_annotations
           WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
          [scope.workspaceId, scope.generation, id],
        );
        this.writeCount += 1;
        for (const ann of patch.annotations) {
          await this.insertAnnotationTx(tx, scope, id, ann);
        }
      }
      return this.loadGameTx(tx, scope, id, true);
    });
  }

  async localSnapshot() {
    return this.scoped(async (tx, scope) => {
      await checkSnapshotBudget(tx, scope.workspaceId, scope.generation);
      // Stay on this transaction handle from the size check through projection.
      return new SqliteGameLibraryRepository(tx).projectSnapshotV2({ includePgn: true });
    });
  }

  async renameGame(id: string, name: string) {
    return this.scoped(async (tx, scope) => {
      // Do not reconstruct a historical source or annotation from a UI snapshot.
      await tx.run(
        'UPDATE games SET display_name=?, updated_at=?, revision=revision+1 WHERE workspace_id=? AND generation=? AND id=?',
        [name.trim() || null, Date.now(), scope.workspaceId, scope.generation, id],
      );
      const game = await this.loadGameTx(tx, scope, id, true);
      if (game) {
        const { sealTitle } = await import('./publishedArchive.ts');
        await sealTitle(tx, scope.workspaceId, scope.generation, id, {
          display_name: game.displayName ?? null, updated_at: game.updatedAt!, revision: game.revision,
        });
      }
      return game;
    });
  }

  async getGame(
    id: string,
    options?: { includePgn?: boolean },
  ): Promise<StoredGameRecord | null> {
    return this.scoped((tx, scope) =>
      this.loadGameTx(tx, scope, id, options?.includePgn !== false),
    );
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
    return this.scoped(async (tx, scope) => {
      let targetId: string;
      if (folderId) {
        const folder = await this.getFolderTx(tx, scope, folderId);
        if (!folder) throw new Error('folder_not_found');
        targetId = folder.id;
      } else {
        targetId = await this.requireUnfiledFolderIdTx(tx, scope);
      }
      const existing = await tx.getFirst<{ id: string }>(
        `SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, gameId],
      );
      if (!existing) return null;
      await tx.run(
        `UPDATE games
         SET folder_id = ?, updated_at = ?, revision = revision + 1
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [targetId, Date.now(), scope.workspaceId, scope.generation, gameId],
      );
      this.writeCount += 1;
      return this.loadGameTx(tx, scope, gameId, true);
    });
  }

  async deleteGame(id: string): Promise<boolean> {
    return this.scoped(async (tx, scope) => {
      const existing = await tx.getFirst<{ id: string }>(
        `SELECT id FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      if (!existing) return false;
      await tx.run(
        `DELETE FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      this.writeCount += 1;
      await this.insertTombstoneTx(tx, scope, id, 'game');
      return true;
    });
  }

  async deleteFolder(
    id: string,
    options?: { deleteContents?: boolean },
  ): Promise<boolean> {
    return this.scoped(async (tx, scope) => {
      const folder = await this.getFolderTx(tx, scope, id);
      if (!folder || isUnfiledGameFolder(folder)) return false;
      const deleteContents = options?.deleteContents !== false;
      const descendants = await this.collectDescendantIds(tx, scope, id);
      const unfiledId = await this.findUnfiledFolderIdTx(tx, scope);
      if (unfiledId && descendants.includes(unfiledId)) {
        throw new Error('folder_unfiled_protected');
      }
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
            this.writeCount += 1;
            await this.insertTombstoneTx(tx, scope, game.id, 'game');
          }
        }
      } else {
        const targetId = await this.requireUnfiledFolderIdTx(tx, scope);
        for (const folderId of descendants) {
          await tx.run(
            `UPDATE games SET folder_id = ?, updated_at = ?, revision = revision + 1
             WHERE workspace_id = ? AND generation = ? AND folder_id = ?`,
            [targetId, Date.now(), scope.workspaceId, scope.generation, folderId],
          );
          this.writeCount += 1;
        }
      }
      for (const folderId of [...descendants].reverse()) {
        await tx.run(
          `DELETE FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?`,
          [scope.workspaceId, scope.generation, folderId],
        );
        this.writeCount += 1;
        await this.insertTombstoneTx(tx, scope, folderId, 'folder');
      }
      return true;
    });
  }

  async batchImport(
    games: StoredGameRecord[],
    options?: { detectDuplicates?: boolean },
  ): Promise<BatchImportResult> {
    const detect = options?.detectDuplicates !== false;
    return this.scoped(async (tx, scope) => {
      const imported: StoredGameRecord[] = [];
      const duplicates: DuplicateHit[] = [];
      let skippedIdentical = 0;
      let preservedDivergent = 0;
      const folderCache = new Map<string, string>();

      // Preload once per batch. Candidate maps never index the initial FEN
      // (every standard game shares it — that would be quadratic).
      const indexRows = detect
        ? await tx.getAll<IndexRow>(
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
      const byId = new Map<string, IndexRow>();
      const byContent = new Map<string, IndexRow[]>();
      const byMoves = new Map<string, IndexRow[]>();
      const byExternal = new Map<string, IndexRow[]>();
      const push = (
        map: Map<string, IndexRow[]>,
        key: string | null | undefined,
        row: IndexRow,
      ) => {
        if (!key) return;
        const list = map.get(key);
        if (list) list.push(row);
        else map.set(key, [row]);
      };
      const indexRow = (row: IndexRow) => {
        byId.set(row.id, row);
        push(byContent, row.content_fingerprint, row);
        push(byMoves, row.moves_fingerprint, row);
        push(byExternal, externalKey(row.platform, row.external_id), row);
      };
      for (const row of indexRows) indexRow(row);

      for (const game of games) {
        const { record, fps } = await this.prepareRecord(game, scope, tx, folderCache);
        const existingSameId = detect
          ? byId.get(record.id)
          : await this.findIndexRowByIdTx(tx, scope, record.id);
        if (existingSameId) {
          const identical = await this.isSameIdIdenticalTx(
            tx,
            scope,
            existingSameId,
            fps,
          );
          if (identical) {
            skippedIdentical += 1;
            duplicates.push({
              relation: 'identical',
              existingId: existingSameId.id,
              existingRevision: existingSameId.revision,
            });
          } else {
            preservedDivergent += 1;
            duplicates.push({
              relation: 'reimport_locally_modified',
              existingId: existingSameId.id,
              existingRevision: existingSameId.revision,
            });
          }
          continue;
        }
        if (detect) {
          const candidates = new Map<string, IndexRow>();
          const extKey = externalKey(record.platform, record.externalId);
          for (const row of [
            ...(byContent.get(fps.content) ?? []),
            ...(byMoves.get(fps.moves) ?? []),
            ...(extKey ? (byExternal.get(extKey) ?? []) : []),
          ]) {
            candidates.set(row.id, row);
          }
          const hits: DuplicateHit[] = [];
          for (const row of candidates.values()) {
            const relation = await this.classifyAgainstIndexRowTx(
              tx,
              scope,
              record,
              fps,
              row,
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
        await this.insertGameTx(tx, scope, record, fps);
        imported.push(record);
        if (detect) {
          indexRow({
            id: record.id,
            revision: record.revision ?? 1,
            moves_fingerprint: fps.moves,
            content_fingerprint: fps.content,
            annotation_fingerprint: fps.annotation,
            initial_fen: record.initialFen,
            platform: record.platform ?? null,
            external_id: record.externalId ?? null,
            raw_pgn_sha256: fps.rawPgnSha256,
          });
        }
      }
      return { imported, skippedIdentical, preservedDivergent, duplicates };
    });
  }

  async detectDuplicates(game: StoredGameRecord): Promise<DuplicateHit[]> {
    return this.scoped(async (tx, scope) => {
      const { record, fps } = await this.prepareRecord(game, scope, tx);
      return this.detectDuplicatesTx(tx, scope, record, fps);
    });
  }

  async count(filter?: GameSearchFilter): Promise<GameLibraryCounts> {
    return this.scoped(async (tx, scope) => {
      const params: SqlValue[] = [scope.workspaceId, scope.generation];
      let gameSql =
        'SELECT COUNT(*) AS c FROM games WHERE workspace_id = ? AND generation = ?';
      if (filter?.folderId !== undefined) {
        gameSql += ' AND folder_id IS ?';
        params.push(filter.folderId);
      }
      const games = await tx.getFirst<{ c: number }>(gameSql, params);
      const folders = await tx.getFirst<{ c: number }>(
        `SELECT COUNT(*) AS c FROM game_folders WHERE workspace_id = ? AND generation = ?`,
        [scope.workspaceId, scope.generation],
      );
      const deleted = await tx.getFirst<{ c: number }>(
        `SELECT COUNT(*) AS c FROM game_deleted_entities WHERE workspace_id = ? AND generation = ?`,
        [scope.workspaceId, scope.generation],
      );
      const annotations = await tx.getFirst<{ c: number }>(
        `SELECT COUNT(*) AS c FROM game_annotations WHERE workspace_id = ? AND generation = ?`,
        [scope.workspaceId, scope.generation],
      );
      return {
        games: Number(games?.c ?? 0),
        folders: Number(folders?.c ?? 0),
        deleted: Number(deleted?.c ?? 0),
        annotations: Number(annotations?.c ?? 0),
      };
    });
  }

  async projectSnapshotV2(options?: {
    includePgn?: boolean;
  }): Promise<GameLibraryProjectionV2> {
    const includePgn = options?.includePgn !== false;
    return this.scoped(async (tx, scope) => {
      const folders = await tx.getAll<FolderRow>(
        `SELECT * FROM game_folders WHERE workspace_id = ? AND generation = ?`,
        [scope.workspaceId, scope.generation],
      );
      const rows = await tx.getAll<
        GameRow & {
          src_raw_pgn: string | null;
          src_raw_pgn_sha256: string | null;
          src_provenance_json: string | null;
        }
      >(
        `SELECT g.*,
                s.raw_pgn AS src_raw_pgn,
                s.raw_pgn_sha256 AS src_raw_pgn_sha256,
                s.provenance_json AS src_provenance_json
         FROM games g
         LEFT JOIN game_sources s
           ON s.workspace_id = g.workspace_id
          AND s.generation = g.generation
          AND s.game_id = g.id
         WHERE g.workspace_id = ? AND g.generation = ?
         ORDER BY g.imported_at, g.id`,
        [scope.workspaceId, scope.generation],
      );
      const annotationRows = await tx.getAll<{
        game_id: string;
        kind: string;
        payload_json: string;
        updated_at: number;
      }>(
        `SELECT game_id, kind, payload_json, updated_at FROM game_annotations
         WHERE workspace_id = ? AND generation = ?
         ORDER BY game_id, kind`,
        [scope.workspaceId, scope.generation],
      );
      const annotationsByGame = new Map<
        string,
        Array<{ kind: string; payload_json: string; updated_at: number }>
      >();
      for (const ann of annotationRows) {
        const list = annotationsByGame.get(ann.game_id);
        const entry = {
          kind: ann.kind,
          payload_json: ann.payload_json,
          updated_at: ann.updated_at,
        };
        if (list) list.push(entry);
        else annotationsByGame.set(ann.game_id, [entry]);
      }
      const deleted = await tx.getAll<{ id: string }>(
        `SELECT id FROM game_deleted_entities WHERE workspace_id = ? AND generation = ?`,
        [scope.workspaceId, scope.generation],
      );
      const projected: StoredGameRecord[] = [];
      for (const row of rows) {
        try {
          if (includePgn && row.src_raw_pgn == null) {
            throw new Error(`source_missing:${row.id}`);
          }
          if (includePgn) {
            const expected = row.src_raw_pgn_sha256;
            if (typeof expected !== 'string' || !expected) {
              throw new Error(`source_digest_missing:${row.id}`);
            }
            const actual = await sha256Hex(row.src_raw_pgn ?? '');
            if (actual !== expected) {
              throw new Error(`source_digest_mismatch:${row.id}`);
            }
          }
          const provenance = includePgn
            ? optionalJson<Provenance>(
                row.src_provenance_json,
                `game_sources.provenance_json:${row.id}`,
              )
            : undefined;
          const record = rowToRecord(
            row,
            includePgn ? (row.src_raw_pgn ?? undefined) : undefined,
            annotationsByGame.get(row.id) ?? [],
            provenance,
          );
          assertProjectedRecordShape(record);
          projected.push(record);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(`projection_incomplete:${row.id}:${reason}`);
        }
      }
      return {
        version: 2 as const,
        folders: folders.map(folderFromRow),
        games: projected,
        syncDeletedIds: deleted.map((d) => d.id),
      };
    });
  }

  async prepareMigrationOperation(
    input: Omit<MigrationOperation, 'createdAt' | 'updatedAt' | 'state'> & {
      state?: MigrationOperation['state'];
    },
  ): Promise<MigrationOperation> {
    // Works even when AsyncStorage writes are refused — SQL journal only.
    if (typeof input.operationId !== 'string' || !input.operationId) {
      throw new Error('migration_operation_id_invalid');
    }
    assertSourceRevision(input.sourceRevision);
    if (!Number.isSafeInteger(input.targetGeneration) || input.targetGeneration < 1) {
      throw new Error('migration_target_generation_invalid');
    }
    assertCounters(input.counters);
    assertDigests(input.digests);
    assertDetail(input.detail);
    if (input.progressCursor !== null && typeof input.progressCursor !== 'string') {
      throw new Error('migration_cursor_invalid');
    }
    const state = input.state ?? 'prepared';
    assertMigrationState(state);
    if (state !== 'prepared') {
      throw new Error(`migration_state_forbidden:new->${state}`);
    }
    return this.db.withTransaction(async (tx) => {
      const control = await this.readBoundControl(tx);
      this.assertOwnerContinuity(control.owner);
      if (input.ownerId !== control.owner) throw new Error('owner_mismatch');
      const active = await this.readActiveGeneration(tx, control.owner);
      if (active === null) throw new Error('generation_unbound');
      if (input.targetGeneration === active) {
        throw new Error('migration_target_generation_active');
      }
      const now = Date.now();
      const op: MigrationOperation = {
        ...input,
        state,
        createdAt: now,
        updatedAt: now,
      };
      const existing = await tx.getFirst<{ operation_id: string }>(
        `SELECT operation_id FROM migration_operations WHERE operation_id = ?`,
        [op.operationId],
      );
      if (existing) throw new Error('migration_operation_exists');
      if (await tx.getFirst(
        'SELECT 1 FROM migration_operations WHERE owner_id=? AND target_generation=?',
        [op.ownerId,op.targetGeneration],
      )) throw new Error('generation_reserved');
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
      return op;
    });
  }

  async getMigrationOperation(
    operationId: string,
  ): Promise<MigrationOperation | null> {
    return this.db.withTransaction(async (tx) => {
      const control = await this.readBoundControl(tx);
      this.assertOwnerContinuity(control.owner);
      const op = await this.loadMigrationTx(tx, operationId);
      if (!op || op.ownerId !== control.owner) return null;
      return op;
    });
  }

  async updateMigrationOperation(
    operationId: string,
    patch: Partial<
      Pick<
        MigrationOperation,
        'state' | 'progressCursor' | 'counters' | 'digests' | 'detail'
      >
    > & { expectedUpdatedAt?: number },
  ): Promise<MigrationOperation | null> {
    if (patch.counters !== undefined) assertCounters(patch.counters);
    if (patch.digests !== undefined) assertDigests(patch.digests);
    assertDetail(patch.detail);
    if (patch.state !== undefined) assertMigrationState(patch.state);
    if (
      patch.progressCursor !== undefined &&
      patch.progressCursor !== null &&
      typeof patch.progressCursor !== 'string'
    ) {
      throw new Error('migration_cursor_invalid');
    }
    return this.db.withTransaction(async (tx) => {
      const control = await this.readBoundControl(tx);
      this.assertOwnerContinuity(control.owner);
      const current = await this.loadMigrationTx(tx, operationId);
      if (!current) return null;
      if (current.ownerId !== control.owner) throw new Error('owner_mismatch');
      if (
        patch.expectedUpdatedAt !== undefined &&
        patch.expectedUpdatedAt !== current.updatedAt
      ) {
        throw new Error('migration_operation_conflict');
      }
      const nextState = patch.state ?? current.state;
      const next: MigrationOperation = {
        ...current,
        state: nextState,
        progressCursor:
          patch.progressCursor !== undefined
            ? patch.progressCursor
            : current.progressCursor,
        counters: patch.counters ?? current.counters,
        digests: patch.digests ?? current.digests,
        detail: patch.detail !== undefined ? patch.detail : current.detail,
      };
      const terminal = current.state === 'published' || current.state === 'aborted';
      if (terminal) {
        if (migrationFingerprint(next) === migrationFingerprint(current)) {
          return current;
        }
        throw new Error(`migration_terminal:${current.state}`);
      }
      if (nextState !== current.state) {
        assertMigrationStateTransition(current.state, nextState);
      }
      if (nextState === 'published' || current.detail?.protocol === '02C') throw new Error('generation_publish_forbidden');
      next.updatedAt = Math.max(Date.now(), current.updatedAt + 1);
      await tx.run(
        `UPDATE migration_operations SET
          state = ?, progress_cursor = ?, counters_json = ?, digests_json = ?,
          updated_at = ?, detail_json = ?
         WHERE operation_id = ? AND updated_at = ?`,
        [
          next.state,
          next.progressCursor,
          JSON.stringify(next.counters),
          JSON.stringify(next.digests),
          next.updatedAt,
          next.detail ? JSON.stringify(next.detail) : null,
          operationId,
          current.updatedAt,
        ],
      );
      this.writeCount += 1;
      return next;
    });
  }

  /** Confirms lot 02B never activates SQLite as the live library backend. */
  async assertNotActivated(): Promise<void> {
    const backend = await readActiveLibraryBackend(this.db);
    if (backend !== 'async_v1') {
      throw new Error('library_backend_activated_prematurely');
    }
  }

  /**
   * Resolves the owner/generation from the SQL control plane on every call.
   * The cached scope is only compared against it, never trusted.
   * An owner change retires this instance until `reattachToBoundOwner`.
   */
  private async resolveScope(tx?: OpeningsSqlDatabase): Promise<GameLibraryScope> {
    this.assertNotRetired();
    const handle = tx ?? this.db;
    const control = await this.readBoundControl(handle);
    this.assertOwnerContinuity(control.owner);
    const active = await this.readActiveGeneration(handle, control.owner);
    if (active === null) throw new Error('generation_unbound');
    const scope = { workspaceId: control.owner, generation: active };
    this.bindScope(scope);
    return scope;
  }

  private async scoped<T>(
    fn: (tx: OpeningsSqlDatabase, scope: GameLibraryScope) => Promise<T>,
  ): Promise<T> {
    return this.db.withTransaction(async (tx) => {
      const scope = await this.resolveScope(tx);
      return fn(tx, scope);
    });
  }

  private assertNotRetired(): void {
    if (this.retired) throw new Error('repository_retired');
  }

  private retire(reason: 'owner_mismatch' | 'owner_pending' = 'owner_mismatch'): never {
    this.retired = true;
    this.scope = null;
    throw new Error(reason);
  }

  private assertOwnerContinuity(owner: string): void {
    this.assertNotRetired();
    if (this.boundOwnerId && this.boundOwnerId !== owner) {
      this.retire('owner_mismatch');
    }
    if (this.scope && this.scope.workspaceId !== owner) {
      this.retire('owner_mismatch');
    }
  }

  private bindScope(scope: GameLibraryScope): void {
    this.generation = scope.generation;
    this.boundOwnerId = scope.workspaceId;
    this.scope = scope;
  }

  private async readBoundControl(
    handle: OpeningsSqlDatabase,
  ): Promise<{ owner: string }> {
    this.assertNotRetired();
    const control = await readControl(handle);
    if (!control) {
      this.scope = null;
      throw new Error('owner_unbound');
    }
    if (control.pending) {
      // Refuse while a switch is pending; do not rebind. Retirement happens
      // when the control owner actually diverges from boundOwnerId.
      this.scope = null;
      throw new Error('owner_pending');
    }
    const epoch = control.epoch ?? 0;
    if (this.epoch !== undefined && this.epoch !== epoch) this.retire();
    this.epoch = epoch;
    if (this.generation !== undefined && await this.readActiveGeneration(handle,control.owner) !== this.generation) this.retire();
    return { owner: control.owner };
  }

  private async readActiveGeneration(
    handle: OpeningsSqlDatabase,
    workspaceId: string,
  ): Promise<number | null> {
    const row = await handle.getFirst<{ value: string }>(
      `SELECT value FROM game_library_meta
       WHERE workspace_id = ? AND generation = ? AND key = ?`,
      [workspaceId, LIBRARY_CONTROL_GENERATION, META_ACTIVE_GENERATION],
    );
    if (!row) return null;
    const n = Number(row.value);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('generation_invalid');
    return n;
  }

  private async upsertLibraryMeta(
    tx: OpeningsSqlDatabase,
    workspaceId: string,
    generation: number,
    key: string,
    value: string,
  ): Promise<void> {
    await tx.run(
      `INSERT INTO game_library_meta (workspace_id, generation, key, value)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(workspace_id, generation, key) DO UPDATE SET value = excluded.value`,
      [workspaceId, generation, key, value],
    );
    this.writeCount += 1;
  }

  private async ensureUnfiledFolderTx(
    tx: OpeningsSqlDatabase,
    workspaceId: string,
    generation: number,
  ): Promise<void> {
    const unfiled = await tx.getFirst<{ id: string }>(
      `SELECT id FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND system_key = 'unfiled'`,
      [workspaceId, generation],
    );
    if (unfiled) return;
    const clash = await tx.getFirst<{ id: string }>(
      `SELECT id FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [workspaceId, generation, UNFILED_GAME_FOLDER_ID],
    );
    if (clash) throw new Error('folder_unfiled_conflict');
    const now = Date.now();
    await tx.run(
      `INSERT INTO game_folders
        (workspace_id, generation, id, name, parent_id, system_key, sort_index, created_at, updated_at, revision)
       VALUES (?, ?, ?, ?, NULL, 'unfiled', 0, ?, ?, 1)`,
      [workspaceId, generation, UNFILED_GAME_FOLDER_ID, 'Non classées', now, now],
    );
    this.writeCount += 1;
  }

  private async findUnfiledFolderIdTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
  ): Promise<string | null> {
    const row = await tx.getFirst<{ id: string }>(
      `SELECT id FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND system_key = 'unfiled'`,
      [scope.workspaceId, scope.generation],
    );
    return row?.id ?? null;
  }

  private async requireUnfiledFolderIdTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
  ): Promise<string> {
    const id = await this.findUnfiledFolderIdTx(tx, scope);
    if (!id) throw new Error('folder_unfiled_missing');
    return id;
  }

  private async getFolderTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    id: string,
  ): Promise<GameLibraryFolder | null> {
    const row = await tx.getFirst<FolderRow>(
      `SELECT * FROM game_folders
       WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
    return row ? folderFromRow(row) : null;
  }

  private async loadGameTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    id: string,
    includePgn: boolean,
  ): Promise<StoredGameRecord | null> {
    const row = await tx.getFirst<GameRow>(
      `SELECT * FROM games WHERE workspace_id = ? AND generation = ? AND id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
    if (!row) return null;
    let rawPgn: string | undefined;
    let provenance: Provenance | undefined;
    if (includePgn) {
      const source = await tx.getFirst<{
        raw_pgn: string;
        raw_pgn_sha256: string;
        provenance_json: string | null;
      }>(
        `SELECT raw_pgn, raw_pgn_sha256, provenance_json FROM game_sources
         WHERE workspace_id = ? AND generation = ? AND game_id = ?`,
        [scope.workspaceId, scope.generation, id],
      );
      if (!source) throw new Error(`source_missing:${id}`);
      if ((await sha256Hex(source.raw_pgn)) !== source.raw_pgn_sha256)
        throw new Error('source_digest_mismatch');
      rawPgn = source.raw_pgn;
      provenance = optionalJson<Provenance>(
        source.provenance_json,
        `game_sources.provenance_json:${id}`,
      );
    }
    const annotations = await tx.getAll<{
      kind: string;
      payload_json: string;
      updated_at: number;
    }>(
      `SELECT kind, payload_json, updated_at FROM game_annotations
       WHERE workspace_id = ? AND generation = ? AND game_id = ?
       ORDER BY kind`,
      [scope.workspaceId, scope.generation, id],
    );
    return rowToRecord(row, rawPgn, annotations, provenance);
  }

  private async queryPage(
    filter: GameSearchFilter,
    page: PageRequest,
    withTextSearch: boolean,
  ): Promise<PageResult<GameListItem>> {
    if (!Number.isFinite(page.limit)) throw new Error('page_limit_invalid');
    const limit = Math.max(1, Math.min(Math.floor(page.limit), 500));
    return this.scoped(async (tx, scope) => {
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
        if (!importedAtRaw || !Number.isFinite(importedAt) || !id) throw Error('page_cursor_invalid');
        where.push('(imported_at < ? OR (imported_at = ? AND id < ?))');
        params.push(importedAt, importedAt, id);
      }

      const sql = `SELECT id, folder_id, display_name, content_fingerprint, moves_fingerprint,
          annotation_fingerprint, headers_json, initial_fen, has_variations,
          imported_at, updated_at, revision, platform, external_id
        FROM games
        WHERE ${where.join(' AND ')}
        ORDER BY imported_at DESC, id DESC
        LIMIT ?`;
      params.push(limit + 1);

      const rows = await tx.getAll<{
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
        headers: requireJson<ImportedGameHeaders>(
          row.headers_json,
          `games.headers_json:${row.id}`,
        ),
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
    });
  }

  /**
   * All lookups go through `tx` — never `this.db` while a transaction is open.
   */
  private async prepareRecord(
    game: StoredGameRecord,
    scope: GameLibraryScope,
    tx: OpeningsSqlDatabase,
    cache?: Map<string, string>,
  ): Promise<{ record: StoredGameRecord; fps: Fingerprints }> {
    if (!game.id) throw new Error('game_id_required');
    let folderId: string;
    if (game.folderId) {
      const cacheKey = `folder:${game.folderId}`;
      const cached = cache?.get(cacheKey);
      if (cached) {
        folderId = cached;
      } else {
        const folder = await this.getFolderTx(tx, scope, game.folderId);
        if (!folder) throw new Error('folder_not_found');
        folderId = folder.id;
        cache?.set(cacheKey, folderId);
      }
    } else {
      const cached = cache?.get('unfiled');
      if (cached) {
        folderId = cached;
      } else {
        folderId = await this.requireUnfiledFolderIdTx(tx, scope);
        cache?.set('unfiled', folderId);
      }
    }
    const resolved: StoredGameRecord = { ...game, folderId };
    const fps = await fingerprintsForGame(resolved);
    const record: StoredGameRecord = {
      ...resolved,
      fingerprint: fps.content,
      revision: game.revision ?? 1,
      updatedAt: game.updatedAt ?? Date.now(),
    };
    return { record, fps };
  }

  private async insertGameTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    game: StoredGameRecord,
    fps: Fingerprints,
  ): Promise<void> {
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
      await this.insertAnnotationTx(tx, scope, game.id, ann);
    }
  }

  private async insertAnnotationTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    gameId: string,
    ann: StoredGameAnnotation,
  ): Promise<void> {
    await tx.run(
      `INSERT INTO game_annotations
        (workspace_id, generation, game_id, kind, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        scope.workspaceId,
        scope.generation,
        gameId,
        ann.kind,
        JSON.stringify(ann.payload ?? null),
        ann.updatedAt,
      ],
    );
    this.writeCount += 1;
  }

  private async insertTombstoneTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    id: string,
    kind: 'game' | 'folder',
  ): Promise<void> {
    await tx.run(
      `INSERT INTO game_deleted_entities
        (workspace_id, generation, id, entity_kind, deleted_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, generation, id) DO UPDATE SET
         entity_kind = excluded.entity_kind, deleted_at = excluded.deleted_at`,
      [scope.workspaceId, scope.generation, id, kind, Date.now()],
    );
    this.writeCount += 1;
  }

  private async findIndexRowByIdTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    id: string,
  ): Promise<IndexRow | null> {
    return tx.getFirst<IndexRow>(
      `SELECT g.id, g.revision, g.moves_fingerprint, g.content_fingerprint,
              g.annotation_fingerprint, g.initial_fen, g.platform, g.external_id,
              s.raw_pgn_sha256
       FROM games g
       LEFT JOIN game_sources s
         ON s.workspace_id = g.workspace_id
        AND s.generation = g.generation
        AND s.game_id = g.id
       WHERE g.workspace_id = ? AND g.generation = ? AND g.id = ?`,
      [scope.workspaceId, scope.generation, id],
    );
  }

  /**
   * Same-id reimport is only "identical" when every fingerprint is present and
   * equal, including the full identity of the stored record. Anything
   * incomplete is treated as divergent (never overwritten, never claimed equal).
   */
  private async isSameIdIdenticalTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    existing: IndexRow,
    fps: Fingerprints,
  ): Promise<boolean> {
    if (!existing.raw_pgn_sha256) return false;
    if (
      existing.content_fingerprint !== fps.content ||
      existing.annotation_fingerprint !== fps.annotation ||
      existing.raw_pgn_sha256 !== fps.rawPgnSha256
    ) {
      return false;
    }
    const stored = await this.loadGameTx(tx, scope, existing.id, true);
    if (!stored) return false;
    const storedFps = await fingerprintsForGame(stored);
    return storedFps.identity === fps.identity;
  }

  private async detectDuplicatesTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    game: StoredGameRecord,
    fps: Fingerprints,
  ): Promise<DuplicateHit[]> {
    const params: SqlValue[] = [
      scope.workspaceId,
      scope.generation,
      fps.content,
      fps.moves,
    ];
    let externalClause = '';
    if (game.platform && game.externalId) {
      externalClause = 'OR (g.platform = ? AND g.external_id = ?)';
      params.push(game.platform, game.externalId);
    }
    const candidates = await tx.getAll<IndexRow>(
      `SELECT g.id, g.revision, g.moves_fingerprint, g.content_fingerprint,
              g.annotation_fingerprint, g.initial_fen, g.platform, g.external_id,
              s.raw_pgn_sha256
       FROM games g
       LEFT JOIN game_sources s
         ON s.workspace_id = g.workspace_id
        AND s.generation = g.generation
        AND s.game_id = g.id
       WHERE g.workspace_id = ? AND g.generation = ?
         AND (g.content_fingerprint = ? OR g.moves_fingerprint = ? ${externalClause})`,
      params,
    );
    const hits: DuplicateHit[] = [];
    for (const row of candidates) {
      if (row.id === game.id) continue;
      const relation = await this.classifyAgainstIndexRowTx(
        tx,
        scope,
        game,
        fps,
        row,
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

  /**
   * Classifies against an index row. When stored identity is absent from the
   * index, loads the full record so identical is never claimed from a subset.
   */
  private async classifyAgainstIndexRowTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    game: StoredGameRecord,
    fps: Fingerprints,
    row: IndexRow,
  ): Promise<ReturnType<typeof classifyDuplicate>> {
    const candidate = {
      moves: fps.moves,
      content: fps.content,
      annotation: fps.annotation,
      rawPgnSha256: fps.rawPgnSha256,
      identity: fps.identity,
      platform: game.platform,
      externalId: game.externalId,
      initialFen: game.initialFen,
    };
    const shallow = classifyDuplicate(candidate, indexRowToFingerprints(row));
    if (shallow === 'identical') return 'identical';
    const maybeSameBody =
      row.content_fingerprint === fps.content &&
      row.annotation_fingerprint === fps.annotation &&
      (row.raw_pgn_sha256 ?? '') === fps.rawPgnSha256;
    const needsIdentity =
      maybeSameBody ||
      shallow === 'reimport_locally_modified' ||
      (Boolean(game.externalId) &&
        game.externalId === row.external_id &&
        Boolean(game.platform) &&
        game.platform === row.platform);
    if (!needsIdentity) return shallow;
    const stored = await this.loadGameTx(tx, scope, row.id, true);
    if (!stored) return shallow === 'distinct' ? 'distinct' : shallow;
    const storedFps = await fingerprintsForGame(stored);
    return classifyDuplicate(candidate, {
      moves: storedFps.moves,
      content: storedFps.content,
      annotation: storedFps.annotation,
      rawPgnSha256: storedFps.rawPgnSha256,
      identity: storedFps.identity,
      platform: stored.platform,
      externalId: stored.externalId,
      initialFen: stored.initialFen,
    });
  }

  /** Throws `folder_cycle` when the folder graph contains a loop. */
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
      const list = children.get(row.parent_id);
      if (list) list.push(row.id);
      else children.set(row.parent_id, [row.id]);
    }
    const visited = new Set<string>();
    const out: string[] = [];
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop()!;
      if (visited.has(id)) throw new Error('folder_cycle');
      visited.add(id);
      out.push(id);
      for (const child of children.get(id) ?? []) stack.push(child);
    }
    return out;
  }

  private async assertFolderMoveAllowedTx(
    tx: OpeningsSqlDatabase,
    scope: GameLibraryScope,
    id: string,
    parentId: string | null,
  ): Promise<void> {
    if (parentId === null) return;
    if (parentId === id) throw new Error('folder_cycle');
    const parent = await this.getFolderTx(tx, scope, parentId);
    if (!parent) throw new Error('folder_parent_missing');
    const descendants = await this.collectDescendantIds(tx, scope, id);
    if (descendants.includes(parentId)) throw new Error('folder_cycle');
    const seen = new Set<string>();
    let cursor: string | null = parentId;
    while (cursor) {
      if (cursor === id || seen.has(cursor)) throw new Error('folder_cycle');
      seen.add(cursor);
      const row: { parent_id: string | null } | null = await tx.getFirst<{
        parent_id: string | null;
      }>(
        `SELECT parent_id FROM game_folders
         WHERE workspace_id = ? AND generation = ? AND id = ?`,
        [scope.workspaceId, scope.generation, cursor],
      );
      cursor = row?.parent_id ?? null;
    }
  }

  private async loadMigrationTx(
    tx: OpeningsSqlDatabase,
    operationId: string,
  ): Promise<MigrationOperation | null> {
    const row = await tx.getFirst<MigrationRow>(
      `SELECT * FROM migration_operations WHERE operation_id = ?`,
      [operationId],
    );
    if (!row) return null;
    const counters = requireJson<unknown>(
      row.counters_json,
      `migration_operations.counters_json:${operationId}`,
    );
    assertCounters(counters);
    const digests = requireJson<unknown>(
      row.digests_json,
      `migration_operations.digests_json:${operationId}`,
    );
    assertDigests(digests);
    assertMigrationState(row.state);
    return {
      operationId: row.operation_id,
      ownerId: row.owner_id,
      sourceRevision: row.source_revision,
      targetGeneration: row.target_generation,
      state: row.state,
      progressCursor: row.progress_cursor,
      counters,
      digests,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      detail: optionalJson<Record<string, unknown>>(
        row.detail_json,
        `migration_operations.detail_json:${operationId}`,
      ),
    };
  }
}

function assertGenerationNumber(generation: number): void {
  if (!Number.isSafeInteger(generation) || generation < 1) {
    throw new Error('generation_invalid');
  }
}

function migrationFingerprint(op: MigrationOperation): string {
  return JSON.stringify([
    op.state,
    op.progressCursor,
    op.counters,
    op.digests,
    op.detail ?? null,
  ]);
}

function indexRowToFingerprints(row: IndexRow) {
  return {
    moves: row.moves_fingerprint,
    content: row.content_fingerprint,
    annotation: row.annotation_fingerprint,
    rawPgnSha256: row.raw_pgn_sha256 ?? '',
    // Identity is never present on the SQL index — callers must deep-load.
    identity: undefined as string | undefined,
    platform: row.platform,
    externalId: row.external_id,
    initialFen: row.initial_fen,
  };
}

function assertProjectedRecordShape(record: StoredGameRecord): void {
  if (!record.id || typeof record.id !== 'string') {
    throw new Error('record_id_invalid');
  }
  if (!record.headers || typeof record.headers !== 'object') {
    throw new Error('headers_shape_invalid');
  }
  if (!Array.isArray(record.moves)) {
    throw new Error('moves_shape_invalid');
  }
  for (const move of record.moves) {
    if (!move || typeof move.san !== 'string' || typeof move.fenAfter !== 'string') {
      throw new Error('moves_shape_invalid');
    }
  }
  if (typeof record.initialFen !== 'string' || !record.initialFen) {
    throw new Error('initial_fen_invalid');
  }
  if (typeof record.hasVariations !== 'boolean') {
    throw new Error('has_variations_invalid');
  }
  if (!record.source || typeof record.source.importedAt !== 'number') {
    throw new Error('source_shape_invalid');
  }
  if (record.analysis !== undefined) {
    assertAnalysisMeta(record.analysis);
  }
  if (record.annotations) {
    if (!Array.isArray(record.annotations)) {
      throw new Error('annotations_shape_invalid');
    }
    for (const ann of record.annotations) {
      if (
        !ann ||
        typeof ann.kind !== 'string' ||
        typeof ann.updatedAt !== 'number'
      ) {
        throw new Error('annotations_shape_invalid');
      }
    }
  }
}

function assertAnalysisMeta(value: GameAnalysisMeta): void {
  if (
    typeof value.hasBeenAnalyzed !== 'boolean' ||
    typeof value.analyzedAt !== 'number' ||
    typeof value.profileId !== 'string'
  ) {
    throw new Error('analysis_shape_invalid');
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
  provenance: Provenance | undefined,
): StoredGameRecord {
  const headers = requireJson<ImportedGameHeaders>(
    row.headers_json,
    `games.headers_json:${row.id}`,
  );
  const moves = requireJson<ImportedChessGame['moves']>(
    row.moves_json,
    `games.moves_json:${row.id}`,
  );
  const analysis = optionalJson<ImportedChessGame['analysis']>(
    row.analysis_meta_json,
    `games.analysis_meta_json:${row.id}`,
  );
  const unknownFields = optionalJson<Record<string, unknown>>(
    row.unknown_fields_json,
    `games.unknown_fields_json:${row.id}`,
  );
  const ann: StoredGameAnnotation[] = annotations.map((a) => ({
    kind: a.kind,
    payload: requireJson<unknown>(
      a.payload_json,
      `game_annotations.payload_json:${row.id}:${a.kind}`,
    ),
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
