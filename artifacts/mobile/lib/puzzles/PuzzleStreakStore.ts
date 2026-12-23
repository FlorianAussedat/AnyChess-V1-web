/**
 * Persist puzzle streaks / personal bests per filter band.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import { privateStoreFacade } from '../sqlitePreview/privateStoreRegistry.ts';
import { captureOperationStorage } from '../sqlitePreview/ownerStorageOperation.ts';
import { defaultKeyValueStorage } from '../storage/AsyncKeyValueStorage.ts';
import { serializedUpdate } from '../storage/serializedUpdate.ts';
import { StorageKeys } from '../storage/StorageKeys.ts';
import {
  readScoreDocument,
  resetScoreDocument,
  stampMapValue,
  type ScoreDoc,
} from '../records/scoreDocument.ts';

export const PUZZLE_STREAK_STORAGE_KEY = StorageKeys.puzzleStreaks.key;

export interface PuzzleStreakState {
  currentByBand: Record<string, number>;
  bestByBand: Record<string, number>;
}

export function emptyStreakState(): PuzzleStreakState {
  return { currentByBand: {}, bestByBand: {} };
}

/**
 * Pure streak update for tests / callers that manage persistence themselves.
 * Solved → current += 1, best = max(best, current).
 * Failed → current = 0 (best unchanged).
 */
export function applyStreakResult(
  state: PuzzleStreakState,
  bandId: string,
  solved: boolean,
): PuzzleStreakState {
  const currentByBand = { ...state.currentByBand };
  const bestByBand = { ...state.bestByBand };
  if (!bandId) {
    return { currentByBand, bestByBand };
  }

  if (solved) {
    const next = (currentByBand[bandId] ?? 0) + 1;
    currentByBand[bandId] = next;
    bestByBand[bandId] = Math.max(bestByBand[bandId] ?? 0, next);
  } else {
    currentByBand[bandId] = 0;
  }

  return { currentByBand, bestByBand };
}

function validateStreakState(parsed: unknown): PuzzleStreakState | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const p = parsed as Partial<PuzzleStreakState>;
  return {
    currentByBand:
      p.currentByBand && typeof p.currentByBand === 'object' && !Array.isArray(p.currentByBand)
        ? { ...p.currentByBand }
        : {},
    bestByBand:
      p.bestByBand && typeof p.bestByBand === 'object' && !Array.isArray(p.bestByBand)
        ? { ...p.bestByBand }
        : {},
  };
}

export class PuzzleStreakStore {
  private readonly storage: KeyValueStorage;
  private readonly key: string;

  constructor(
    storage: KeyValueStorage = defaultKeyValueStorage,
    key: string = PUZZLE_STREAK_STORAGE_KEY,
  ) {
    this.storage = storage;
    this.key = key;
  }

  private bound(): KeyValueStorage {
    return captureOperationStorage(this.storage);
  }

  async getSnapshot(): Promise<PuzzleStreakState> {
    const doc = await readScoreDocument(this.bound(), this.key);
    return validateStreakState(doc) ?? emptyStreakState();
  }

  async recordResult(
    bandId: string,
    solved: boolean,
  ): Promise<{ current: number; best: number }> {
    const at = new Date().toISOString();
    const doc = await mutateStreakDocument(this.bound(), this.key, (current) => {
      const prev = validateStreakState(current) ?? emptyStreakState();
      const next = applyStreakResult(prev, bandId, solved);
      current.currentByBand = next.currentByBand;
      current.bestByBand = next.bestByBand;
      if (bandId) {
        stampMapValue(current, 'currentByBand', bandId, next.currentByBand[bandId] ?? 0, at);
        if (solved) {
          stampMapValue(current, 'bestByBand', bandId, next.bestByBand[bandId] ?? 0, at);
        }
      }
    });
    const snap = validateStreakState(doc) ?? emptyStreakState();
    return {
      current: snap.currentByBand[bandId] ?? 0,
      best: snap.bestByBand[bandId] ?? 0,
    };
  }

  async resetAll(at = new Date().toISOString()): Promise<void> {
    await mutateStreakDocument(this.bound(), this.key, (current) => {
      current.currentByBand = {};
      current.bestByBand = {};
      resetScoreDocument(current, at, [], ['currentByBand', 'bestByBand']);
    });
  }
}

/** Same corrupt-read rule as readScoreDocument: invalid JSON is treated as empty. */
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

/**
 * Apply one streak mutation to the document present at write time.
 * Concurrent recordResult calls therefore increment from the latest saved streak.
 */
async function mutateStreakDocument(
  storage: KeyValueStorage,
  key: string,
  mutate: (doc: ScoreDoc) => void,
): Promise<ScoreDoc> {
  let written: ScoreDoc = {};
  const nextFrom = (current: string | null): string => {
    const doc = readStreakDoc(current);
    mutate(doc);
    written = doc;
    return JSON.stringify(doc);
  };

  if (storage.updateItem) {
    await storage.updateItem(key, (current) => nextFrom(current));
  } else {
    await serializedUpdate(storage, key, async () => {
      const current = await storage.getItem(key);
      await storage.setItem(key, nextFrom(current));
    });
  }
  return written;
}

const historicalPuzzleStreakStore = new PuzzleStreakStore();
export const puzzleStreakStore: PuzzleStreakStore = privateStoreFacade(
  historicalPuzzleStreakStore,
  'puzzleStreak',
);
