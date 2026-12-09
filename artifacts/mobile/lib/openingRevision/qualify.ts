/**
 * Qualify a finished (or abandoned) training session into an outcome kind.
 * Never invents first-try / timing detail that the session did not record.
 *
 * Perfect is reserved for completed sessions that prove the whole expected line
 * was evaluated with zero errors, hints, and reveals.
 */
import type { OpeningTrainingSession } from '../openingStats/types.ts';
import type { OpeningLineOutcomeKind } from './types.ts';

export type QualifySessionInput = {
  session: OpeningTrainingSession;
  /** When true, Play sessions without ply events cannot be graded perfect. */
  requirePlyDetail?: boolean;
  hasPlyEvents?: boolean;
};

function hasFailureSignals(s: OpeningTrainingSession): boolean {
  return (
    s.wrongLegal > 0 ||
    s.revealedCount > 0 ||
    s.hintsUsed > 0 ||
    s.assistedCorrect > 0 ||
    s.fullSolutionRequested === true
  );
}

export function qualifyOpeningSession(input: QualifySessionInput): OpeningLineOutcomeKind {
  const s = input.session;
  if (s.status === 'abandoned' || s.status === 'interrupted') {
    if (s.presentedUserMoves <= 0 && s.resolvedUserMoves <= 0 && s.wrongLegal <= 0) {
      return 'empty';
    }
    return 'incomplete';
  }

  // Play / partially instrumented modes: never invent a perfect from coarse counters alone.
  if (input.requirePlyDetail && input.hasPlyEvents === false) {
    if (s.revealedCount > 0 || s.fullSolutionRequested) return 'revealed';
    if (s.hintsUsed > 0 || s.assistedCorrect > 0) return 'assisted';
    if (s.wrongLegal > 0) return 'autonomous-with-errors';
    if (s.expectedUserMoves <= 0) return 'insufficient-data';
    return 'insufficient-data';
  }

  if (s.expectedUserMoves <= 0 && s.presentedUserMoves <= 0) return 'empty';

  if (s.revealedCount > 0 || s.fullSolutionRequested) return 'revealed';
  if (s.hintsUsed > 0 || s.assistedCorrect > 0) return 'assisted';
  if (s.wrongLegal > 0) return 'autonomous-with-errors';

  const expected = Math.max(1, s.expectedUserMoves);
  const fullyResolved =
    s.status === 'completed' &&
    s.resolvedUserMoves >= expected &&
    !hasFailureSignals(s);

  if (fullyResolved) return 'perfect';

  if (s.status === 'completed' && s.resolvedUserMoves > 0 && s.resolvedUserMoves < expected) {
    return 'incomplete';
  }

  return 'incomplete';
}
