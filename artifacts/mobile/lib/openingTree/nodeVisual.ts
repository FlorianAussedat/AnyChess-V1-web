/**
 * Lot 07 — per-node visual state for knowledge / difficulty reading modes.
 *
 * Knowledge aggregates complete lines through the node (never claims the trunk
 * ply itself is « acquired » because one variant is). Mixed branches stay mixed.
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
  TREE_FREQUENT_ERROR_MIN_PRESENTATIONS,
  TREE_KNOWLEDGE_COLORS,
  TREE_SOLID_MIN_PRESENTATIONS,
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
  color: string;
  mixed: boolean;
  /** Segment widths 0–1 for mixed nodes (same order as TREE_KNOWLEDGE_ORDER). */
  segments: { state: PedagogicalStateId; ratio: number; color: string }[];
};

export type TreeDifficultyVisual = {
  band: TreeDifficultyBand;
  color: string;
  presentations: number;
  presentationsWithError: number;
  firstTryCorrect: number;
  firstTryDenominator: number;
};

const DOMINANCE: PedagogicalStateId[] = [
  'unworked',
  'learning',
  'consolidate',
  'acquired',
];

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
    if (st) states.push(st);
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
    color: TREE_KNOWLEDGE_COLORS[uniformState ?? dominantState],
    mixed,
    segments,
  };
}

export function difficultyVisualFromPerformance(
  perf: NodeMovePerformance | null | undefined,
): TreeDifficultyVisual {
  if (!perf || perf.presentations <= 0) {
    return {
      band: 'unknown',
      color: TREE_DIFFICULTY_COLORS.unknown,
      presentations: 0,
      presentationsWithError: 0,
      firstTryCorrect: 0,
      firstTryDenominator: 0,
    };
  }
  let band: TreeDifficultyBand = 'unknown';
  if (perf.presentationsWithError >= TREE_FREQUENT_ERROR_MIN_PRESENTATIONS) {
    band = 'frequent';
  } else if (perf.presentationsWithError > 0) {
    band = 'caution';
  } else if (perf.presentations >= TREE_SOLID_MIN_PRESENTATIONS) {
    band = 'solid';
  } else {
    band = 'unknown';
  }
  return {
    band,
    color: TREE_DIFFICULTY_COLORS[band],
    presentations: perf.presentations,
    presentationsWithError: perf.presentationsWithError,
    firstTryCorrect: perf.firstTryCorrect,
    firstTryDenominator: perf.firstTryDenominator,
  };
}
