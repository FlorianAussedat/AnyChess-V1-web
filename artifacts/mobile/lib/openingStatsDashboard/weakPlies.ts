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
import { resolveFenBeforePly } from './fenBeforePly.ts';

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
  /** FEN before the ply when stored or faithfully reconstructed; else null. */
  fenBefore: string | null;
};

export function buildWeakPlyRows(input: {
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
  lineKeySet: ReadonlySet<string>;
  limit?: number;
  minAsked?: number;
  /** Optional path SANs by line key for FEN reconstruction. */
  pathSansByLine?: ReadonlyMap<string, readonly string[]>;
}): OpeningWeakPlyRow[] {
  const minAsked = input.minAsked ?? 1;
  const limit = input.limit ?? 50;
  const modeSet = new Set(input.modes);
  const plies = aggregatePlyStats(input.events, { period: input.period }).filter((p) => {
    if (!modeSet.has(p.exerciseMode)) return false;
    if (p.timesAsked < minAsked) return false;
    return input.lineKeySet.has(openingStatsLineKey(p.fileId, p.pathId));
  });

  // Prefer a stored fenBefore from any event of this ply.
  const fenByPly = new Map<string, string>();
  for (const e of input.events) {
    if (!e.fenBefore) continue;
    const key = `${openingStatsLineKey(e.line.fileId, e.line.pathId)}:${e.exerciseMode}:${e.plyIndex}`;
    if (!fenByPly.has(key)) fenByPly.set(key, e.fenBefore);
  }

  const rows: OpeningWeakPlyRow[] = plies.map((p) => {
    const asked = p.timesAsked + 2;
    const bad = p.wrongLegal + p.revealedCount + 0.5 * p.hintsUsed;
    const fragility = bad / asked;
    const lineKey = openingStatsLineKey(p.fileId, p.pathId);
    const fenKey = `${lineKey}:${p.exerciseMode}:${p.plyIndex}`;
    let fenBefore = fenByPly.get(fenKey) ?? null;
    if (!fenBefore && input.pathSansByLine) {
      fenBefore = resolveFenBeforePly({
        fenBefore: null,
        pathSans: input.pathSansByLine.get(lineKey),
        plyIndex: p.plyIndex,
      });
    }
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
      lineKey,
      fenBefore,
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
