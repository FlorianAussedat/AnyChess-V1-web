/**
 * Lot 13C bis import follow-up — verified persist + copyable diagnostic.
 * Confirms games only after a cold re-read of storage (not cache baseline).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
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
  saved: number;
  rereadOk: boolean;
  ids: string[];
  navigation?: string;
  failedStep?: ImportPipelineStep;
  errorKind?: string;
  /** Technical message — never secrets / tokens. */
  errorMessage?: string;
  storageBackend?: string;
};

export function formatImportPipelineReport(report: ImportPipelineReport): string {
  const lines = [
    'AnyChess import diagnostic',
    `source=${report.source}`,
    `received=${report.received}`,
    `valid=${report.valid}`,
    `duplicates=${report.duplicates}`,
    `invalid=${report.invalid}`,
    `saved=${report.saved}`,
    `rereadOk=${report.rereadOk ? 'yes' : 'no'}`,
    `ids=${report.ids.length ? report.ids.join(',') : '(none)'}`,
    `navigation=${report.navigation ?? '(none)'}`,
    `failedStep=${report.failedStep ?? '(none)'}`,
    `errorKind=${report.errorKind ?? '(none)'}`,
    `errorMessage=${sanitizeTechMessage(report.errorMessage) ?? '(none)'}`,
    `storageBackend=${report.storageBackend ?? 'defaultKeyValueStorage→AsyncStorage(shared)'}`,
    `unfiledFolder=${UNFILED_GAME_FOLDER_ID}`,
  ];
  return lines.join('\n');
}

function sanitizeTechMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  // Strip anything that looks like a bearer/jwt/anon key fragment.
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

/**
 * Persist PGN then cold-reread storage. Never treat in-memory cache as proof.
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
    saved: 0,
    rereadOk: false,
    ids: [],
    storageBackend: 'defaultKeyValueStorage→AsyncStorage(shared)',
  };

  let result: ImportPgnResult;
  try {
    result = await input.store.importPgnText(input.pgnText, input.fileName, {
      displayNames: input.displayNames,
    });
  } catch (error) {
    const classified = classifyImportPersistError(error);
    throw Object.assign(error instanceof Error ? error : new Error(classified.message), {
      importReport: {
        ...baseReport,
        failedStep: 'persist' as const,
        errorKind: classified.kind,
        errorMessage: classified.message,
      } satisfies ImportPipelineReport,
    });
  }

  input.store.discardCachedSnapshot();
  let confirmed;
  try {
    confirmed = await input.store.getSnapshot();
  } catch (error) {
    const classified = classifyImportPersistError(error);
    throw Object.assign(error instanceof Error ? error : new Error(classified.message), {
      importReport: {
        ...baseReport,
        valid: result.imported.length + result.skippedDuplicates + result.skippedInvalid,
        duplicates: result.skippedDuplicates,
        invalid: result.skippedInvalid,
        failedStep: 'reread' as const,
        errorKind: classified.kind,
        errorMessage: classified.message,
      } satisfies ImportPipelineReport,
    });
  }

  const verifiedIds = result.imported
    .map((g) => g.id)
    .filter((id) => confirmed.games.some((g) => g.id === id));

  const existingByFingerprint = new Map<string, ImportedChessGame>();
  for (const game of confirmed.games) {
    if (game.fingerprint) existingByFingerprint.set(game.fingerprint, game);
  }

  const report: ImportPipelineReport = {
    ...baseReport,
    valid: result.imported.length + result.skippedDuplicates,
    duplicates: result.skippedDuplicates,
    invalid: result.skippedInvalid,
    saved: verifiedIds.length,
    rereadOk: verifiedIds.length === result.imported.length,
    ids: verifiedIds,
    failedStep:
      result.imported.length > 0 && verifiedIds.length === 0
        ? 'reread'
        : undefined,
    errorKind:
      result.imported.length > 0 && verifiedIds.length === 0
        ? 'reread_mismatch'
        : undefined,
    errorMessage:
      result.imported.length > 0 && verifiedIds.length === 0
        ? 'Persisted ids missing after cold re-read'
        : undefined,
  };

  if (result.imported.length > 0 && verifiedIds.length === 0) {
    const err = new Error('reread_mismatch');
    throw Object.assign(err, { importReport: report });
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

/** Test helper: storage that fails on write after N successful updates. */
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
