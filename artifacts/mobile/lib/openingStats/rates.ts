/**
 * Success-rate helpers — never invent 0% / 100% on empty denominators.
 */
import type { OpeningAttemptOutcome, OpeningStatsRates } from './types.ts';

export function isEvaluatedMoveOutcome(outcome: OpeningAttemptOutcome): boolean {
  return (
    outcome === 'correct-first-try' ||
    outcome === 'correct-after-error' ||
    outcome === 'correct-assisted' ||
    outcome === 'correct-after-reveal' ||
    outcome === 'revealed' ||
    outcome === 'wrong-legal'
  );
}

export function isTechnicalOutcome(outcome: OpeningAttemptOutcome): boolean {
  return outcome === 'invalid-input' || outcome === 'technical-error';
}

export function rateOrNull(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

export function computeOpeningStatsRates(input: {
  evaluatedMoves: number;
  firstTryCorrect: number;
  autonomousCorrect: number;
  assistedCorrect: number;
  revealedCount: number;
}): OpeningStatsRates {
  const d = Math.max(0, Math.floor(input.evaluatedMoves));
  return {
    evaluatedMoves: d,
    firstTryRate: rateOrNull(input.firstTryCorrect, d),
    autonomousRate: rateOrNull(input.autonomousCorrect, d),
    assistedRate: rateOrNull(input.assistedCorrect, d),
    revealRate: rateOrNull(input.revealedCount, d),
  };
}

/** Prefer weighted totals — never average percentages. */
export function mergeRates(
  parts: readonly OpeningStatsRates[],
): OpeningStatsRates {
  let evaluated = 0;
  let first = 0;
  let auto = 0;
  let assisted = 0;
  let revealed = 0;
  for (const p of parts) {
    evaluated += p.evaluatedMoves;
    if (p.firstTryRate != null) first += p.firstTryRate * p.evaluatedMoves;
    if (p.autonomousRate != null) auto += p.autonomousRate * p.evaluatedMoves;
    if (p.assistedRate != null) assisted += p.assistedRate * p.evaluatedMoves;
    if (p.revealRate != null) revealed += p.revealRate * p.evaluatedMoves;
  }
  return computeOpeningStatsRates({
    evaluatedMoves: evaluated,
    firstTryCorrect: first,
    autonomousCorrect: auto,
    assistedCorrect: assisted,
    revealedCount: revealed,
  });
}
