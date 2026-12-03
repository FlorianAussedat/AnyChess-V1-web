/**
 * Complementary repertoire indicators: discovered + soon-acquired.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { PedagogicalLineState } from './types.ts';
import { PEDAGOGY_ACQUIRED_RCA_REQUIRED, PEDAGOGY_INDEPENDENT_GAP_MS } from './config.ts';

export type RepertoireDiscovery = {
  discovered: number;
  total: number;
  discoveredPercent: number | null;
  acquired: number;
  acquiredPercent: number | null;
};

export type SoonAcquiredLine = {
  fileId: string;
  pathId: string;
  independentRcaCount: number;
  independentRcaNeeded: number;
  /** Earliest ISO when the next independent RCA can be credited (gap). */
  nextIndependentEligibleAtIso: string | null;
  /** True when the 18h gap has already elapsed (or never started). */
  eligibleNow: boolean;
};

export type SoonAcquiredInsight = {
  total: number;
  eligibleNow: number;
  waitingGap: number;
  lines: SoonAcquiredLine[];
};

export function buildRepertoireDiscovery(
  states: Iterable<PedagogicalLineState>,
): RepertoireDiscovery {
  let total = 0;
  let discovered = 0;
  let acquired = 0;
  for (const s of states) {
    total += 1;
    if (s.state === 'acquired') acquired += 1;
    const worked =
      s.state !== 'unworked' ||
      s.limitedHistoricalData ||
      s.presentations.some((p) => p.kind !== 'ignored');
    if (worked) discovered += 1;
  }
  return {
    discovered,
    total,
    discoveredPercent: total > 0 ? (100 * discovered) / total : null,
    acquired,
    acquiredPercent: total > 0 ? (100 * acquired) / total : null,
  };
}

export function buildSoonAcquiredInsight(
  states: Iterable<PedagogicalLineState>,
  nowMs: number = Date.now(),
): SoonAcquiredInsight {
  const lines: SoonAcquiredLine[] = [];
  for (const s of states) {
    if (s.state !== 'learning') continue;
    if (s.independentRcaCount !== PEDAGOGY_ACQUIRED_RCA_REQUIRED - 1) continue;
    const lastIndependent = [...s.presentations]
      .reverse()
      .find((p) => p.countsAsIndependentRca);
    const nextAtMs = lastIndependent
      ? lastIndependent.atMs + PEDAGOGY_INDEPENDENT_GAP_MS
      : null;
    const eligibleNow = nextAtMs == null || nowMs >= nextAtMs;
    lines.push({
      fileId: s.fileId,
      pathId: s.pathId,
      independentRcaCount: s.independentRcaCount,
      independentRcaNeeded: s.independentRcaNeeded,
      nextIndependentEligibleAtIso:
        nextAtMs != null ? new Date(nextAtMs).toISOString() : null,
      eligibleNow,
    });
  }
  lines.sort((a, b) => {
    if (a.eligibleNow !== b.eligibleNow) return a.eligibleNow ? -1 : 1;
    return openingStatsLineKey(a.fileId, a.pathId).localeCompare(
      openingStatsLineKey(b.fileId, b.pathId),
    );
  });
  return {
    total: lines.length,
    eligibleNow: lines.filter((l) => l.eligibleNow).length,
    waitingGap: lines.filter((l) => !l.eligibleNow).length,
    lines,
  };
}
