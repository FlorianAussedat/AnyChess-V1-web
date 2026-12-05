/**
 * Per-attempt Review counters for a theoretical line.
 *
 * Only the reviewed side's moves count. Opponent book replies are ignored.
 * Errors and reveals are stored by ply so undo cannot erase them, and several
 * wrong tries on the same move still count as one error-move.
 *
 * Snapshot exposes ply lists (additive) so opening-stats can persist faithful
 * per-ply events without inventing outcomes. Mastery still uses the aggregate
 * counts / isSuccess only.
 */
import type { OpeningRevisionResult } from './openingMastery.ts';

export type ReviewSide = 'w' | 'b';

export type OpeningReviewAttemptSnapshot = {
  userMovesToFind: number;
  errorMoveCount: number;
  revealedMoveCount: number;
  /** Distinct plies where a partial hint was requested. */
  hintsUsed: number;
  revealedContinuation: boolean;
  isSuccess: boolean;
  /** Sorted unique plies where a book deviation was recorded. */
  errorPlies: number[];
  /** Sorted unique plies where the expected move was revealed. */
  revealedPlies: number[];
  /** Sorted unique plies where a partial hint was used. */
  hintPlies: number[];
  /** Proposed SAN at first error for a ply, when captured. */
  errorProposedSans: Record<number, string>;
  /** Raw wrong attempts by ply for statistics. Mastery still uses unique plies. */
  wrongAttemptsByPly?: Record<number, number>;
};

export function countUserMovesToFind(
  pathSans: readonly string[],
  side: ReviewSide,
): number {
  return pathSans.filter((_, index) =>
    side === 'w' ? index % 2 === 0 : index % 2 === 1,
  ).length;
}

export function emptyReviewAttemptSnapshot(
  userMovesToFind = 0,
): OpeningReviewAttemptSnapshot {
  return {
    userMovesToFind,
    errorMoveCount: 0,
    revealedMoveCount: 0,
    hintsUsed: 0,
    revealedContinuation: false,
    isSuccess: userMovesToFind >= 0,
    errorPlies: [],
    revealedPlies: [],
    hintPlies: [],
    errorProposedSans: {},
  };
}

export class OpeningReviewAttempt {
  private readonly wrongAttemptsByPly = new Map<number, number>();
  private readonly revealedPlies = new Set<number>();
  private readonly hintPlies = new Set<number>();
  private readonly errorProposedSans = new Map<number, string>();
  private revealedContinuation = false;
  readonly userMovesToFind: number;

  constructor(userMovesToFind: number) {
    this.userMovesToFind = userMovesToFind;
  }

  markError(ply: number, proposedSan?: string | null): void {
    this.wrongAttemptsByPly.set(ply, (this.wrongAttemptsByPly.get(ply) ?? 0) + 1);
    const san = proposedSan?.trim();
    if (san && !this.errorProposedSans.has(ply)) {
      this.errorProposedSans.set(ply, san);
    }
  }

  markHint(ply: number): void {
    this.hintPlies.add(ply);
  }

  markReveal(ply: number): void {
    this.revealedPlies.add(ply);
  }

  markContinuationRevealed(): void {
    this.revealedContinuation = true;
  }

  /** Restore counters after a parked course visit / remount (same attempt). */
  restoreFromSnapshot(snap: Partial<OpeningReviewAttemptSnapshot>): void {
    for (const ply of snap.errorPlies ?? []) {
      const proposed = snap.errorProposedSans?.[ply];
      const attempts = snap.wrongAttemptsByPly?.[ply] ?? 1;
      for (let i = 0; i < attempts; i += 1) {
        this.markError(ply, i === 0 ? proposed : null);
      }
    }
    for (const ply of snap.hintPlies ?? []) this.markHint(ply);
    for (const ply of snap.revealedPlies ?? []) this.markReveal(ply);
    if (snap.revealedContinuation) this.markContinuationRevealed();
  }

  snapshot(): OpeningReviewAttemptSnapshot {
    const errorMoveCount = this.wrongAttemptsByPly.size;
    const revealedMoveCount = this.revealedPlies.size;
    const hintsUsed = this.hintPlies.size;
    const errorProposedSans: Record<number, string> = {};
    for (const [ply, san] of this.errorProposedSans) {
      errorProposedSans[ply] = san;
    }
    return {
      userMovesToFind: this.userMovesToFind,
      errorMoveCount,
      revealedMoveCount,
      hintsUsed,
      revealedContinuation: this.revealedContinuation,
      isSuccess:
        errorMoveCount === 0 &&
        revealedMoveCount === 0 &&
        hintsUsed === 0 &&
        !this.revealedContinuation,
      errorPlies: [...this.wrongAttemptsByPly.keys()].sort((a, b) => a - b),
      revealedPlies: [...this.revealedPlies].sort((a, b) => a - b),
      hintPlies: [...this.hintPlies].sort((a, b) => a - b),
      errorProposedSans,
      wrongAttemptsByPly: Object.fromEntries(this.wrongAttemptsByPly),
    };
  }
}

export function reviewResultFromAttempt(
  snap: OpeningReviewAttemptSnapshot,
): OpeningRevisionResult {
  return snap.isSuccess ? 'success' : 'failure';
}
