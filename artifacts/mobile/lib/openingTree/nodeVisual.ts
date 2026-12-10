/**
 * Lot 07 — per-node visual state for knowledge / difficulty reading modes.
 *
 * Knowledge aggregates complete lines through the node (never claims the trunk
 * ply itself is « acquired » because one variant is). Mixed branches stay mixed.
 * Missing pedagogical rows count as unworked; empty coverage is unavailable.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  PedagogicalLineState,
  PedagogicalStateCounts,
  PedagogicalStateId,
} from '../openingPedagogy/types.ts';
import { countPedagogicalStates } from '../openingPedagogy/derivePedagogicalState.ts';
import type { OpeningTreeNode } from './types.ts';
import {
  TREE_DIFFICULTY_COLORS,
  TREE_KNOWLEDGE_COLORS,
  colorFromFirstTryErrorRate,
  firstTryErrorRate,
  type TreeDifficultyBand,
} from './readingMode.ts';
import type { NodeMovePerformance } from './nodeDifficulty.ts';

export type TreeKnowledgeVisual = {
  /** Exclusive counts over complete lines through the node. */
  counts: PedagogicalStateCounts;
  /**
   * Single color when all lines share one state; otherwise null (segmented /
   * mixed — caller must not paint the whole node « acquired »).
   */
  uniformState: PedagogicalStateId | null;
  /** Dominant state by count (tie-break: unworked < learning < consolidate < acquired). */
  dominantState: PedagogicalStateId;
  /**
   * Solid fill only when uniform. For mixed nodes prefer `segments` — do not
   * paint the whole chip with the dominant color.
   */
  color: string | null;
  mixed: boolean;
  /** True when the node has no through-lines to aggregate. */
  unavailable: boolean;
  /** Acquired / total lines for captions like « 11 / 20 acquises ». */
  acquiredLabel: { acquired: number; total: number };
  /** Segment widths 0–1 for mixed nodes (includes unworked). */
  segments: { state: PedagogicalStateId; ratio: number; color: string }[];
};

export type TreeDifficultyVisual = {
  band: TreeDifficultyBand;
  /** Lot 13C ter — node tint follows first-try error rate, not line mastery. */
  color: string;
  presentations: number;
  presentationsWithError: number;
  firstTryCorrect: number;
  firstTryDenominator: number;
  firstTryErrorRate: number | null;
};

const DOMINANCE: PedagogicalStateId[] = [
  'unworked',
  'learning',
  'consolidate',
  'acquired',
];

function emptyCounts(): PedagogicalStateCounts {
  return {
    unworked: 0,
    learning: 0,
    consolidate: 0,
    acquired: 0,
    total: 0,
  };
}

export function knowledgeVisualForNode(input: {
  node: OpeningTreeNode;
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>;
}): TreeKnowledgeVisual {
  const states: PedagogicalLineState[] = [];
  const seen = new Set<string>();
  for (const rev of input.node.lineRevisions) {
    const key = openingStatsLineKey(rev.fileId, rev.pathId);
    if (seen.has(key)) continue;
    seen.add(key);
    const st = input.pedagogicalStates.get(key);
    if (st) {
      states.push(st);
    } else {
      // Never-worked / missing projection → unworked (not « unavailable »).
      states.push({
        fileId: rev.fileId,
        pathId: rev.pathId,
        contentRevision: rev.contentRevision,
        state: 'unworked',
        independentRcaCount: 0,
        everAcquired: false,
        presentations: [],
        limitedHistoricalData: false,
        independentRcaNeeded: 0,
      });
    }
  }

  if (states.length === 0) {
    return {
      counts: emptyCounts(),
      uniformState: null,
      dominantState: 'unworked',
      color: null,
      mixed: false,
      unavailable: true,
      acquiredLabel: { acquired: 0, total: 0 },
      segments: [],
    };
  }

  const counts = countPedagogicalStates(states);
  const present = DOMINANCE.filter((s) => counts[s] > 0);
  const uniformState = present.length === 1 ? present[0]! : null;
  let dominantState: PedagogicalStateId = 'unworked';
  let best = -1;
  for (const s of DOMINANCE) {
    if (counts[s] > best) {
      best = counts[s];
      dominantState = s;
    }
  }
  const mixed = present.length > 1;
  const total = Math.max(1, counts.total);
  const segments = DOMINANCE.filter((s) => counts[s] > 0).map((state) => ({
    state,
    ratio: counts[state] / total,
    color: TREE_KNOWLEDGE_COLORS[state],
  }));
  return {
    counts,
    uniformState,
    dominantState,
    // Only expose a solid fill when every line shares one state.
    color: uniformState ? TREE_KNOWLEDGE_COLORS[uniformState] : null,
    mixed,
    unavailable: false,
    acquiredLabel: { acquired: counts.acquired, total: counts.total },
    segments,
  };
}

export function difficultyVisualFromPerformance(
  perf: NodeMovePerformance | null | undefined,
): TreeDifficultyVisual {
  if (!perf || perf.firstTryDenominator <= 0) {
    return {
      band: 'unknown',
      color: colorFromFirstTryErrorRate(null),
      presentations: perf?.presentations ?? 0,
      presentationsWithError: perf?.presentationsWithError ?? 0,
      firstTryCorrect: perf?.firstTryCorrect ?? 0,
      firstTryDenominator: 0,
      firstTryErrorRate: null,
    };
  }
  const rate = firstTryErrorRate(perf);
  return {
    band: perf.band,
    color: colorFromFirstTryErrorRate(rate),
    presentations: perf.presentations,
    presentationsWithError: perf.presentationsWithError,
    firstTryCorrect: perf.firstTryCorrect,
    firstTryDenominator: perf.firstTryDenominator,
    firstTryErrorRate: rate,
  };
}
