/**
 * « À travailler aujourd’hui » — orthogonal categories (may overlap; never sum).
 */
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { FrequentErrorCandidate } from '../openingStatsDashboard/frequentErrorCandidates.ts';
import type { PedagogicalLineState } from './types.ts';

export type TodayWorkBuckets = {
  /** SRS due lines (orthogonal to pedagogical state). */
  dueLineKeys: string[];
  consolidateLineKeys: string[];
  unworkedLineKeys: string[];
  /** Current frequent-error ply keys (`file:path:rev:ply`). */
  frequentErrorKeys: string[];
};

export function buildTodayWorkBuckets(input: {
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>;
  masteryStates: Iterable<OpeningAdaptiveMasteryState>;
  frequentErrors: readonly FrequentErrorCandidate[];
}): TodayWorkBuckets {
  const dueLineKeys: string[] = [];
  const seenDue = new Set<string>();
  for (const s of input.masteryStates) {
    if (s.status !== 'due') continue;
    const key = openingStatsLineKey(s.fileId, s.pathId);
    if (seenDue.has(key)) continue;
    seenDue.add(key);
    dueLineKeys.push(key);
  }

  const consolidateLineKeys: string[] = [];
  const unworkedLineKeys: string[] = [];
  for (const [key, st] of input.pedagogicalStates) {
    if (st.state === 'consolidate') consolidateLineKeys.push(key);
    if (st.state === 'unworked') unworkedLineKeys.push(key);
  }

  const frequentErrorKeys = input.frequentErrors
    .filter((c) => c.status === 'current')
    .map(
      (c) =>
        `${openingStatsLineKey(c.fileId, c.pathId)}:${c.contentRevision}:${c.plyIndex}`,
    );

  return {
    dueLineKeys,
    consolidateLineKeys,
    unworkedLineKeys,
    frequentErrorKeys,
  };
}
