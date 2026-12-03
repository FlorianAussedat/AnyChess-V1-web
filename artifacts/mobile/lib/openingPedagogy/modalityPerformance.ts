/**
 * With-board / without-board performance split (section 5).
 * Unclassified historical `review` modality is never forced into a side.
 */
import { boardPresenceForExerciseMode } from '../openingStats/boardPresence.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  buildPedagogyPerformance,
  type PedagogyPerformanceSnapshot,
} from './performanceRates.ts';

export type ModalityPerformanceSide = PedagogyPerformanceSnapshot & {
  modality: 'with-board' | 'without-board';
};

export type ModalityPerformanceComparison = {
  withBoard: ModalityPerformanceSide;
  withoutBoard: ModalityPerformanceSide;
  unclassifiedSessions: number;
};

export function buildModalityPerformance(input: {
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
}): ModalityPerformanceComparison {
  const withSessions: OpeningTrainingSession[] = [];
  const withoutSessions: OpeningTrainingSession[] = [];
  let unclassifiedSessions = 0;
  for (const s of input.sessions) {
    const presence = boardPresenceForExerciseMode(s.exerciseMode);
    if (presence === 'with-board') withSessions.push(s);
    else if (presence === 'without-board') withoutSessions.push(s);
    else unclassifiedSessions += 1;
  }

  const withIds = new Set(withSessions.map((s) => s.id));
  const withoutIds = new Set(withoutSessions.map((s) => s.id));
  const withEvents = input.events.filter((e) => withIds.has(e.sessionId));
  const withoutEvents = input.events.filter((e) => withoutIds.has(e.sessionId));

  return {
    withBoard: {
      modality: 'with-board',
      ...buildPedagogyPerformance({ sessions: withSessions, events: withEvents }),
    },
    withoutBoard: {
      modality: 'without-board',
      ...buildPedagogyPerformance({
        sessions: withoutSessions,
        events: withoutEvents,
      }),
    },
    unclassifiedSessions,
  };
}
