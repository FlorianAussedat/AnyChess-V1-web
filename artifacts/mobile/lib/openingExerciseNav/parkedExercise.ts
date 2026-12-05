/**
 * Park an in-progress openings exercise while the user visits the course or
 * analyzer, then resume without duplicating the attempt in stats.
 *
 * Distinct from EphemeralOpeningSession (which selects which line to train):
 * this holds the live attempt identity + cursor so “Voir le cours” is a
 * round-trip, not a new session.
 */

export type ParkedOpeningExerciseAttempt = {
  /** Stable attempt / stats session id — reuse on return. */
  attemptId: string;
  mode: 'play' | 'recite-line';
  origin: 'review' | 'study' | 'folder' | 'tree' | 'stats' | 'unknown';
  fileId: string;
  folderId: string;
  pathId: string;
  pathSans: string[];
  /** 0-based ply of the expected / error move when leaving. */
  focusPly: number;
  /** Reader / study node id when known. */
  nodeId?: string | null;
  /** Side the user trains. */
  side: 'white' | 'black';
  /** True once this attempt has been written to the stats ledger. */
  attemptPersisted: boolean;
  /** Assistance already used before leaving (carry back). */
  hintsUsed: number;
  revealedMoveCount: number;
  fullSolutionRequested: boolean;
  /** Recite: board was still hidden. */
  boardHidden: boolean;
  parkedAtMs: number;
};

let parked: ParkedOpeningExerciseAttempt | null = null;

export function parkOpeningExerciseAttempt(
  attempt: ParkedOpeningExerciseAttempt,
): void {
  parked = { ...attempt, parkedAtMs: attempt.parkedAtMs || Date.now() };
}

export function peekParkedOpeningExerciseAttempt(): ParkedOpeningExerciseAttempt | null {
  return parked;
}

export function takeParkedOpeningExerciseAttempt(): ParkedOpeningExerciseAttempt | null {
  const current = parked;
  parked = null;
  return current;
}

export function clearParkedOpeningExerciseAttempt(): void {
  parked = null;
}

export function __resetParkedOpeningExerciseForTests(): void {
  parked = null;
}

/** Study deep-link params for the exact variant + ply. */
export function buildViewCourseHref(input: {
  fileId: string;
  folderId?: string;
  pathId?: string;
  nodeId?: string | null;
  ply?: number;
  returnTo?: 'play' | 'continue';
}): string {
  const q = new URLSearchParams();
  q.set('fileId', input.fileId);
  if (input.folderId) q.set('folderId', input.folderId);
  if (input.pathId) q.set('pathId', input.pathId);
  if (input.nodeId) q.set('nodeId', input.nodeId);
  if (input.ply != null && Number.isFinite(input.ply)) {
    q.set('ply', String(Math.max(0, Math.floor(input.ply))));
  }
  if (input.returnTo) q.set('returnTo', input.returnTo);
  q.set('from', 'exercise');
  return `/openings/study?${q.toString()}`;
}
