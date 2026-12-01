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
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTreeForest, OpeningTreeNode, OpeningTreeNodeStats } from './types.ts';

export function buildOpeningTreeNodeStats(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  nowMs?: number;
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
      .filter((l) => {
        const key = `${l.fileId}:${l.pathId}:${input.mode}:${l.contentRevision}`;
        // adaptiveStateKey format — use lookup via aggregateBranchMastery side effect
        return [...input.masteryStates.values()].some(
          (s) =>
            s.fileId === l.fileId &&
            s.pathId === l.pathId &&
            s.exerciseMode === input.mode &&
            s.contentRevision === l.contentRevision,
        );
      })
      .map((l) => openingStatsLineKey(l.fileId, l.pathId)),
  );
  const neverEvaluated = Math.max(0, lines.length - withState.size);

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
  };
}

export function linesForNode(
  forest: OpeningTreeForest,
  node: OpeningTreeNode,
): typeof forest.lines {
  const keys = new Set(node.lineKeysThrough);
  return forest.lines.filter((l) => keys.has(openingStatsLineKey(l.fileId, l.pathId)));
}
