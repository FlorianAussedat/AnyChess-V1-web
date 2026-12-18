/**
 * Lot 13C bis import follow-up — verified persist + copyable diagnostic.
 * Confirms games only after a cold re-read of storage (not cache baseline).
 * Partial re-read (some ids missing) is never treated as full success.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { usesSharedStorage } from '../storage/sharedDocuments.ts';
import { localStorageErrorMessageKey } from '../storage/localStorageErrors.ts';
import { CloudOperationError } from '../cloud/diagnostics.ts';
import {
  GAME_LIBRARY_STORAGE_KEY,
  GameLibraryStore,
} from './GameLibraryStore.ts';
import { importPgnGames } from './importPgnGames.ts';
import type { ImportPgnResult, ImportedChessGame } from './types.ts';
import { UNFILED_GAME_FOLDER_ID } from './unfiledFolder.ts';

export type ImportPipelineSource =
  | 'pgn-file'
  | 'pgn-paste'
  | 'chesscom'
  | 'lichess'
  | 'unknown';

export type ImportPipelineStep =
  | 'receive'
  | 'parse'
  | 'dedupe'
  | 'persist'
  | 'reread'
  | 'navigate'
  | 'done';

export type ImportPipelineReport = {
  source: ImportPipelineSource;
  received: number;
  valid: number;
  duplicates: number;
  invalid: number;
  /** Ids expected from the persist attempt (pre-reread). */
  expectedSaved: number;
  /** Ids confirmed present after cold re-read. */
  saved: number;
  rereadOk: boolean;
  ids: string[];
  /** Ids returned by persist but missing after cold re-read. */
  missingIds?: string[];
  navigation?: string;
  failedStep?: ImportPipelineStep;
  errorKind?: string;
  /** Technical message — never secrets / tokens. */
  errorMessage?: string;
  storageBackend?: string;
  storageKey?: string;
};

/** Actual Preview/runtime path for the game library document. */
export function describeGameLibraryStorageBackend(): string {
  // OpeningsCorpusKeyValueStorage only routes corpus keys to SQLite;
  // gameLibrary is syncable → shared AsyncStorage document pool.
  const shared = usesSharedStorage(GAME_LIBRARY_STORAGE_KEY);
  if (shared) {
    return 'defaultKeyValueStorage→OpeningsCorpusKeyValueStorage(pass-through non-corpus)→AsyncStorage(sharedDocuments pool)';
  }
  return 'defaultKeyValueStorage→OpeningsCorpusKeyValueStorage(pass-through)→AsyncStorage(direct)';
}

export function formatImportPipelineReport(report: ImportPipelineReport): string {
  const stepLabel = (step: ImportPipelineStep | undefined) => {
    if (!step || step === 'done') return '(none)';
    if (step === 'persist') return 'persist (write failed)';
    if (step === 'reread') return 'reread (cold verify failed)';
    if (step === 'navigate') return 'navigate (route after save failed)';
    return step;
  };
  const lines = [
    'AnyChess import diagnostic',
    `source=${report.source}`,
    `received=${report.received}`,
    `valid=${report.valid}`,
    `duplicates=${report.duplicates}`,
    `invalid=${report.invalid}`,
    `expectedSaved=${report.expectedSaved}`,
    `saved=${report.saved}`,
    `rereadOk=${report.rereadOk ? 'yes' : 'no'}`,
    `ids=${report.ids.length ? report.ids.join(',') : '(none)'}`,
    `missingIds=${
      report.missingIds && report.missingIds.length
        ? report.missingIds.join(',')
        : '(none)'
    }`,
    `navigation=${report.navigation ?? '(none)'}`,
    `failedStep=${stepLabel(report.failedStep)}`,
    `errorKind=${report.errorKind ?? '(none)'}`,
    `errorMessage=${sanitizeTechMessage(report.errorMessage) ?? '(none)'}`,
    `storageBackend=${report.storageBackend ?? describeGameLibraryStorageBackend()}`,
    `storageKey=${report.storageKey ?? GAME_LIBRARY_STORAGE_KEY}`,
    `unfiledFolder=${UNFILED_GAME_FOLDER_ID}`,
  ];
  return lines.join('\n');
}

function sanitizeTechMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  return message
    .replace(/eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[redacted-jwt]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 400);
}

export function classifyImportPersistError(error: unknown): {
  kind: string;
  message: string;
  messageKey: ReturnType<typeof localStorageErrorMessageKey>;
} {
  const messageKey = localStorageErrorMessageKey(error);
  if (error instanceof CloudOperationError) {
    return {
      kind: error.kind,
      message: sanitizeTechMessage(error.message) ?? error.kind,
      messageKey,
    };
  }
  if (error instanceof Error) {
    return {
      kind: /^[a-z_]+$/.test(error.message) ? error.message : 'local_storage',
      message: sanitizeTechMessage(error.message) ?? 'Error',
      messageKey,
    };
  }
  return { kind: 'local_storage', message: 'unknown', messageKey };
}

export type VerifiedImportOutcome = {
  result: ImportPgnResult;
  verifiedIds: string[];
  /** Fingerprint → existing library game (duplicates only). */
  existingByFingerprint: Map<string, ImportedChessGame>;
  report: ImportPipelineReport;
};

function attachImportReport(
  error: unknown,
  report: ImportPipelineReport,
): Error & { importReport: ImportPipelineReport } {
  const err =
    error instanceof Error ? error : new Error(report.errorMessage ?? 'import_failed');
  return Object.assign(err, { importReport: report });
}

/**
 * Cold verify after persist. Prefer per-id `getGame` when a full snapshot is
 * refused (published SQLite page budget). KV path still uses getSnapshot.
 */
export async function coldVerifyImportedGames(
  store: GameLibraryStore,
  expectedIds: readonly string[],
): Promise<{
  verifiedIds: string[];
  missingIds: string[];
  existingByFingerprint: Map<string, ImportedChessGame>;
  storageBackend: string;
}> {
  const existingByFingerprint = new Map<string, ImportedChessGame>();
  const sqliteBackend = store.isPublishedSqlite
    ? 'sqlite_v1→publishedStore(workspace port)'
    : describeGameLibraryStorageBackend();

  if (store.isPublishedSqlite) {
    // Always verify by id on published SQLite — avoids false success from a
    // stale in-memory projection and survives library_page_required.
    const verifiedIds: string[] = [];
    for (const id of expectedIds) {
      const game = await store.getGame(id);
      if (game) {
        verifiedIds.push(id);
        if (game.fingerprint) existingByFingerprint.set(game.fingerprint, game);
      }
    }
    // Include duplicates already in the library for open-existing UX.
    try {
      const snap = await store.getSnapshot();
      for (const game of snap.games) {
        if (game.fingerprint) existingByFingerprint.set(game.fingerprint, game);
      }
    } catch {
      // Page budget — fingerprint map may be incomplete; ids above are enough.
    }
    return {
      verifiedIds,
      missingIds: expectedIds.filter((id) => !verifiedIds.includes(id)),
      existingByFingerprint,
      storageBackend: sqliteBackend,
    };
  }

  const confirmed = await store.getSnapshot();
  const verifiedIds = expectedIds.filter((id) =>
    confirmed.games.some((g) => g.id === id),
  );
  for (const game of confirmed.games) {
    if (game.fingerprint) existingByFingerprint.set(game.fingerprint, game);
  }
  return {
    verifiedIds,
    missingIds: expectedIds.filter((id) => !verifiedIds.includes(id)),
    existingByFingerprint,
    storageBackend: sqliteBackend,
  };
}

/**
 * Persist PGN then cold-reread storage. Never treat in-memory cache as proof.
 * Partial recovery (some but not all persisted ids) throws as reread failure.
 */
export async function persistPgnImportVerified(input: {
  store: GameLibraryStore;
  pgnText: string;
  fileName?: string;
  displayNames?: Record<number, string>;
  source?: ImportPipelineSource;
  receivedCount?: number;
}): Promise<VerifiedImportOutcome> {
  const source = input.source ?? 'unknown';
  const received = input.receivedCount ?? 1;
  const baseReport: ImportPipelineReport = {
    source,
    received,
    valid: 0,
    duplicates: 0,
    invalid: 0,
    expectedSaved: 0,
    saved: 0,
    rereadOk: false,
    ids: [],
    storageBackend: describeGameLibraryStorageBackend(),
    storageKey: GAME_LIBRARY_STORAGE_KEY,
  };

  let result: ImportPgnResult;
  try {
    result = await input.store.importPgnText(input.pgnText, input.fileName, {
      displayNames: input.displayNames,
    });
  } catch (error) {
    const classified = classifyImportPersistError(error);
    throw attachImportReport(error, {
      ...baseReport,
      failedStep: 'persist',
      errorKind: classified.kind,
      errorMessage: classified.message,
    });
  }

  const expectedIds = result.imported.map((g) => g.id);
  const expectedSaved = expectedIds.length;

  input.store.discardCachedSnapshot();
  let verifiedIds: string[];
  let missingIds: string[];
  let existingByFingerprint: Map<string, ImportedChessGame>;
  let storageBackend = baseReport.storageBackend ?? describeGameLibraryStorageBackend();
  try {
    const verified = await coldVerifyImportedGames(input.store, expectedIds);
    verifiedIds = verified.verifiedIds;
    missingIds = verified.missingIds;
    existingByFingerprint = verified.existingByFingerprint;
    storageBackend = verified.storageBackend;
  } catch (error) {
    const classified = classifyImportPersistError(error);
    throw attachImportReport(error, {
      ...baseReport,
      valid: result.imported.length + result.skippedDuplicates + result.skippedInvalid,
      duplicates: result.skippedDuplicates,
      invalid: result.skippedInvalid,
      expectedSaved,
      failedStep: 'reread',
      errorKind: classified.kind,
      errorMessage: classified.message,
      missingIds: expectedIds,
    });
  }

  const report: ImportPipelineReport = {
    ...baseReport,
    valid: result.imported.length + result.skippedDuplicates,
    duplicates: result.skippedDuplicates,
    invalid: result.skippedInvalid,
    expectedSaved,
    saved: verifiedIds.length,
    rereadOk: missingIds.length === 0,
    ids: verifiedIds,
    missingIds,
    storageBackend,
  };

  // Full miss OR partial miss — never present incomplete persistence as success.
  if (expectedSaved > 0 && missingIds.length > 0) {
    const partial = verifiedIds.length > 0;
    throw attachImportReport(new Error(partial ? 'reread_partial' : 'reread_mismatch'), {
      ...report,
      failedStep: 'reread',
      errorKind: partial ? 'reread_partial' : 'reread_mismatch',
      errorMessage: partial
        ? `Partial re-read: ${verifiedIds.length}/${expectedSaved} ids present; missing ${missingIds.length}`
        : 'Persisted ids missing after cold re-read',
    });
  }

  return { result, verifiedIds, existingByFingerprint, report };
}

/** Dry-run fingerprints for duplicate open-existing without writing. */
export function dryRunFingerprints(pgnChunks: readonly string[]): string[] {
  const out: string[] = [];
  for (const chunk of pgnChunks) {
    const dry = importPgnGames(chunk);
    const fp = dry.imported[0]?.fingerprint;
    if (fp) out.push(fp);
  }
  return out;
}

/** Test helper: storage that fails on write for the game library key. */
export function createFailingKeyValueStorage(
  inner: KeyValueStorage,
  options?: { failOnWrite?: boolean; failMessage?: string },
): KeyValueStorage {
  const failOnWrite = options?.failOnWrite !== false;
  const failMessage = options?.failMessage ?? 'local_quota';
  return {
    getItem: (key) => inner.getItem(key),
    setItem: async (key, value) => {
      if (failOnWrite && key === GAME_LIBRARY_STORAGE_KEY) {
        throw new Error(failMessage);
      }
      await inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
    updateItem: inner.updateItem
      ? async (key, updater) => {
          if (failOnWrite && key === GAME_LIBRARY_STORAGE_KEY) {
            throw new Error(failMessage);
          }
          await inner.updateItem!(key, updater);
        }
      : undefined,
    getAllKeys: inner.getAllKeys?.bind(inner),
    multiRemove: inner.multiRemove?.bind(inner),
  };
}

/**
 * Storage that writes successfully once, then drops a subset of games on the
 * next getItem (simulates partial durable recovery / torn write).
 */
export function createPartialRereadKeyValueStorage(
  inner: KeyValueStorage,
  options: { keepImportedCount: number },
): KeyValueStorage {
  let writeCount = 0;
  return {
    getItem: async (key) => {
      const raw = await inner.getItem(key);
      if (key !== GAME_LIBRARY_STORAGE_KEY || raw == null || writeCount === 0) {
        return raw;
      }
      try {
        const snap = JSON.parse(raw) as {
          version: number;
          folders: unknown[];
          games: { id: string }[];
          syncDeletedIds?: string[];
        };
        // Drop newer imports: keep only the last N games (0 = empty).
        // Note: Array#slice(-0) === slice(0) (full array) — handle 0 explicitly.
        const keep = Math.max(0, options.keepImportedCount);
        const games = keep === 0 ? [] : snap.games.slice(-keep);
        return JSON.stringify({ ...snap, games });
      } catch {
        return raw;
      }
    },
    setItem: async (key, value) => {
      if (key === GAME_LIBRARY_STORAGE_KEY) writeCount += 1;
      await inner.setItem(key, value);
    },
    removeItem: (key) => inner.removeItem(key),
    updateItem: inner.updateItem
      ? async (key, updater) => {
          await inner.updateItem!(key, (live) => {
            const next = updater(live);
            if (key === GAME_LIBRARY_STORAGE_KEY && next != null) writeCount += 1;
            return next;
          });
        }
      : undefined,
    getAllKeys: inner.getAllKeys?.bind(inner),
    multiRemove: inner.multiRemove?.bind(inner),
  };
}
