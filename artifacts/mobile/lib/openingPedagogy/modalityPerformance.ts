/**
 * With-board / without-board performance split (section 5).
 * Unclassified historical `review` modality is never forced into a side.
 */
import { firstEvaluablePlyEvents } from './exerciseAttempts.ts';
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
  unclassifiedMoves: number;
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

  const presented = firstEvaluablePlyEvents(input.events);
  const withEvents = input.events.filter((e) => boardPresenceForExerciseMode(e.exerciseMode) === 'with-board');
  const withoutEvents = input.events.filter((e) => boardPresenceForExerciseMode(e.exerciseMode) === 'without-board');
  const withBoard = buildPedagogyPerformance({ sessions: withSessions, events: withEvents });
  const withoutBoard = buildPedagogyPerformance({ sessions: withoutSessions, events: withoutEvents });
  // Classify the original first event even if a later retry disagrees on modality.
  const rateFor = (presence: 'with-board' | 'without-board') => {
    const moves = presented.filter((event) => boardPresenceForExerciseMode(event.exerciseMode) === presence);
    const numerator = moves.filter((event) => event.firstTrySuccess).length;
    return { numerator, denominator: moves.length, rate: moves.length ? numerator / moves.length : null };
  };
  const withRate = rateFor('with-board');
  const withoutRate = rateFor('without-board');

  return {
    withBoard: { modality: 'with-board', ...withBoard, firstTryRate: withRate },
    withoutBoard: { modality: 'without-board', ...withoutBoard, firstTryRate: withoutRate },
    unclassifiedMoves: presented.length - withRate.denominator - withoutRate.denominator,
    unclassifiedSessions,
  };
}
