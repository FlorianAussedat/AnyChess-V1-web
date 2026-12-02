/**
 * Choose which lines to train from a tree node (PR08).
 * Recite always starts at the beginning of the full line (caller launches continue).
 */
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import { adaptiveStateKey } from '../openingRevision/reconstruct.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import type { OpeningTreeForest, OpeningTreeLineRef, OpeningTreeNode } from './types.ts';
import { linesForNode } from './nodeStats.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';

export type OpeningTreeTrainPick =
  | { kind: 'manual'; line: OpeningTreeLineRef }
  | { kind: 'random'; line: OpeningTreeLineRef }
  | { kind: 'intelligent'; line: OpeningTreeLineRef }
  | { kind: 'weak'; line: OpeningTreeLineRef };

function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function pickTrainingLineFromNode(input: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  strategy: 'manual' | 'random' | 'intelligent' | 'weak';
  manualLineKey?: string;
  masteryStates?: Map<string, OpeningAdaptiveMasteryState>;
  mode?: OpeningExerciseModeId;
}): OpeningTreeLineRef | null {
  const lines = linesForNode(input.forest, input.node);
  if (lines.length === 0) return null;

  if (input.strategy === 'manual') {
    if (!input.manualLineKey) return lines[0] ?? null;
    return lines.find((l) => openingStatsLineKey(l.fileId, l.pathId) === input.manualLineKey) ?? lines[0]!;
  }
  if (input.strategy === 'random') {
    return shuffle(lines)[0] ?? null;
  }

  const mode = input.mode ?? 'recite-line';
  const states = input.masteryStates;
  if (!states) return shuffle(lines)[0] ?? null;

  const scored = lines.map((line) => {
    const key = adaptiveStateKey(line.fileId, line.pathId, mode, line.contentRevision);
    const state = states.get(key);
    let priority = 50;
    if (!state || state.scorePercent == null) priority = 10; // new
    else if (state.status === 'due') priority = 0;
    else if (state.status === 'fragile') priority = 5;
    else if (state.status === 'learning') priority = 20;
    else priority = 80;
    if (input.strategy === 'weak' && state?.scorePercent != null) {
      priority = state.scorePercent; // lower score first
    }
    return { line, priority };
  });
  scored.sort((a, b) => a.priority - b.priority || a.line.displayName.localeCompare(b.line.displayName));
  return scored[0]?.line ?? null;
}
