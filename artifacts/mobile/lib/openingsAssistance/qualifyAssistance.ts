/**
 * Map assistance usage onto opening-stats / adaptive mastery fields.
 *
 * Contract:
 * - hint → hintsUsed (+ assisted when the ply is later solved)
 * - reveal-move → revealedCount
 * - reveal-line → fullSolutionRequested (+ revealed when any move was shown)
 *
 * Unknown / missing historical counters stay null — never invent zeros that
 * would reclassify an attempt.
 */

export type OpeningAssistanceCounters = {
  hintsUsed: number;
  revealedMoveCount: number;
  fullSolutionRequested: boolean;
};

export type OpeningAssistanceStatsPatch = {
  hintsUsed: number;
  revealedCount: number;
  assistedCorrect: number;
  fullSolutionRequested: boolean;
};

export function emptyAssistanceCounters(): OpeningAssistanceCounters {
  return {
    hintsUsed: 0,
    revealedMoveCount: 0,
    fullSolutionRequested: false,
  };
}

/**
 * Build the stats fields that qualify the attempt for SRS / pedagogy.
 * Does not invent autonomy when assistance was used.
 */
export function qualifyAssistanceForStats(
  counters: OpeningAssistanceCounters,
  opts: { assistedCorrectPlies?: number } = {},
): OpeningAssistanceStatsPatch {
  const hintsUsed = Math.max(0, counters.hintsUsed);
  const revealedCount = Math.max(0, counters.revealedMoveCount);
  const assistedCorrect = Math.max(
    0,
    opts.assistedCorrectPlies ?? (hintsUsed > 0 ? hintsUsed : 0),
  );
  return {
    hintsUsed,
    revealedCount:
      revealedCount + (counters.fullSolutionRequested && revealedCount === 0 ? 1 : 0),
    assistedCorrect,
    fullSolutionRequested: counters.fullSolutionRequested === true,
  };
}
