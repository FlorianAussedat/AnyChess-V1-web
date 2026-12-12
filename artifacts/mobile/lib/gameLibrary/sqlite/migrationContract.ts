/**
 * Lot 02C migration contract — structures and helpers only.
 * No copy of real user data, no deletion of historical keys, no automatic switch.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Hex } from './fingerprints.ts';
import type { MigrationOperation, MigrationOperationState } from './types.ts';
import type { SqliteGameLibraryRepository } from './SqliteGameLibraryRepository.ts';

export const MIGRATION_CONTRACT_VERSION = 1 as const;

export const UNREADABLE_SOURCE_PREFIX = 'unreadable:';

export function isUnreadableSourceRevision(sourceRevision: string): boolean {
  return sourceRevision.startsWith(UNREADABLE_SOURCE_PREFIX);
}

export type GameLibraryMigrationPlan = {
  contractVersion: typeof MIGRATION_CONTRACT_VERSION;
  ownerId: string;
  /**
   * SHA-256 of the frozen AsyncStorage gameLibrary.v1 document, or
   * `unreadable:<sha256>` when the document could not be read (null source).
   * An empty-string document is a different, readable revision.
   */
  sourceRevision: string;
  targetGeneration: number;
  /** Stable id derived from owner + sourceRevision + targetGeneration. */
  operationId: string;
};

/** Derives a stable operation id — resume-safe, no randomness. */
export async function buildMigrationOperationId(
  ownerId: string,
  sourceRevision: string,
  targetGeneration: number,
): Promise<string> {
  return sha256Hex(
    `game-library-migrate|v${MIGRATION_CONTRACT_VERSION}|${ownerId}|${sourceRevision}|${targetGeneration}`,
  );
}

export async function buildMigrationPlan(input: {
  ownerId: string;
  /** null = source unreadable (distinct from an empty document). */
  sourceDocumentText: string | null;
  targetGeneration: number;
}): Promise<GameLibraryMigrationPlan> {
  const sourceRevision =
    input.sourceDocumentText === null
      ? `${UNREADABLE_SOURCE_PREFIX}${await sha256Hex('anychess.gameLibrary.v1:unreadable')}`
      : await sha256Hex(input.sourceDocumentText);
  const operationId = await buildMigrationOperationId(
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
    digests: isUnreadableSourceRevision(plan.sourceRevision)
      ? {}
      : { sourceDocumentSha256: plan.sourceRevision },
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

/** Allowed journal transitions; terminal states (published, aborted) have none. */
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
    asyncSha256:
      asyncDocumentText == null ? null : await sha256Hex(asyncDocumentText),
    sqlGames: Number(games?.c ?? 0),
    sqlFolders: Number(folders?.c ?? 0),
  };
}

/** How 02C must classify the AsyncStorage source before any copy. */
export type MigrationSourceKind =
  | 'absent'
  | 'empty_valid'
  | 'unreadable'
  | 'corrupt'
  | 'modified_during_copy'
  | 'readable';

export type MigrationSourceClassification = {
  kind: MigrationSourceKind;
  /** Digest when the bytes were readable; null when absent/unreadable. */
  sourceRevision: string | null;
  detail?: string;
};

/**
 * Classifies a frozen source snapshot for 02C.
 * - `absent`: key missing (null document, not an empty string)
 * - `empty_valid`: readable document that parses to an empty valid library
 * - `unreadable`: storage layer failed (caller passes kind hint)
 * - `corrupt`: bytes present but JSON/schema invalid
 * - `readable`: non-empty valid library document
 * - `modified_during_copy`: digest no longer matches the frozen revision
 */
export async function classifyMigrationSource(input: {
  /** null = key absent or storage read failed — use `readFailure` to distinguish. */
  sourceDocumentText: string | null;
  readFailure?: boolean;
  /** When set, a different live digest means the source changed mid-copy. */
  frozenSourceRevision?: string;
  isValidEmptyLibrary?: (doc: unknown) => boolean;
  parseDocument?: (text: string) => unknown;
}): Promise<MigrationSourceClassification> {
  if (input.readFailure) {
    const plan = await buildMigrationPlan({
      ownerId: '_classify_',
      sourceDocumentText: null,
      targetGeneration: 1,
    });
    return {
      kind: 'unreadable',
      sourceRevision: plan.sourceRevision,
      detail: 'storage_read_failed',
    };
  }
  if (input.sourceDocumentText === null) {
    return { kind: 'absent', sourceRevision: null };
  }
  const liveDigest = await sha256Hex(input.sourceDocumentText);
  if (
    input.frozenSourceRevision &&
    !isUnreadableSourceRevision(input.frozenSourceRevision) &&
    liveDigest !== input.frozenSourceRevision
  ) {
    return {
      kind: 'modified_during_copy',
      sourceRevision: liveDigest,
      detail: 'source_digest_changed',
    };
  }
  let parsed: unknown;
  try {
    parsed = (input.parseDocument ?? JSON.parse)(input.sourceDocumentText);
  } catch {
    return {
      kind: 'corrupt',
      sourceRevision: await sha256Hex(input.sourceDocumentText),
      detail: 'json_invalid',
    };
  }
  const emptyOk =
    input.isValidEmptyLibrary?.(parsed) ??
    isDefaultEmptyLibraryDocument(parsed);
  if (emptyOk) {
    return {
      kind: 'empty_valid',
      sourceRevision: await sha256Hex(input.sourceDocumentText),
    };
  }
  if (!isLibraryDocumentShape(parsed)) {
    return {
      kind: 'corrupt',
      sourceRevision: await sha256Hex(input.sourceDocumentText),
      detail: 'schema_invalid',
    };
  }
  return {
    kind: 'readable',
    sourceRevision: await sha256Hex(input.sourceDocumentText),
  };
}

function isDefaultEmptyLibraryDocument(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const record = doc as Record<string, unknown>;
  const games = record.games;
  const folders = record.folders;
  return (
    (record.version === 1 || record.version === 2) &&
    Array.isArray(games) &&
    games.length === 0 &&
    (folders === undefined || (Array.isArray(folders) && folders.length === 0))
  );
}

function isLibraryDocumentShape(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const record = doc as Record<string, unknown>;
  return (
    (record.version === 1 || record.version === 2) &&
    Array.isArray(record.games)
  );
}

/**
 * Single transactional publish decision for 02C (contract only — not executed here).
 * Publication of `active_generation` and the matching journal row must commit together
 * after full validation. Never call `ensureActiveGeneration` without this gate.
 */
export type MigrationPublishDecision = {
  operationId: string;
  ownerId: string;
  targetGeneration: number;
  /** Digests that must match the validated target generation. */
  requiredDigests: {
    sourceDocumentSha256: string;
    targetGenerationSha256: string;
  };
  /** Journal must be in `validating` before publish. */
  expectedJournalState: 'validating';
  /** Authorization forwarded to `ensureActiveGeneration`. */
  authorization: { allowPublish: true; reason: 'migration_02c' };
};

export function buildMigrationPublishDecision(input: {
  operationId: string;
  ownerId: string;
  targetGeneration: number;
  sourceDocumentSha256: string;
  targetGenerationSha256: string;
}): MigrationPublishDecision {
  if (!Number.isSafeInteger(input.targetGeneration) || input.targetGeneration < 1) {
    throw new Error('migration_target_generation_invalid');
  }
  return {
    operationId: input.operationId,
    ownerId: input.ownerId,
    targetGeneration: input.targetGeneration,
    requiredDigests: {
      sourceDocumentSha256: input.sourceDocumentSha256,
      targetGenerationSha256: input.targetGenerationSha256,
    },
    expectedJournalState: 'validating',
    authorization: { allowPublish: true, reason: 'migration_02c' },
  };
}

/**
 * Reminder for 02C implementers: never publish without validation, and never
 * treat unreadable/corrupt/modified sources as an empty valid library.
 */
export function migrationPublishGuards(): string[] {
  return [
    'Refuse publish when source kind is absent/unreadable/corrupt/modified_during_copy unless an explicit product decision says otherwise.',
    'empty_valid is a successful migration of zero games — distinct from absent/unreadable.',
    'ensureActiveGeneration requires allowPublish; call only from the authorized coordinator.',
    'Update migration_operations to published and active_generation in the same SQL transaction.',
    'Historical copy preserves every record — no automatic deduplication.',
  ];
}
