/**
 * Persist one finished puzzle attempt in a single storage transaction.
 * History, recent ids, streak, record, and the attempt ledger move together.
 * Retrying the same attempt id does not apply the result twice.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { parseStoredJson, quarantineCorruptValue } from '../storage/safeParse.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { stampMapValue, type ScoreDoc } from '../records/scoreDocument.ts';
import { MAX_HISTORY_RECORDS, MAX_RECENT_PUZZLE_IDS } from './PuzzleHistoryStorage.ts';
import { applyStreakResult, emptyStreakState, type PuzzleStreakState } from './PuzzleStreakStore.ts';
import type { PuzzleHistoryRecord } from './types.ts';

const MAX_ATTEMPT_IDS = 200;

export interface PuzzleAttemptCommit {
  attemptId: string;
  recentId?: string | null;
  history?: PuzzleHistoryRecord | null;
  streak?: { bandId: string; solved: boolean } | null;
  /** Last attempt id confirmed before this one. Omit to skip the order check. */
  expectedPreviousAttemptId?: string | null;
}

export interface PuzzleAttemptCommitResult {
  applied: boolean;
  streak: { current: number; best: number } | null;
}

interface AttemptLedger {
  lastAttemptId: string | null;
  attemptIds: string[];
}

type CorruptNote = {
  key: string;
  raw: string;
  reason: 'invalid_json' | 'validation_failed';
};

function validateRecentIds(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((x): x is string => typeof x === 'string');
}

function validateHistory(parsed: unknown): PuzzleHistoryRecord[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed as PuzzleHistoryRecord[];
}

function validateLedger(parsed: unknown): AttemptLedger | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const value = parsed as Partial<AttemptLedger>;
  const attemptIds = Array.isArray(value.attemptIds)
    ? value.attemptIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
  const lastAttemptId = typeof value.lastAttemptId === 'string' && value.lastAttemptId
    ? value.lastAttemptId
    : (attemptIds[0] ?? null);
  return { lastAttemptId, attemptIds };
}

function readStreakDoc(raw: string | null): ScoreDoc {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as ScoreDoc;
  } catch {
    return {};
  }
}

function validateStreakState(parsed: unknown): PuzzleStreakState {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return emptyStreakState();
  const value = parsed as Partial<PuzzleStreakState>;
  return {
    currentByBand:
      value.currentByBand && typeof value.currentByBand === 'object' && !Array.isArray(value.currentByBand)
        ? { ...value.currentByBand }
        : {},
    bestByBand:
      value.bestByBand && typeof value.bestByBand === 'object' && !Array.isArray(value.bestByBand)
        ? { ...value.bestByBand }
        : {},
  };
}

function streakOf(doc: ScoreDoc, bandId: string | undefined): { current: number; best: number } | null {
  if (!bandId) return null;
  const snap = validateStreakState(doc);
  return {
    current: snap.currentByBand[bandId] ?? 0,
    best: snap.bestByBand[bandId] ?? 0,
  };
}

export function newPuzzleAttemptId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID();
  return `attempt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export class PuzzleAttemptStore {
  private readonly storage: KeyValueStorage;
  private chain: Promise<void> = Promise.resolve();

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  private bound(): KeyValueStorage {
    return captureOperationStorage(this.storage);
  }

  async getLastAttemptId(): Promise<string | null> {
    const storage = this.bound();
    const raw = await storage.getItem(StorageKeys.puzzleAttempts.key);
    const parsed = parseStoredJson(raw, { lastAttemptId: null, attemptIds: [] } as AttemptLedger, validateLedger);
    return parsed.value.lastAttemptId;
  }

  commit(attempt: PuzzleAttemptCommit): Promise<PuzzleAttemptCommitResult> {
    const run = this.chain.then(() => this.commitNow(attempt));
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async commitNow(attempt: PuzzleAttemptCommit): Promise<PuzzleAttemptCommitResult> {
    if (!attempt.attemptId) throw new Error('puzzle_attempt_id_required');
    const storage = this.bound();

    const keys = [
      StorageKeys.puzzleAttempts.key,
      StorageKeys.puzzleRecent.key,
      StorageKeys.puzzleHistory.key,
      StorageKeys.puzzleStreaks.key,
    ];
    const corrupt: CorruptNote[] = [];
    let result: PuzzleAttemptCommitResult = { applied: false, streak: null };

    const apply = (current: Readonly<Record<string, string | null>>) => {
      const ledgerParsed = parseStoredJson(
        current[StorageKeys.puzzleAttempts.key],
        { lastAttemptId: null, attemptIds: [] } as AttemptLedger,
        validateLedger,
      );
      if (ledgerParsed.status === 'corrupt' && ledgerParsed.raw && ledgerParsed.reason) {
        corrupt.push({ key: StorageKeys.puzzleAttempts.key, raw: ledgerParsed.raw, reason: ledgerParsed.reason });
      }
      const ledger = ledgerParsed.value;
      const streakDoc = readStreakDoc(current[StorageKeys.puzzleStreaks.key] ?? null);
      const bandId = attempt.streak?.bandId;

      if (ledger.attemptIds.includes(attempt.attemptId)) {
        result = { applied: false, streak: streakOf(streakDoc, bandId) };
        return {
          [StorageKeys.puzzleAttempts.key]: current[StorageKeys.puzzleAttempts.key],
          [StorageKeys.puzzleRecent.key]: current[StorageKeys.puzzleRecent.key],
          [StorageKeys.puzzleHistory.key]: current[StorageKeys.puzzleHistory.key],
          [StorageKeys.puzzleStreaks.key]: current[StorageKeys.puzzleStreaks.key],
        };
      }

      if (
        attempt.expectedPreviousAttemptId !== undefined
        && (ledger.lastAttemptId ?? null) !== (attempt.expectedPreviousAttemptId ?? null)
      ) {
        throw new Error('puzzle_attempt_out_of_order');
      }

      const recentParsed = parseStoredJson(
        current[StorageKeys.puzzleRecent.key],
        [] as string[],
        validateRecentIds,
      );
      if (recentParsed.status === 'corrupt' && recentParsed.raw && recentParsed.reason) {
        corrupt.push({ key: StorageKeys.puzzleRecent.key, raw: recentParsed.raw, reason: recentParsed.reason });
      }
      const historyParsed = parseStoredJson(
        current[StorageKeys.puzzleHistory.key],
        [] as PuzzleHistoryRecord[],
        validateHistory,
      );
      if (historyParsed.status === 'corrupt' && historyParsed.raw && historyParsed.reason) {
        corrupt.push({ key: StorageKeys.puzzleHistory.key, raw: historyParsed.raw, reason: historyParsed.reason });
      }

      let recent = recentParsed.value;
      if (attempt.recentId) {
        recent = [attempt.recentId, ...recent.filter((id) => id !== attempt.recentId)].slice(0, MAX_RECENT_PUZZLE_IDS);
      }

      let history = historyParsed.value;
      if (attempt.history) {
        history = [{ ...attempt.history, attemptId: attempt.attemptId }, ...history].slice(0, MAX_HISTORY_RECORDS);
      }

      if (attempt.streak?.bandId) {
        const at = new Date().toISOString();
        const prev = validateStreakState(streakDoc);
        const next = applyStreakResult(prev, attempt.streak.bandId, attempt.streak.solved);
        streakDoc.currentByBand = next.currentByBand;
        streakDoc.bestByBand = next.bestByBand;
        stampMapValue(streakDoc, 'currentByBand', attempt.streak.bandId, next.currentByBand[attempt.streak.bandId] ?? 0, at);
        if (attempt.streak.solved) {
          stampMapValue(streakDoc, 'bestByBand', attempt.streak.bandId, next.bestByBand[attempt.streak.bandId] ?? 0, at);
        }
      }

      const attemptIds = [attempt.attemptId, ...ledger.attemptIds.filter((id) => id !== attempt.attemptId)]
        .slice(0, MAX_ATTEMPT_IDS);
      const nextLedger: AttemptLedger = { lastAttemptId: attempt.attemptId, attemptIds };
      result = { applied: true, streak: streakOf(streakDoc, bandId) };

      const recentCorrupt = recentParsed.status === 'corrupt';
      const historyCorrupt = historyParsed.status === 'corrupt';
      return {
        [StorageKeys.puzzleAttempts.key]: JSON.stringify(nextLedger),
        [StorageKeys.puzzleRecent.key]: attempt.recentId || recentCorrupt
          ? JSON.stringify(recent)
          : current[StorageKeys.puzzleRecent.key] ?? null,
        [StorageKeys.puzzleHistory.key]: attempt.history || historyCorrupt
          ? JSON.stringify(history)
          : current[StorageKeys.puzzleHistory.key] ?? null,
        [StorageKeys.puzzleStreaks.key]: attempt.streak
          ? JSON.stringify(streakDoc)
          : current[StorageKeys.puzzleStreaks.key] ?? null,
      };
    };

    if (storage.updateItems) {
      await storage.updateItems(keys, apply);
    } else {
      const current: Record<string, string | null> = {};
      for (const key of keys) current[key] = await storage.getItem(key);
      const next = apply(current);
      for (const key of keys) {
        const value = next[key] ?? null;
        if (value === current[key]) continue;
        if (value === null) await storage.removeItem(key);
        else await storage.setItem(key, value);
      }
    }

    for (const note of corrupt) {
      await quarantineCorruptValue(storage, note.key, note.raw, note.reason);
    }
    return result;
  }
}

const historicalPuzzleAttemptStore = new PuzzleAttemptStore();

export const puzzleAttemptStore: PuzzleAttemptStore = privateStoreFacade(
  historicalPuzzleAttemptStore,
  'puzzleAttempt',
);
