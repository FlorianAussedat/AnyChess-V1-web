/**
 * Lot 13C ter — pedagogical perimeter filtering for the interactive tree.
 *
 * Filters complete repertoire lines (never hides cells only). Ancestor plies stay
 * visible via a line-based forest rebuild. Does not mutate SRS or activations.
 */
import { adaptiveStateKey } from '../openingRevision/reconstruct.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type { PedagogicalLineState } from '../openingPedagogy/types.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  isLineActivatedForReview,
  type OpeningReviewLineActivationSnapshot,
} from '../repertoire/openingReviewLineActivation.ts';
import { buildOpeningTree } from './buildTree.ts';
import type { OpeningTreeForest, OpeningTreeLineRef } from './types.ts';

export type OpeningTreePedagogicalPerimeterId =
  | 'all'
  | 'activated-review'
  | 'not-activated'
  | 'to-discover'
  | 'in-learning'
  | 'to-consolidate'
  | 'acquired'
  | 'review-due'
  | 'frequent-errors';

export const OPENING_TREE_PEDAGOGICAL_PERIMETERS: readonly OpeningTreePedagogicalPerimeterId[] =
  [
    'all',
    'activated-review',
    'not-activated',
    'to-discover',
    'in-learning',
    'to-consolidate',
    'acquired',
    'review-due',
    'frequent-errors',
  ] as const;

export type PedagogicalPerimeterContext = {
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>;
  activationSnap: OpeningReviewLineActivationSnapshot | null | undefined;
  masteryStates: ReadonlyMap<string, OpeningAdaptiveMasteryState>;
  masteryMode: OpeningExerciseModeId;
  frequentErrorLineKeys: ReadonlySet<string>;
  nowMs?: number;
};

function pedagogicalStateForLine(
  states: ReadonlyMap<string, PedagogicalLineState>,
  fileId: string,
  pathId: string,
): PedagogicalLineState['state'] {
  return states.get(openingStatsLineKey(fileId, pathId))?.state ?? 'unworked';
}

function masteryForLine(
  ctx: PedagogicalPerimeterContext,
  line: Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'contentRevision'>,
): OpeningAdaptiveMasteryState | undefined {
  const key = adaptiveStateKey(
    line.fileId,
    line.pathId,
    ctx.masteryMode,
    line.contentRevision,
  );
  return ctx.masteryStates.get(key);
}

function isReviewDue(
  ctx: PedagogicalPerimeterContext,
  line: OpeningTreeLineRef,
  activated: boolean,
): boolean {
  if (!activated) return false;
  const mastery = masteryForLine(ctx, line);
  if (!mastery?.nextDueAtIso) return false;
  const nowMs = ctx.nowMs ?? Date.now();
  return Date.parse(mastery.nextDueAtIso) <= nowMs;
}

/** Whether one repertoire line belongs in the selected pedagogical perimeter. */
export function lineMatchesPedagogicalPerimeter(
  line: OpeningTreeLineRef,
  perimeter: OpeningTreePedagogicalPerimeterId,
  ctx: PedagogicalPerimeterContext,
): boolean {
  if (perimeter === 'all') return true;
  const lineKey = openingStatsLineKey(line.fileId, line.pathId);
  const ped = pedagogicalStateForLine(ctx.pedagogicalStates, line.fileId, line.pathId);
  const activated = isLineActivatedForReview(
    ctx.activationSnap,
    line.fileId,
    line.pathId,
  );

  switch (perimeter) {
    case 'activated-review':
      return activated;
    case 'not-activated':
      return !activated;
    case 'to-discover':
      return !activated && ped === 'unworked';
    case 'in-learning':
      return ped === 'learning';
    case 'to-consolidate':
      return ped === 'consolidate';
    case 'acquired':
      return ped === 'acquired';
    case 'review-due':
      return isReviewDue(ctx, line, activated);
    case 'frequent-errors':
      return ctx.frequentErrorLineKeys.has(lineKey);
    default:
      return true;
  }
}

export function filterLinesByPedagogicalPerimeter(
  lines: readonly OpeningTreeLineRef[],
  perimeter: OpeningTreePedagogicalPerimeterId,
  ctx: PedagogicalPerimeterContext,
): OpeningTreeLineRef[] {
  if (perimeter === 'all') return lines.slice();
  return lines.filter((line) =>
    lineMatchesPedagogicalPerimeter(line, perimeter, ctx),
  );
}

/**
 * Rebuild the forest from perimeter-filtered lines (ancestors preserved).
 * Skipped-line metadata from the source forest is copied for filtered keys.
 */
export function filterForestByPedagogicalPerimeter(input: {
  source: OpeningTreeForest;
  perimeter: OpeningTreePedagogicalPerimeterId;
  ctx: PedagogicalPerimeterContext;
}): OpeningTreeForest {
  const lines = filterLinesByPedagogicalPerimeter(
    input.source.lines,
    input.perimeter,
    input.ctx,
  );
  if (lines.length === 0) {
    return {
      roots: [],
      nodes: new Map(),
      lines: [],
      skippedLines: [],
      builtAtIso: input.source.builtAtIso,
      durationMs: 0,
      nodeCount: 0,
    };
  }
  const allowed = new Set(
    lines.map((l) => openingStatsLineKey(l.fileId, l.pathId)),
  );
  const skippedLines = input.source.skippedLines.filter((s) =>
    allowed.has(s.lineKey),
  );
  const forest = buildOpeningTree({ lines });
  return { ...forest, skippedLines };
}

export function countAcquiredInLines(
  lines: readonly OpeningTreeLineRef[],
  pedagogicalStates: ReadonlyMap<string, PedagogicalLineState>,
): { acquired: number; total: number } {
  let acquired = 0;
  for (const line of lines) {
    const st = pedagogicalStateForLine(
      pedagogicalStates,
      line.fileId,
      line.pathId,
    );
    if (st === 'acquired') acquired += 1;
  }
  return { acquired, total: lines.length };
}