/**
 * Weak-ply ranking with proportion-based fragility (PR07).
 * Small samples are flagged; never invents ply stats without events.
 */
import { aggregatePlyStats, type StatsPeriod } from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
} from '../openingStats/types.ts';

export type OpeningWeakPlyRow = {
  fileId: string;
  pathId: string;
  exerciseMode: OpeningExerciseModeId;
  plyIndex: number;
  expectedSan: string | null;
  timesAsked: number;
  firstTryCorrect: number;
  wrongLegal: number;
  hintsUsed: number;
  revealedCount: number;
  lastAttemptAtIso: string | null;
  meanResponseTimeMs: number | null;
  /** Proportion of bad outcomes (wrong + reveal + 0.5*hint) with Bayesian prior. */
  fragility: number;
  lowSample: boolean;
  lineKey: string;
};

export function buildWeakPlyRows(input: {
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
  limit?: number;
  minAsked?: number;
}): OpeningWeakPlyRow[] {
  const minAsked = input.minAsked ?? 1;
  const limit = input.limit ?? 50;
  const modeSet = new Set(input.modes);
  const plies = aggregatePlyStats(input.events, { period: input.period }).filter((p) => {
    if (!modeSet.has(p.exerciseMode)) return false;
    if (p.timesAsked < minAsked) return false;
    return input.lineKeySet.has(openingStatsLineKey(p.fileId, p.pathId));
  });

  const rows: OpeningWeakPlyRow[] = plies.map((p) => {
    const asked = p.timesAsked + 2;
    const bad = p.wrongLegal + p.revealedCount + 0.5 * p.hintsUsed;
    const fragility = bad / asked;
    return {
      fileId: p.fileId,
      pathId: p.pathId,
      exerciseMode: p.exerciseMode,
      plyIndex: p.plyIndex,
      expectedSan: p.expectedSan,
      timesAsked: p.timesAsked,
      firstTryCorrect: p.firstTryCorrect,
      wrongLegal: p.wrongLegal,
      hintsUsed: p.hintsUsed,
      revealedCount: p.revealedCount,
      lastAttemptAtIso: p.lastAttemptAtIso,
      meanResponseTimeMs: p.meanResponseTimeMs,
      fragility,
      lowSample: p.timesAsked < 3,
      lineKey: openingStatsLineKey(p.fileId, p.pathId),
    };
  });

  rows.sort(
    (a, b) =>
      b.fragility - a.fragility ||
      b.wrongLegal - a.wrongLegal ||
      a.lineKey.localeCompare(b.lineKey) ||
      a.plyIndex - b.plyIndex,
  );
  return rows.slice(0, limit);
}
