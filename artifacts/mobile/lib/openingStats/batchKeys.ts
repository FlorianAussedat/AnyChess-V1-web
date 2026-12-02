/**
 * Lightweight helpers for discovering opening-stats batch storage keys.
 * Kept separate from OpeningStatsStore to avoid syncableKeys circular imports.
 */
import type { KeyValueStorage } from '../storage/KeyValueStorage.ts';
import {
  OPENING_STATS_META_KEY,
  OPENING_STATS_SCHEMA_VERSION,
  isOpeningStatsBatchKey,
  openingStatsBatchKey,
} from './types.ts';
import { openingStatsBatchPartKey } from './softLimits.ts';

export async function listOpeningStatsBatchKeysFromStorage(
  storage: KeyValueStorage,
): Promise<string[]> {
  const keys = new Set<string>();
  try {
    const raw = await storage.getItem(OPENING_STATS_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        schemaVersion?: unknown;
        batchMonths?: unknown;
        batchParts?: unknown;
      };
      if (parsed.schemaVersion === OPENING_STATS_SCHEMA_VERSION) {
        const months = Array.isArray(parsed.batchMonths)
          ? parsed.batchMonths.filter(
              (m): m is string => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m),
            )
          : [];
        const parts =
          parsed.batchParts &&
          typeof parsed.batchParts === 'object' &&
          !Array.isArray(parsed.batchParts)
            ? (parsed.batchParts as Record<string, unknown>)
            : {};
        for (const month of months) {
          keys.add(openingStatsBatchKey(month));
          const count = parts[month];
          if (typeof count === 'number' && Number.isFinite(count) && count > 0) {
            for (let i = 0; i < Math.floor(count); i += 1) {
              keys.add(openingStatsBatchPartKey(month, i));
            }
          }
        }
      }
    }
  } catch {
    // fall through to storage scan
  }

  // Discover orphan / interrupt-written batch keys (monthly + parts).
  if (typeof storage.getAllKeys === 'function') {
    try {
      const all = await storage.getAllKeys();
      for (const key of all) {
        if (isOpeningStatsBatchKey(key)) keys.add(key);
      }
    } catch {
      // ignore
    }
  }

  return [...keys].sort();
}
