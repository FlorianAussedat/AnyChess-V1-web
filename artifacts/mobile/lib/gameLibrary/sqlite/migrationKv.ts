/**
 * Migration / restore coordinators must never re-enter SQLite through the
 * OpeningsCorpusKeyValueStorage facade while holding a BEGIN IMMEDIATE on the
 * same Expo serial queue (legacyAccess warns about this).
 *
 * Historical library JSON and identity keys live on raw AsyncStorage (or a
 * Memory stand-in). The corpus facade routes some keys into SQLite and would
 * enqueue outer-handle work behind the open transaction → permanent hang.
 */
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { OpeningsCorpusKeyValueStorage } from '../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';

/** Unwrap corpus facade → raw AsyncStorage / Memory backend. Idempotent. */
export function resolveMigrationKeyValueStorage(kv: KeyValueStorage): KeyValueStorage {
  if (kv instanceof OpeningsCorpusKeyValueStorage) {
    return kv.getFallback();
  }
  return kv;
}
