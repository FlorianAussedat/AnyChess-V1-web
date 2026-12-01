/**
 * Idempotent persistence entry points for openings exercise screens.
 */
import { reciteSummaryToStatsRecords, type ReciteStatsPersistInput } from './fromRecite.ts';
import { playAttemptToStatsRecords, type PlayStatsPersistInput } from './fromPlay.ts';
import { OpeningStatsStore, openingStatsStore } from './OpeningStatsStore.ts';

const persistedSessionIds = new Set<string>();

export function __resetOpeningStatsPersistGuardForTests(): void {
  persistedSessionIds.clear();
}

/**
 * Convert + append a Récite (or Review-via-Récite) summary.
 * Safe under double unmount / bilan + leave: same sessionId is written once
 * in-process; store merge is also idempotent by id.
 */
export async function persistReciteOpeningStats(
  input: ReciteStatsPersistInput,
  store: OpeningStatsStore = openingStatsStore,
): Promise<{ sessionId: string; persisted: boolean } | null> {
  const records = reciteSummaryToStatsRecords(input);
  if (!records) return null;
  if (persistedSessionIds.has(records.session.id)) {
    return { sessionId: records.session.id, persisted: false };
  }
  persistedSessionIds.add(records.session.id);
  try {
    await store.appendSession(records.session, records.events);
    return { sessionId: records.session.id, persisted: true };
  } catch {
    persistedSessionIds.delete(records.session.id);
    throw new Error('opening_stats_persist_failed');
  }
}

export async function persistPlayOpeningStats(
  input: PlayStatsPersistInput,
  store: OpeningStatsStore = openingStatsStore,
): Promise<{ sessionId: string; persisted: boolean } | null> {
  const records = playAttemptToStatsRecords(input);
  if (!records) return null;
  if (persistedSessionIds.has(records.session.id)) {
    return { sessionId: records.session.id, persisted: false };
  }
  persistedSessionIds.add(records.session.id);
  try {
    await store.appendSession(records.session, records.events);
    return { sessionId: records.session.id, persisted: true };
  } catch {
    persistedSessionIds.delete(records.session.id);
    throw new Error('opening_stats_persist_failed');
  }
}
