import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from './types.ts';

const statusRank = { completed: 3, abandoned: 2, interrupted: 1 } as const;

/** A completed copy wins over an interrupted flush, even across month shards. */
export function deduplicateOpeningLedger(
  sessions: readonly OpeningTrainingSession[],
  events: readonly OpeningMoveAttemptEvent[],
) {
  const bySession = new Map<string, OpeningTrainingSession>();
  for (const row of sessions) {
    const previous = bySession.get(row.id);
    if (!previous) {
      bySession.set(row.id, row);
      continue;
    }
    const nextWins =
      statusRank[row.status] > statusRank[previous.status] ||
      (row.status === previous.status &&
        (row.endedAtIso || row.startedAtIso) >=
          (previous.endedAtIso || previous.startedAtIso));
    const winner = nextWins ? row : previous;
    const fallback = nextWins ? previous : row;
    bySession.set(row.id, {
      ...winner,
      feeling: winner.feeling ?? fallback.feeling,
      fullSolutionRequested:
        winner.fullSolutionRequested ?? fallback.fullSolutionRequested,
    });
  }
  const byEvent = new Map<string, OpeningMoveAttemptEvent>();
  for (const event of events) {
    if (!byEvent.has(event.id)) byEvent.set(event.id, event);
  }
  return { sessions: [...bySession.values()], events: [...byEvent.values()] };
}
