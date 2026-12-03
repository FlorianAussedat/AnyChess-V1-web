/**
 * Classify a training session touching one line into a pedagogical presentation.
 */
import { qualifyOpeningSession } from '../openingRevision/qualify.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import type { PedagogicalPresentation, PedagogicalPresentationKind } from './types.ts';

export type LineSessionSlice = {
  session: OpeningTrainingSession;
  events: readonly OpeningMoveAttemptEvent[];
};

function hasFailureSignals(s: OpeningTrainingSession): boolean {
  return (
    s.wrongLegal > 0 ||
    s.revealedCount > 0 ||
    s.hintsUsed > 0 ||
    s.assistedCorrect > 0
  );
}

/**
 * Voluntary interrupt / external abandon without evaluated difficulty signals
 * must not count as a “difficult” presentation (product clarification).
 */
export function classifyLinePresentation(input: LineSessionSlice): PedagogicalPresentation {
  const s = input.session;
  const atIso = s.endedAtIso || s.startedAtIso;
  const atMs = Date.parse(atIso) || 0;
  const hasPly = input.events.length > 0;
  const outcome = qualifyOpeningSession({
    session: s,
    requirePlyDetail: s.exerciseMode === 'play',
    hasPlyEvents: hasPly,
  });

  const voluntaryInterrupt =
    (s.status === 'abandoned' || s.status === 'interrupted') &&
    !hasFailureSignals(s) &&
    s.wrongLegal === 0 &&
    s.revealedCount === 0;

  const insufficientData = outcome === 'insufficient-data' || outcome === 'empty';

  let kind: PedagogicalPresentationKind = 'neutral';
  if (voluntaryInterrupt || insufficientData) {
    kind = 'ignored';
  } else if (outcome === 'perfect') {
    kind = 'rca';
  } else if (
    outcome === 'autonomous-with-errors' ||
    outcome === 'assisted' ||
    outcome === 'revealed' ||
    (outcome === 'incomplete' && hasFailureSignals(s))
  ) {
    kind = 'difficult';
  } else if (outcome === 'incomplete' && !hasFailureSignals(s)) {
    // Incomplete without errors (e.g. cut short after correct moves) — neutral training.
    kind = 'neutral';
  } else {
    kind = 'neutral';
  }

  return {
    sessionId: s.id,
    atIso,
    atMs,
    kind,
    countsAsIndependentRca: false, // filled by derive pass
    revealed: s.revealedCount > 0,
    assisted: s.assistedCorrect > 0 || s.hintsUsed > 0,
    wrongLegal: s.wrongLegal > 0,
    completed: s.status === 'completed',
    voluntaryInterrupt,
    insufficientData,
  };
}
