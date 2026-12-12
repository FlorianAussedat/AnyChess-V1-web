/**
 * Storage interface for the personal game library.
 * Lot 02B implements the SQLite destination; GameLibraryStore stays on AsyncStorage.
 */
import type {
  BatchImportResult,
  DuplicateHit,
  GameLibraryCounts,
  GameLibraryScope,
  GameListItem,
  GameSearchFilter,
  LibraryBackend,
  MigrationOperation,
  PageRequest,
  PageResult,
  StoredGameRecord,
} from './types.ts';
import type { GameLibraryFolder } from '../types.ts';

export type GameLibraryRepository = {
  readonly backend: LibraryBackend;

  /** Resolves owner + active generation from the SQL control plane (never defaults to guest). */
  getScope(): Promise<GameLibraryScope>;
  /** Binds the active generation of the current control owner without overwriting an existing one. */
  ensureGeneration(): Promise<GameLibraryScope>;
  /**
   * Explicit, deliberate move of the active generation (02C publish step / tests).
   * Requires `{ allowPublish: true, reason }` — accidental publish is forbidden.
   */
  ensureActiveGeneration(
    generation: number,
    authorization?: {
      allowPublish: true;
      reason: 'test' | 'migration_02c';
    },
  ): Promise<GameLibraryScope>;
  /** Records a target generation without changing the active one. */
  prepareGeneration(targetGeneration: number): Promise<GameLibraryScope>;
  /** Drops the cached scope hint (account switch). Does not clear retirement. */
  invalidateScope(): void;
  /**
   * Controlled re-bind after an account switch. Only way to reuse a retired instance.
   */
  reattachToBoundOwner(): Promise<GameLibraryScope>;

  createFolder(
    name: string,
    parentId?: string | null,
    options?: { systemKey?: 'unfiled'; id?: string },
  ): Promise<GameLibraryFolder>;
  updateFolder(
    id: string,
    patch: { name?: string; parentId?: string | null },
  ): Promise<GameLibraryFolder | null>;
  listFolders(parentId?: string | null): Promise<GameLibraryFolder[]>;
  getFolder(id: string): Promise<GameLibraryFolder | null>;

  createGame(game: StoredGameRecord): Promise<StoredGameRecord>;
  updateGame(
    id: string,
    patch: Partial<StoredGameRecord>,
  ): Promise<StoredGameRecord | null>;
  getGame(id: string, options?: { includePgn?: boolean }): Promise<StoredGameRecord | null>;
  listGamesPage(
    filter: GameSearchFilter,
    page: PageRequest,
  ): Promise<PageResult<GameListItem>>;
  search(
    filter: GameSearchFilter,
    page: PageRequest,
  ): Promise<PageResult<GameListItem>>;
  moveGame(gameId: string, folderId: string | null): Promise<StoredGameRecord | null>;
  deleteGame(id: string): Promise<boolean>;
  deleteFolder(
    id: string,
    options?: { deleteContents?: boolean },
  ): Promise<boolean>;

  batchImport(
    games: StoredGameRecord[],
    options?: { detectDuplicates?: boolean },
  ): Promise<BatchImportResult>;
  detectDuplicates(game: StoredGameRecord): Promise<DuplicateHit[]>;
  count(filter?: GameSearchFilter): Promise<GameLibraryCounts>;

  /** Projection for historical backup/sync contracts — does not activate SQLite. */
  projectSnapshotV2(options?: {
    includePgn?: boolean;
  }): Promise<import('./types.ts').GameLibraryProjectionV2>;

  /** 02C journal helpers (structures only). */
  prepareMigrationOperation(
    input: Omit<MigrationOperation, 'createdAt' | 'updatedAt' | 'state'> & {
      state?: MigrationOperation['state'];
    },
  ): Promise<MigrationOperation>;
  getMigrationOperation(operationId: string): Promise<MigrationOperation | null>;
  updateMigrationOperation(
    operationId: string,
    patch: Partial<
      Pick<
        MigrationOperation,
        'state' | 'progressCursor' | 'counters' | 'digests' | 'detail'
      >
    > & { expectedUpdatedAt?: number },
  ): Promise<MigrationOperation | null>;
};
