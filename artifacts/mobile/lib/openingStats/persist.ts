/**
 * Idempotent persistence entry points for openings exercise screens.
 */
import { reciteSummaryToStatsRecords, type ReciteStatsPersistInput } from './fromRecite.ts';
import { playAttemptToStatsRecords, type PlayStatsPersistInput } from './fromPlay.ts';
import { OpeningStatsStore, openingStatsStore } from './OpeningStatsStore.ts';
import { isSqlitePreviewSessionRetired } from '../sqlitePreview/errors.ts';

let persistGuards = new WeakMap<OpeningStatsStore, Map<string, string>>();

function persistGuard(store: OpeningStatsStore): Map<string, string> {
  const existing = persistGuards.get(store);
  if (existing) return existing;
  const created = new Map<string, string>();
  persistGuards.set(store, created);
  return created;
}

export function __resetOpeningStatsPersistGuardForTests(): void {
  persistGuards = new WeakMap();
}

/**
 * Convert + append a Récite (or Review-via-Récite) summary.
 * Safe under double unmount / bilan + leave: same sessionId is written once
 * in-process; store merge is also idempotent by id. A later `completed`
 * status may supersede an earlier interrupt flush for the same sessionId.
 */
export async function persistReciteOpeningStats(
  input: ReciteStatsPersistInput,
  store: OpeningStatsStore = openingStatsStore,
): Promise<{ sessionId: string; persisted: boolean } | null> {
  const records = reciteSummaryToStatsRecords(input);
  if (!records) return null;
  const guard = persistGuard(store);
  const prev = guard.get(records.session.id);
  if (prev === 'completed' || prev === records.session.status) {
    return { sessionId: records.session.id, persisted: false };
  }
  if (prev && !(prev === 'interrupted' && records.session.status === 'completed')) {
    return { sessionId: records.session.id, persisted: false };
  }
  guard.set(records.session.id, records.session.status);
  try {
    await store.appendSession(records.session, records.events);
    return { sessionId: records.session.id, persisted: true };
  } catch (error) {
    guard.delete(records.session.id);
    if (isSqlitePreviewSessionRetired(error)) throw error;
    throw new Error('opening_stats_persist_failed');
  }
}

export async function persistPlayOpeningStats(
  input: PlayStatsPersistInput,
  store: OpeningStatsStore = openingStatsStore,
): Promise<{ sessionId: string; persisted: boolean } | null> {
  const records = playAttemptToStatsRecords(input);
  if (!records) return null;
  const guard = persistGuard(store);
  const prev = guard.get(records.session.id);
  if (prev === 'completed' || prev === records.session.status) {
    return { sessionId: records.session.id, persisted: false };
  }
  if (prev && !(prev === 'interrupted' && records.session.status === 'completed')) {
    return { sessionId: records.session.id, persisted: false };
  }
  guard.set(records.session.id, records.session.status);
  try {
    await store.appendSession(records.session, records.events);
    return { sessionId: records.session.id, persisted: true };
  } catch (error) {
    guard.delete(records.session.id);
    if (isSqlitePreviewSessionRetired(error)) throw error;
    throw new Error('opening_stats_persist_failed');
  }
}
