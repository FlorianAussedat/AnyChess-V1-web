import type { DuplicateRelation } from './fingerprints.ts';
import type {
  GameAnalysisMeta,
  GameLibraryFolder,
  ImportedChessGame,
  ImportedGameHeaders,
} from '../types.ts';

export type GameLibraryScope = {
  workspaceId: string;
  generation: number;
};

export type GamePlatform =
  | 'pgn'
  | 'lichess'
  | 'chesscom'
  | 'local'
  | 'unknown';

export type StoredGameAnnotation = {
  kind: string;
  payload: unknown;
  updatedAt: number;
};

export type StoredGameRecord = ImportedChessGame & {
  revision: number;
  platform?: GamePlatform | null;
  externalId?: string | null;
  unknownFields?: Record<string, unknown>;
  annotations?: StoredGameAnnotation[];
};

export type GameListItem = {
  id: string;
  displayName?: string;
  folderId: string | null;
  fingerprint: string;
  movesFingerprint: string;
  annotationFingerprint: string;
  headers: ImportedGameHeaders;
  initialFen: string;
  hasVariations: boolean;
  importedAt: number;
  updatedAt?: number;
  revision: number;
  platform?: GamePlatform | null;
  externalId?: string | null;
  /** Present only when explicitly requested. */
  rawPgn?: string;
};

export type GameSearchFilter = {
  folderId?: string | null;
  query?: string;
  white?: string;
  black?: string;
  result?: string;
  platform?: GamePlatform;
  includeDeleted?: boolean;
};

export type PageRequest = {
  limit: number;
  /** Cursor = last (importedAt, id) pair as `${importedAt}:${id}` */
  cursor?: string | null;
};

export type PageResult<T> = {
  items: T[];
  nextCursor: string | null;
  total?: number;
};

export type DuplicateHit = {
  relation: DuplicateRelation;
  existingId: string;
  existingRevision: number;
};

export type BatchImportResult = {
  imported: StoredGameRecord[];
  skippedIdentical: number;
  preservedDivergent: number;
  duplicates: DuplicateHit[];
};

export type GameLibraryCounts = {
  games: number;
  folders: number;
  deleted: number;
  annotations: number;
};

export type MigrationOperationState =
  | 'prepared'
  | 'copying'
  | 'validating'
  | 'published'
  | 'failed'
  | 'aborted';

/**
 * 02C journal shape — structures only in 02B.
 * Must work even when AsyncStorage writes are refused.
 */
export type MigrationOperation = {
  operationId: string;
  ownerId: string;
  sourceRevision: string;
  targetGeneration: number;
  state: MigrationOperationState;
  progressCursor: string | null;
  counters: {
    foldersCopied: number;
    gamesCopied: number;
    sourcesCopied: number;
    annotationsCopied: number;
    deletedCopied: number;
    bytesCopied: number;
  };
  digests: {
    sourceDocumentSha256?: string;
    targetGenerationSha256?: string;
    lastBatchSha256?: string;
  };
  createdAt: number;
  updatedAt: number;
  detail?: Record<string, unknown>;
};

export type GameLibraryProjectionV2 = {
  version: 2;
  folders: GameLibraryFolder[];
  /** Full stored records — annotations, analysis, provenance and history included. */
  games: StoredGameRecord[];
  syncDeletedIds?: string[];
};

export type LibraryBackend = 'async_v1' | 'sqlite_v1';

export type { GameAnalysisMeta };
