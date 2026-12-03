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
  /** Dominant mode (most asks) — provenance kept for detail views. */
  exerciseMode: OpeningExerciseModeId;
  /** All graded modes that contributed events for this ply (no double-count). */
  exerciseModes: OpeningExerciseModeId[];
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

  // Merge modes on the same line+ply so Play/Recite/Review do not double-count.
  type Acc = {
    fileId: string;
    pathId: string;
    plyIndex: number;
    expectedSan: string | null;
    timesAsked: number;
    firstTryCorrect: number;
    wrongLegal: number;
    hintsUsed: number;
    revealedCount: number;
    lastAttemptAtIso: string | null;
    responseSum: number;
    responseN: number;
    modes: Map<OpeningExerciseModeId, number>;
    lineKey: string;
    fenBefore: string | null;
  };
  const merged = new Map<string, Acc>();
  for (const p of plies) {
    const lineKey = openingStatsLineKey(p.fileId, p.pathId);
    const mergeKey = `${lineKey}:${p.plyIndex}`;
    const fenKey = `${lineKey}:${p.exerciseMode}:${p.plyIndex}`;
    let fenBefore = fenByPly.get(fenKey) ?? null;
    if (!fenBefore && input.pathSansByLine) {
      fenBefore = resolveFenBeforePly({
        fenBefore: null,
        pathSans: input.pathSansByLine.get(lineKey),
        plyIndex: p.plyIndex,
      });
    }
    let row = merged.get(mergeKey);
    if (!row) {
      row = {
        fileId: p.fileId,
        pathId: p.pathId,
        plyIndex: p.plyIndex,
        expectedSan: p.expectedSan,
        timesAsked: 0,
        firstTryCorrect: 0,
        wrongLegal: 0,
        hintsUsed: 0,
        revealedCount: 0,
        lastAttemptAtIso: null,
        responseSum: 0,
        responseN: 0,
        modes: new Map(),
        lineKey,
        fenBefore,
      };
      merged.set(mergeKey, row);
    }
    row.timesAsked += p.timesAsked;
    row.firstTryCorrect += p.firstTryCorrect;
    row.wrongLegal += p.wrongLegal;
    row.hintsUsed += p.hintsUsed;
    row.revealedCount += p.revealedCount;
    row.modes.set(p.exerciseMode, (row.modes.get(p.exerciseMode) ?? 0) + p.timesAsked);
    if (p.expectedSan && !row.expectedSan) row.expectedSan = p.expectedSan;
    if (fenBefore && !row.fenBefore) row.fenBefore = fenBefore;
    if (
      p.lastAttemptAtIso &&
      (!row.lastAttemptAtIso || p.lastAttemptAtIso > row.lastAttemptAtIso)
    ) {
      row.lastAttemptAtIso = p.lastAttemptAtIso;
    }
    if (p.meanResponseTimeMs != null && p.timesAsked > 0) {
      row.responseSum += p.meanResponseTimeMs * p.timesAsked;
      row.responseN += p.timesAsked;
    }
  }

  const rows: OpeningWeakPlyRow[] = [...merged.values()].map((p) => {
    const asked = p.timesAsked + 2;
    const bad = p.wrongLegal + p.revealedCount + 0.5 * p.hintsUsed;
    const fragility = bad / asked;
    const modesSorted = [...p.modes.entries()].sort((a, b) => b[1] - a[1]);
    const primary = modesSorted[0]?.[0] ?? 'recite-line';
    return {
      fileId: p.fileId,
      pathId: p.pathId,
      exerciseMode: primary,
      exerciseModes: modesSorted.map(([m]) => m),
      plyIndex: p.plyIndex,
      expectedSan: p.expectedSan,
      timesAsked: p.timesAsked,
      firstTryCorrect: p.firstTryCorrect,
      wrongLegal: p.wrongLegal,
      hintsUsed: p.hintsUsed,
      revealedCount: p.revealedCount,
      lastAttemptAtIso: p.lastAttemptAtIso,
      meanResponseTimeMs: p.responseN > 0 ? Math.round(p.responseSum / p.responseN) : null,
      fragility,
      lowSample: p.timesAsked < 3,
      lineKey: p.lineKey,
      fenBefore: p.fenBefore,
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
