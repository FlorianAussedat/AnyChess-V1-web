/**
 * Persist recent puzzle IDs + lightweight attempt history (KeyValueStorage).
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import { loadStoredJson } from '../storage/safeParse.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import type { PuzzleHistoryRecord } from './types.ts';

const MAX_RECENT = 50;
const MAX_HISTORY = 200;

function validateRecentIds(parsed: unknown): string[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((x): x is string => typeof x === 'string');
}

function validateHistory(parsed: unknown): PuzzleHistoryRecord[] | null {
  if (!Array.isArray(parsed)) return null;
  return parsed as PuzzleHistoryRecord[];
}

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
    const result = await loadStoredJson(
      storage,
      StorageKeys.puzzleRecent.key,
      [] as string[],
      validateRecentIds,
    );
    const prev = result.value;
    // If underlying key is still corrupt, getRecentIds returned [] without
    // wiping it. A deliberate write (user played a puzzle) replaces it.
    const next = [id, ...prev.filter((x) => x !== id)].slice(0, MAX_RECENT);
    await storage.setItem(
      StorageKeys.puzzleRecent.key,
      JSON.stringify(next),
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
    const result = await loadStoredJson(
      storage,
      StorageKeys.puzzleHistory.key,
      [] as PuzzleHistoryRecord[],
      validateHistory,
    );
    const next = [record, ...result.value].slice(0, MAX_HISTORY);
    await storage.setItem(
      StorageKeys.puzzleHistory.key,
      JSON.stringify(next),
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

const historicalPuzzleHistoryStorage = new PuzzleHistoryStorage();

export const puzzleHistoryStorage: PuzzleHistoryStorage = privateStoreFacade(
  historicalPuzzleHistoryStorage,
  'puzzleHistory',
);
