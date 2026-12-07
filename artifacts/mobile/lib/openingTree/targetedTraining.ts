/**
 * Lot 07 — targeted training perimeter from a tree node / branch.
 *
 * Learning: all compatible lines (including deactivated).
 * Review: only effectively activated lines.
 * Never silently widen when the pool is exhausted.
 */
import type { PedagogicalLineState, PedagogicalStateId } from '../openingPedagogy/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { isLineEffectivelyActivatedForReview } from '../repertoire/effectiveReviewActivation.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import type { OpeningTreeForest, OpeningTreeLineRef, OpeningTreeNode } from './types.ts';
import { linesForNode } from './nodeStats.ts';
import type { NodeMovePerformance } from './nodeDifficulty.ts';

export type TargetedTrainingKind = 'learn' | 'review';

export type TargetedTrainingSelection =
  | 'all-branch'
  | 'consolidate'
  | 'frequent-errors'
  | 'unworked'
  | 'explicit';

export type TargetedTrainingScope = {
  kind: TargetedTrainingKind;
  selection: TargetedTrainingSelection;
  /** Lines that will be trained — frozen for the free-session perimeter. */
  lines: OpeningTreeLineRef[];
  /** Count before launch (same as lines.length). */
  lineCount: number;
  nodeId: string;
  /** Ply index of the selected node (0 = root / full lines). */
  startFromPly: number;
  /**
   * When startFromPly > 0, hosts must not grant full SRS credit for unevaluated
   * prefix plies (Lot 04 partial-from-join semantics).
   */
  partialCreditFromJoin: boolean;
};

function filterByPedagogy(
  lines: readonly OpeningTreeLineRef[],
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>,
  want: PedagogicalStateId,
): OpeningTreeLineRef[] {
  return lines.filter((line) => {
    const st = pedagogicalStates.get(openingStatsLineKey(line.fileId, line.pathId));
    return st?.state === want;
  });
}

export function buildTargetedTrainingScope(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  kind: TargetedTrainingKind;
  selection: TargetedTrainingSelection;
  pedagogicalStates?: ReadonlyMap<string, PedagogicalLineState>;
  /** lineKey → has frequent error somewhere on the line (or at this node). */
  frequentErrorLineKeys?: ReadonlySet<string>;
  /** Optional explicit subset (selection === 'explicit'). */
  explicitLineKeys?: readonly string[];
  foldersById?: ReadonlyMap<string, RepertoireFolder>;
  filesById?: ReadonlyMap<string, StoredPgnFile>;
  activationSnap?: OpeningReviewLineActivationSnapshot | null;
}): TargetedTrainingScope {
  let lines = linesForNode(input.forest, input.node);

  if (input.selection === 'explicit' && input.explicitLineKeys) {
    const want = new Set(input.explicitLineKeys);
    lines = lines.filter((l) => want.has(openingStatsLineKey(l.fileId, l.pathId)));
  } else if (input.selection === 'consolidate' && input.pedagogicalStates) {
    lines = filterByPedagogy(lines, input.pedagogicalStates, 'consolidate');
  } else if (input.selection === 'unworked' && input.pedagogicalStates) {
    // Learning-only: never-worked lines.
    lines = filterByPedagogy(lines, input.pedagogicalStates, 'unworked');
  } else if (input.selection === 'frequent-errors' && input.frequentErrorLineKeys) {
    lines = lines.filter((l) =>
      input.frequentErrorLineKeys!.has(openingStatsLineKey(l.fileId, l.pathId)),
    );
  }

  if (input.kind === 'review') {
    const folders = input.foldersById;
    const files = input.filesById;
    const snap = input.activationSnap;
    lines = lines.filter((line) => {
      if (!folders || !files) return false;
      return isLineEffectivelyActivatedForReview(
        snap,
        folders.get(line.folderId),
        files.get(line.fileId),
        line.pathId,
      );
    });
  }
  // learn: keep deactivated lines — do not gate on activation.

  const startFromPly = Math.max(0, input.node.plyIndex);
  return {
    kind: input.kind,
    selection: input.selection,
    lines,
    lineCount: lines.length,
    nodeId: input.node.id,
    startFromPly,
    partialCreditFromJoin: startFromPly > 0,
  };
}

/** Line keys with a frequent-error band at the given node performance map. */
export function frequentErrorLineKeysFromNodePerf(input: {
  node: OpeningTreeNode;
  perf: NodeMovePerformance | null | undefined;
}): Set<string> {
  if (!input.perf?.isFrequentError) return new Set();
  return new Set(input.node.lineKeysThrough);
}
