/**
 * Persist recent puzzle IDs + lightweight attempt history (KeyValueStorage).
 * Each mutation reads and writes inside updateItem so concurrent additions
 * cannot replace one another.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson, parseStoredJson, quarantineCorruptValue } from '../storage/safeParse.ts';
import { serializedUpdate } from '../storage/serializedUpdate.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import type { PuzzleHistoryRecord } from './types.ts';

export const MAX_RECENT_PUZZLE_IDS = 50;
export const MAX_HISTORY_RECORDS = 200;
const MAX_RECENT = MAX_RECENT_PUZZLE_IDS;
const MAX_HISTORY = MAX_HISTORY_RECORDS;

function validateRecentIds(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((x): x is string => typeof x === 'string');
}

function validateHistory(parsed: unknown): PuzzleHistoryRecord[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed as PuzzleHistoryRecord[];
}

type CorruptNote = {
  raw: string;
  reason: 'invalid_json' | 'validation_failed';
};

export class PuzzleHistoryStorage {
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage = defaultKeyValueStorage) {
    this.storage = storage;
  }

  private bound(): KeyValueStorage {
    return captureOperationStorage(this.storage);
  }

  async getRecentIds(): Promise<string[]> {
    const storage = this.bound();
    const result = await loadStoredJson(
      storage,
      StorageKeys.puzzleRecent.key,
      [] as string[],
      validateRecentIds,
    );
    return result.value;
  }

  async pushRecentId(id: string): Promise<void> {
    const storage = this.bound();
    await mutateStoredList(
      storage,
      StorageKeys.puzzleRecent.key,
      [] as string[],
      validateRecentIds,
      (prev) => [id, ...prev.filter((x) => x !== id)].slice(0, MAX_RECENT),
    );
  }

  async getHistory(): Promise<PuzzleHistoryRecord[]> {
    const storage = this.bound();
    const result = await loadStoredJson(
      storage,
      StorageKeys.puzzleHistory.key,
      [] as PuzzleHistoryRecord[],
      validateHistory,
    );
    return result.value;
  }

  async appendHistory(record: PuzzleHistoryRecord): Promise<void> {
    const storage = this.bound();
    await mutateStoredList(
      storage,
      StorageKeys.puzzleHistory.key,
      [] as PuzzleHistoryRecord[],
      validateHistory,
      (prev) => [record, ...prev].slice(0, MAX_HISTORY),
    );
  }

  async clear(): Promise<void> {
    const storage = this.bound();
    const keys = [
      StorageKeys.puzzleRecent.key,
      StorageKeys.puzzleHistory.key,
    ];
    if (storage.multiRemove) {
      await storage.multiRemove(keys);
    } else {
      await Promise.all(keys.map((k) => storage.removeItem(k)));
    }
  }
}

/**
 * Apply one list mutation against the value present at write time.
 * A corrupt document is replaced only by this deliberate write, matching
 * the previous read-then-write path. The corrupt bytes are quarantined.
 */
async function mutateStoredList<T>(
  storage: KeyValueStorage,
  key: string,
  fallback: T[],
  validate: (parsed: unknown) => T[] | null,
  mutate: (current: T[]) => T[],
): Promise<void> {
  const corrupt: { note: CorruptNote | null } = { note: null };
  const nextFrom = (current: string | null): string => {
    const parsed = parseStoredJson(current, fallback, validate);
    if (parsed.status === 'corrupt' && parsed.raw != null && parsed.reason) {
      corrupt.note = { raw: parsed.raw, reason: parsed.reason };
    }
    return JSON.stringify(mutate(parsed.value));
  };

  if (storage.updateItem) {
    await storage.updateItem(key, (current) => nextFrom(current));
  } else {
    await serializedUpdate(storage, key, async () => {
      const current = await storage.getItem(key);
      await storage.setItem(key, nextFrom(current));
    });
  }

  if (corrupt.note) {
    await quarantineCorruptValue(storage, key, corrupt.note.raw, corrupt.note.reason);
  }
}

const historicalPuzzleHistoryStorage = new PuzzleHistoryStorage();

export const puzzleHistoryStorage: PuzzleHistoryStorage = privateStoreFacade(
  historicalPuzzleHistoryStorage,
  'puzzleHistory',
);
