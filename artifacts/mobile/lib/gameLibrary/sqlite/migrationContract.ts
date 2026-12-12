/**
 * Lot 02C migration contract — structures and helpers only.
 * No copy of real user data, no deletion of historical keys, no automatic switch.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Hex } from './fingerprints.ts';
import type { MigrationOperation, MigrationOperationState } from './types.ts';
import type { SqliteGameLibraryRepository } from './SqliteGameLibraryRepository.ts';

export const MIGRATION_CONTRACT_VERSION = 1 as const;

export type GameLibraryMigrationPlan = {
  contractVersion: typeof MIGRATION_CONTRACT_VERSION;
  ownerId: string;
  /** SHA-256 of the frozen AsyncStorage gameLibrary.v1 document (or empty if unreadable). */
  sourceRevision: string;
  targetGeneration: number;
  /** Stable id derived from owner + sourceRevision + targetGeneration. */
  operationId: string;
};

/** Derives a stable operation id — resume-safe, no randomness. */
export function buildMigrationOperationId(
  ownerId: string,
  sourceRevision: string,
  targetGeneration: number,
): string {
  return sha256Hex(
    `game-library-migrate|v${MIGRATION_CONTRACT_VERSION}|${ownerId}|${sourceRevision}|${targetGeneration}`,
  );
}

export function buildMigrationPlan(input: {
  ownerId: string;
  sourceDocumentText: string | null;
  targetGeneration: number;
}): GameLibraryMigrationPlan {
  const sourceRevision = sha256Hex(input.sourceDocumentText ?? '');
  const operationId = buildMigrationOperationId(
    input.ownerId,
    sourceRevision,
    input.targetGeneration,
  );
  return {
    contractVersion: MIGRATION_CONTRACT_VERSION,
    ownerId: input.ownerId,
    sourceRevision,
    targetGeneration: input.targetGeneration,
    operationId,
  };
}

export function emptyMigrationCounters(): MigrationOperation['counters'] {
  return {
    foldersCopied: 0,
    gamesCopied: 0,
    sourcesCopied: 0,
    annotationsCopied: 0,
    deletedCopied: 0,
    bytesCopied: 0,
  };
}

/**
 * Prepares a durable SQL journal entry without reading or copying library rows
 * into a live generation, and without writing AsyncStorage.
 */
export async function prepareMigrationJournal(
  repo: SqliteGameLibraryRepository,
  plan: GameLibraryMigrationPlan,
): Promise<MigrationOperation> {
  const existing = await repo.getMigrationOperation(plan.operationId);
  if (existing) return existing;
  return repo.prepareMigrationOperation({
    operationId: plan.operationId,
    ownerId: plan.ownerId,
    sourceRevision: plan.sourceRevision,
    targetGeneration: plan.targetGeneration,
    progressCursor: null,
    counters: emptyMigrationCounters(),
    digests: {
      sourceDocumentSha256: plan.sourceRevision,
    },
    detail: {
      contractVersion: MIGRATION_CONTRACT_VERSION,
      note: '02B preparation only — no data copy',
    },
  });
}

export async function resumeMigrationJournal(
  repo: SqliteGameLibraryRepository,
  operationId: string,
): Promise<MigrationOperation | null> {
  return repo.getMigrationOperation(operationId);
}

export function assertMigrationStateTransition(
  from: MigrationOperationState,
  to: MigrationOperationState,
): void {
  const allowed: Record<MigrationOperationState, MigrationOperationState[]> = {
    prepared: ['copying', 'aborted', 'failed'],
    copying: ['validating', 'copying', 'failed', 'aborted'],
    validating: ['published', 'failed', 'aborted', 'copying'],
    published: [],
    failed: ['prepared', 'aborted'],
    aborted: [],
  };
  if (!allowed[from].includes(to)) {
    throw new Error(`migration_state_forbidden:${from}->${to}`);
  }
}

/**
 * Inventory-only helper for 02C: compare AsyncStorage document size to SQL
 * generation counters without transferring data.
 */
export async function compareInventoryHints(
  db: OpeningsSqlDatabase,
  workspaceId: string,
  generation: number,
  asyncDocumentText: string | null,
): Promise<{
  asyncBytes: number;
  asyncSha256: string | null;
  sqlGames: number;
  sqlFolders: number;
}> {
  const games = await db.getFirst<{ c: number }>(
    `SELECT COUNT(*) AS c FROM games WHERE workspace_id = ? AND generation = ?`,
    [workspaceId, generation],
  );
  const folders = await db.getFirst<{ c: number }>(
    `SELECT COUNT(*) AS c FROM game_folders WHERE workspace_id = ? AND generation = ?`,
    [workspaceId, generation],
  );
  return {
    asyncBytes: asyncDocumentText?.length ?? 0,
    asyncSha256: asyncDocumentText == null ? null : sha256Hex(asyncDocumentText),
    sqlGames: Number(games?.c ?? 0),
    sqlFolders: Number(folders?.c ?? 0),
  };
}
