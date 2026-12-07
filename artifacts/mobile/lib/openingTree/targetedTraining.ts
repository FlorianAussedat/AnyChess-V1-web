/**
 * Lot 07 — targeted training perimeter from a tree node / branch.
 *
 * Learning: all compatible lines (including deactivated).
 * Review: only effectively activated lines.
 * Never silently widen when the pool is exhausted.
 *
 * Mid-line honesty: Récite ignores startPly today, so scopes from a mid-tree
 * node mark `exerciseStartsFromBeginning: true` and do not claim partial
 * credit unless engines actually consume a start ply.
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

export type TargetedTrainingMode = 'play' | 'recite';

export type TargetedTrainingScope = {
  kind: TargetedTrainingKind;
  selection: TargetedTrainingSelection;
  mode: TargetedTrainingMode;
  /** Lines that will be trained — frozen for the free-session perimeter. */
  lines: OpeningTreeLineRef[];
  /** Count before launch (same as lines.length). */
  lineCount: number;
  nodeId: string;
  /** Ply index of the selected node (0 = root / full lines). */
  startFromPly: number;
  /**
   * True when engines start at ply 0 even if the tree node is mid-line.
   * Hosts must surface this to the user — do not claim mid-line join credit.
   */
  exerciseStartsFromBeginning: boolean;
  /**
   * Only true when a real mid-line start + ledger partial credit is wired.
   * Currently always false (engines start from the beginning).
   */
  partialCreditFromJoin: boolean;
  /** OpeningSessionScope.lineKeys freeze for next-line. */
  lineKeys: string[];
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
  mode?: TargetedTrainingMode;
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
  // Engines (Récite especially) start at ply 0 — be honest about it.
  const exerciseStartsFromBeginning = true;
  const lineKeys = lines.map((l) => openingStatsLineKey(l.fileId, l.pathId));
  return {
    kind: input.kind,
    selection: input.selection,
    mode: input.mode ?? 'recite',
    lines,
    lineCount: lines.length,
    nodeId: input.node.id,
    startFromPly,
    exerciseStartsFromBeginning,
    partialCreditFromJoin: false,
    lineKeys,
  };
}

/** Eligible counts for the same node without launching. */
export function countTargetedEligibles(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  selection: TargetedTrainingSelection;
  pedagogicalStates?: ReadonlyMap<string, PedagogicalLineState>;
  frequentErrorLineKeys?: ReadonlySet<string>;
  explicitLineKeys?: readonly string[];
  foldersById?: ReadonlyMap<string, RepertoireFolder>;
  filesById?: ReadonlyMap<string, StoredPgnFile>;
  activationSnap?: OpeningReviewLineActivationSnapshot | null;
}): { learn: number; review: number } {
  const learn = buildTargetedTrainingScope({
    ...input,
    kind: 'learn',
  }).lineCount;
  const review = buildTargetedTrainingScope({
    ...input,
    kind: 'review',
  }).lineCount;
  return { learn, review };
}

/** Line keys with a frequent-error band at the given node performance map. */
export function frequentErrorLineKeysFromNodePerf(input: {
  node: OpeningTreeNode;
  perf: NodeMovePerformance | null | undefined;
}): Set<string> {
  if (!input.perf?.isFrequentError) return new Set();
  return new Set(input.node.lineKeysThrough);
}

/** Line keys that have frequent-error performance on any node of the forest. */
export function frequentErrorLineKeysFromForestPerf(
  perfByNode: ReadonlyMap<string, NodeMovePerformance>,
  forest: OpeningTreeForest,
): Set<string> {
  const out = new Set<string>();
  for (const [nodeId, perf] of perfByNode) {
    if (!perf.isFrequentError) continue;
    const node = forest.nodes.get(nodeId);
    if (!node) continue;
    for (const k of node.lineKeysThrough) out.add(k);
  }
  return out;
}
