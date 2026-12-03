/**
 * Per-node mastery aggregates for the openings tree (PR08).
 * Each line is counted once in the node scope — no event double-counting.
 */
import {
  aggregateBranchMastery,
  type OpeningMasteryAggregate,
} from '../openingRevision/aggregates.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import { adaptiveStateKey } from '../openingRevision/reconstruct.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  acquiredPercent,
  countPedagogicalStates,
  type PedagogicalLineState,
} from '../openingPedagogy/index.ts';
import type {
  OpeningTreeForest,
  OpeningTreeNode,
  OpeningTreeNodeStats,
} from './types.ts';

export function buildOpeningTreeNodeStats(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  nowMs?: number;
  /** Full-line pedagogical states — aggregated for descendant complete lines. */
  pedagogicalStates?: ReadonlyMap<string, PedagogicalLineState>;
}): OpeningTreeNodeStats {
  const nowMs = input.nowMs ?? Date.now();
  const lines = input.node.lineRevisions;
  const aggregate: OpeningMasteryAggregate = aggregateBranchMastery({
    states: input.masteryStates,
    lines,
    mode: input.mode,
    nowMs,
  });

  // Lines with no reconstructed state count as never evaluated for this mode.
  const withState = new Set(
    lines
      .filter((line) =>
        input.masteryStates.has(
          adaptiveStateKey(
            line.fileId,
            line.pathId,
            input.mode,
            line.contentRevision,
          ),
        ),
      )
      .map((l) => openingStatsLineKey(l.fileId, l.pathId)),
  );
  const neverEvaluated = Math.max(0, lines.length - withState.size);

  let pedagogy: OpeningTreeNodeStats['pedagogy'];
  if (input.pedagogicalStates) {
    // Aggregate pedagogical states of complete lines through this node.
    // Effectifs/proportions — never claim the trunk ply itself is acquired.
    const states: PedagogicalLineState[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      const key = openingStatsLineKey(line.fileId, line.pathId);
      if (seen.has(key)) continue;
      seen.add(key);
      const st = input.pedagogicalStates.get(key);
      if (st) states.push(st);
    }
    const counts = countPedagogicalStates(states);
    pedagogy = {
      unworked: counts.unworked,
      learning: counts.learning,
      acquired: counts.acquired,
      consolidate: counts.consolidate,
      acquiredPercent: acquiredPercent(counts),
    };
  }

  return {
    ...aggregate,
    // Prefer exclusive-ish presentation: new includes never-evaluated lines
    // without inventing a 0% score.
    new: Math.max(aggregate.new, neverEvaluated),
    lineCount: input.node.lineKeysThrough.length,
    endingLineCount: input.node.lineKeysEnding.length,
    continuationCount: input.node.childIds.length,
    neverEvaluated,
    mode: input.mode,
    pedagogy,
  };
}

export function linesForNode(
  forest: OpeningTreeForest,
  node: OpeningTreeNode,
): typeof forest.lines {
  const keys = new Set(node.lineKeysThrough);
  return forest.lines.filter((l) =>
    keys.has(openingStatsLineKey(l.fileId, l.pathId)),
  );
}
