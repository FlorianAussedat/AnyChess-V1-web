/**
 * Qualify a finished (or abandoned) training session into an outcome kind.
 * Never invents first-try / timing detail that the session did not record.
 */
import type { OpeningTrainingSession } from '../openingStats/types.ts';
import type { OpeningLineOutcomeKind } from './types.ts';

export type QualifySessionInput = {
  session: OpeningTrainingSession;
  /** When true, Play sessions without ply events are treated as insufficient. */
  requirePlyDetail?: boolean;
  hasPlyEvents?: boolean;
};

export function qualifyOpeningSession(input: QualifySessionInput): OpeningLineOutcomeKind {
  const s = input.session;
  if (s.status === 'abandoned' || s.status === 'interrupted') {
    if (s.presentedUserMoves <= 0 && s.resolvedUserMoves <= 0 && s.wrongLegal <= 0) {
      return 'empty';
    }
    return 'incomplete';
  }
  if (input.requirePlyDetail && input.hasPlyEvents === false) {
    // Coarse play aggregates exist but cannot prove perfect first-try quality.
    if (s.wrongLegal > 0 || s.revealedCount > 0 || s.hintsUsed > 0) {
      // We can still classify failure modes from session counters.
    } else if (s.expectedUserMoves > 0 && s.firstTryCorrect >= s.expectedUserMoves) {
      // Session claims full first-try success — accept only if counters are consistent.
      return s.resolvedUserMoves >= s.expectedUserMoves ? 'perfect' : 'insufficient-data';
    } else if (s.expectedUserMoves <= 0) {
      return 'insufficient-data';
    }
  }

  if (s.expectedUserMoves <= 0 && s.presentedUserMoves <= 0) return 'empty';

  if (s.revealedCount > 0) return 'revealed';
  if (s.hintsUsed > 0 || s.assistedCorrect > 0) return 'assisted';
  if (s.wrongLegal > 0) return 'autonomous-with-errors';
  if (
    s.status === 'completed' &&
    s.resolvedUserMoves >= Math.max(1, s.expectedUserMoves) &&
    s.wrongLegal === 0 &&
    s.revealedCount === 0 &&
    s.hintsUsed === 0
  ) {
    return 'perfect';
  }
  if (s.status === 'completed' && s.resolvedUserMoves > 0 && s.wrongLegal === 0) {
    return 'perfect';
  }
  return 'incomplete';
}
