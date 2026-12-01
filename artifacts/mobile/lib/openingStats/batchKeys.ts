/**
 * Lightweight helpers for discovering opening-stats batch storage keys.
 * Kept separate from OpeningStatsStore to avoid syncableKeys circular imports.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  OPENING_STATS_META_KEY,
  OPENING_STATS_SCHEMA_VERSION,
  openingStatsBatchKey,
} from './types.ts';

export async function listOpeningStatsBatchKeysFromStorage(
  storage: KeyValueStorage,
): Promise<string[]> {
  try {
    const raw = await storage.getItem(OPENING_STATS_META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      schemaVersion?: unknown;
      batchMonths?: unknown;
    };
    if (parsed.schemaVersion !== OPENING_STATS_SCHEMA_VERSION) return [];
    if (!Array.isArray(parsed.batchMonths)) return [];
    return parsed.batchMonths
      .filter((m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m))
      .map((m) => openingStatsBatchKey(m));
  } catch {
    return [];
  }
}
