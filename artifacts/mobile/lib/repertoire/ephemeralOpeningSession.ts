import { isOpeningExerciseParkedForCourse } from '../openingExerciseNav/parkedExercise.ts';

/**
 * In-memory session for a single-line opening exercise.
 * Never written to the repertoire store.
 *
 * Lifecycle: set when launching “Jouer / Continuer cette ligne” or a Review
 * pick, then released by `leaveEphemeralOpeningExercise` as soon as the user
 * leaves `/openings/play` or `/openings/continue`. A stale session must never
 * leak into a later Review.
 */
export type EphemeralOpeningSession = {
  fileId: string;
  folderId: string;
  pathSans: string[];
  pathId: string;
  sourcePgn: string;
  displayName: string;
  /** Stable name of the selected line/variation (not the live ECO label). */
  lineName?: string;
  side: 'white' | 'black';
  origin: 'review' | 'study';
  /** When true, next-line in Learning skips mastered lines. Review ignores this. */
  autoUnmastered?: boolean;
  /** True after this parked attempt has been written to mastery history. */
  revisionRecorded?: boolean;
  /**
   * When visiting the course mid-exercise, keep the same stats session id so
   * return does not duplicate the attempt.
   */
  resumeAttemptId?: string;
  /** Focus ply / node for “Voir le cours”. */
  focusPly?: number;
  focusNodeId?: string | null;
};

let current: EphemeralOpeningSession | null = null;

export function setEphemeralOpeningSession(
  session: EphemeralOpeningSession | null,
): void {
  current = session;
}

export function getEphemeralOpeningSession(): EphemeralOpeningSession | null {
  return current;
}

/** Central cleanup — the only way a parked training line is discarded. */
export function leaveEphemeralOpeningExercise(): void {
  current = null;
}

/** @deprecated Use leaveEphemeralOpeningExercise */
export function clearEphemeralOpeningSession(): void {
  leaveEphemeralOpeningExercise();
}

export function isOpeningExercisePath(
  pathname: string | null | undefined,
): boolean {
  if (!pathname) return false;
  const path = pathname.split('?')[0]?.replace(/\/+$/, '') || '/';
  return path === '/openings/play' || path === '/openings/continue';
}

function isCourseReturnPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const [path, query = ''] = pathname.split('?');
  const clean = path?.replace(/\/+$/, '') || '/';
  if (clean !== '/openings/study') return false;
  return (
    query.includes('from=exercise') ||
    query.includes('returnTo=play') ||
    query.includes('returnTo=continue')
  );
}

function isAnalyzerPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const clean = pathname.split('?')[0]?.replace(/\/+$/, '') || '/';
  return clean === '/parties/analyzer' || clean.startsWith('/parties/');
}

/**
 * Drop the parked line when leaving an exercise route (back, replace, hub,
 * analyser, learning, another mode, unmount). Staying on play/continue keeps it
 * so “ligne suivante” can replace the session in place.
 *
 * Visiting the course with `from=exercise` (or Stockfish analyzer while an
 * attempt is parked) keeps the ephemeral session so the user can return without
 * spawning a duplicate attempt.
 */
export function releaseEphemeralOpeningSessionIfLeaving(
  previousPathname: string | null | undefined,
  nextPathname: string | null | undefined,
): boolean {
  if (!isOpeningExercisePath(previousPathname)) return false;
  if (isOpeningExercisePath(nextPathname)) return false;
  if (isCourseReturnPath(nextPathname)) return false;
  if (isOpeningExerciseParkedForCourse() && isAnalyzerPath(nextPathname)) {
    return false;
  }
  leaveEphemeralOpeningExercise();
  return true;
}

/**
 * Read the parked line only when it matches this exercise. A mismatch (e.g. a
 * leftover “Jouer cette ligne” while launching Review) is discarded so the
 * persistent active pool is used instead.
 */
export function ephemeralSessionForOrigin(
  origin: 'review' | 'study' | string | string[] | undefined,
): EphemeralOpeningSession | null {
  const eph = current;
  if (!eph) return null;
  const requested = Array.isArray(origin) ? origin[0] : origin;
  if (requested !== 'review' && requested !== 'study') {
    leaveEphemeralOpeningExercise();
    return null;
  }
  if (eph.origin !== requested) {
    leaveEphemeralOpeningExercise();
    return null;
  }
  return eph;
}
