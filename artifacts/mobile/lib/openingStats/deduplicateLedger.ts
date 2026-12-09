import { stableJson } from '../cloud/documentEquality.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from './types.ts';

const statusRank = { completed: 3, abandoned: 2, interrupted: 1 } as const;

export function sessionTimestamp(s: OpeningTrainingSession): string {
  return s.endedAtIso || s.startedAtIso || '';
}

/**
 * Deterministic session picker: higher status always wins (completed >
 * abandoned > interrupted), regardless of timestamps. Same status → later
 * endedAt||startedAt. Same stamp → lexicographically greater stableJson.
 * Feeling / fullSolutionRequested coalesce from the loser when missing.
 */
export function pickOpeningSessionCopy(
  a: OpeningTrainingSession,
  b: OpeningTrainingSession,
): OpeningTrainingSession {
  const ra = statusRank[a.status] ?? 0;
  const rb = statusRank[b.status] ?? 0;
  let winner: OpeningTrainingSession;
  let fallback: OpeningTrainingSession;
  if (ra !== rb) {
    winner = ra > rb ? a : b;
    fallback = winner === a ? b : a;
  } else {
    const ta = sessionTimestamp(a);
    const tb = sessionTimestamp(b);
    if (ta !== tb) {
      winner = ta > tb ? a : b;
      fallback = winner === a ? b : a;
    } else {
      winner = stableJson(a) >= stableJson(b) ? a : b;
      fallback = winner === a ? b : a;
    }
  }
  return {
    ...winner,
    feeling: winner.feeling ?? fallback.feeling,
    fullSolutionRequested:
      winner.fullSolutionRequested ?? fallback.fullSolutionRequested,
  };
}

/** Same event id: later atMs, then greater stableJson. */
export function pickOpeningEventCopy(
  a: OpeningMoveAttemptEvent,
  b: OpeningMoveAttemptEvent,
): OpeningMoveAttemptEvent {
  if (a.atMs !== b.atMs) return a.atMs >= b.atMs ? a : b;
  return stableJson(a) >= stableJson(b) ? a : b;
}

/** A completed copy wins over an interrupted flush, even across month shards. */
export function deduplicateOpeningLedger(
  sessions: readonly OpeningTrainingSession[],
  events: readonly OpeningMoveAttemptEvent[],
) {
  const bySession = new Map<string, OpeningTrainingSession>();
  for (const row of sessions) {
    const previous = bySession.get(row.id);
    bySession.set(row.id, previous ? pickOpeningSessionCopy(previous, row) : row);
  }
  const byEvent = new Map<string, OpeningMoveAttemptEvent>();
  for (const event of events) {
    const previous = byEvent.get(event.id);
    byEvent.set(event.id, previous ? pickOpeningEventCopy(previous, event) : event);
  }
  return { sessions: [...bySession.values()], events: [...byEvent.values()] };
}
