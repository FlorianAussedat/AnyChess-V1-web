/**
 * Weak plies scoped to lines through a tree node (PR08).
 */
import { buildWeakPlyRows, type OpeningWeakPlyRow } from '../openingStatsDashboard/weakPlies.ts';
import type { OpeningMoveAttemptEvent, OpeningExerciseModeId } from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTreeForest, OpeningTreeNode } from './types.ts';
import { linesForNode } from './nodeStats.ts';

export function buildOpeningTreeNodeWeakPlies(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  events: readonly OpeningMoveAttemptEvent[];
  mode: OpeningExerciseModeId;
  limit?: number;
}): OpeningWeakPlyRow[] {
  const lines = linesForNode(input.forest, input.node);
  const lineKeySet = new Set(lines.map((l) => openingStatsLineKey(l.fileId, l.pathId)));
  const pathSansByLine = new Map(
    lines.map((l) => [openingStatsLineKey(l.fileId, l.pathId), l.pathSans] as const),
  );
  return buildWeakPlyRows({
    events: input.events,
    period: { kind: 'all' },
    modes: [input.mode],
    lineKeySet,
    limit: input.limit ?? 12,
    pathSansByLine,
  }).filter((row) => {
    // Only show weak plies that occur at or before this node depth when
    // reconstructing from path — still attribute to the line identity.
    return lineKeySet.has(row.lineKey);
  });
}
