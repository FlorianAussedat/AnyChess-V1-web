/**
 * Read APIs for PR07 dashboards and PR08 branch aggregations.
 * Pure projections over reconstructed adaptive mastery — no second history blob.
 */
import type { OpeningExerciseModeId, OpeningTrainingSide } from '../openingStats/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningAdaptiveMasteryState,
  OpeningMasteryStatus,
} from './types.ts';
import { adaptiveStateKey } from './reconstruct.ts';

export type OpeningMasteryLookup = {
  scorePercent: number | null;
  status: OpeningMasteryStatus;
  nextDueAtIso: string | null;
  intervalDays: number | null;
  intervalIndex: number;
  independentSuccessCount: number;
  exerciseMode: OpeningExerciseModeId;
  contentRevision: number;
};

export function masteryLookupFromState(
  state: OpeningAdaptiveMasteryState | null | undefined,
): OpeningMasteryLookup | null {
  if (!state) return null;
  return {
    scorePercent: state.scorePercent,
    status: state.status,
    nextDueAtIso: state.nextDueAtIso,
    intervalDays: state.intervalDays,
    intervalIndex: state.intervalIndex,
    independentSuccessCount: state.independentSuccessCount,
    exerciseMode: state.exerciseMode,
    contentRevision: state.contentRevision,
  };
}

export function getMasteryForLineMode(
  states: Map<string, OpeningAdaptiveMasteryState>,
  fileId: string,
  pathId: string,
  mode: OpeningExerciseModeId,
  contentRevision: number,
): OpeningMasteryLookup | null {
  return masteryLookupFromState(
    states.get(adaptiveStateKey(fileId, pathId, mode, contentRevision)),
  );
}

export type OpeningMasteryStatusCounts = {
  new: number;
  fragile: number;
  learning: number;
  mastered: number;
  due: number;
  total: number;
  withScore: number;
};

export function countMasteryStatuses(
  states: readonly OpeningAdaptiveMasteryState[],
): OpeningMasteryStatusCounts {
  const counts: OpeningMasteryStatusCounts = {
    new: 0,
    fragile: 0,
    learning: 0,
    mastered: 0,
    due: 0,
    total: 0,
    withScore: 0,
  };
  for (const s of states) {
    counts.total += 1;
    if (s.scorePercent != null) counts.withScore += 1;
    counts[s.status] += 1;
  }
  return counts;
}

export type OpeningMasterySliceKey = {
  side?: OpeningTrainingSide | null;
  folderId?: string | null;
  mode?: OpeningExerciseModeId | null;
};

export type OpeningMasteryAggregate = OpeningMasteryStatusCounts & {
  averageScore: number | null;
  dueSoonCount: number;
};

/** Mean of evaluated scores only; never mixes unevaluated lines as 0%. */
export function aggregateMasteryStates(
  states: readonly OpeningAdaptiveMasteryState[],
  nowMs: number,
  dueSoonMs = 2 * 86_400_000,
): OpeningMasteryAggregate {
  const counts = countMasteryStatuses(states);
  let sum = 0;
  let n = 0;
  let dueSoonCount = 0;
  for (const s of states) {
    if (s.scorePercent != null) {
      sum += s.scorePercent;
      n += 1;
    }
    if (s.nextDueAtIso) {
      const due = Date.parse(s.nextDueAtIso);
      if (!Number.isNaN(due) && due - nowMs <= dueSoonMs) dueSoonCount += 1;
    }
  }
  return {
    ...counts,
    averageScore: n > 0 ? Math.round(sum / n) : null,
    dueSoonCount,
  };
}

/**
 * PR08 helper: aggregate adaptive mastery across sibling lines of a branch.
 * Does not invent a single “branch score” when modes differ — callers pass one mode.
 */
export function aggregateBranchMastery(input: {
  states: Map<string, OpeningAdaptiveMasteryState>;
  lines: readonly { fileId: string; pathId: string; contentRevision: number }[];
  mode: OpeningExerciseModeId;
  nowMs: number;
}): OpeningMasteryAggregate {
  const selected: OpeningAdaptiveMasteryState[] = [];
  for (const line of input.lines) {
    const key = adaptiveStateKey(line.fileId, line.pathId, input.mode, line.contentRevision);
    const state = input.states.get(key);
    if (state) selected.push(state);
  }
  return aggregateMasteryStates(selected, input.nowMs);
}

export function filterStatesBySlice(
  states: readonly OpeningAdaptiveMasteryState[],
  slice: OpeningMasterySliceKey,
  folderByFile?: ReadonlyMap<string, string>,
): OpeningAdaptiveMasteryState[] {
  return states.filter((s) => {
    if (slice.mode && s.exerciseMode !== slice.mode) return false;
    if (slice.side && s.trainingSide && s.trainingSide !== slice.side) return false;
    if (slice.folderId && folderByFile) {
      const folderId = folderByFile.get(s.fileId);
      if (folderId !== slice.folderId) return false;
    }
    return true;
  });
}

/** Prefer the most actionable state among paths of one file (due > fragile > lowest score). */
export function pickRepresentativeFileMastery(
  states: readonly OpeningAdaptiveMasteryState[],
  fileId: string,
  mode: OpeningExerciseModeId,
): OpeningAdaptiveMasteryState | null {
  const rows = states.filter((s) => s.fileId === fileId && s.exerciseMode === mode);
  if (rows.length === 0) return null;
  const rank = (s: OpeningAdaptiveMasteryState): number => {
    if (s.status === 'due') return 0;
    if (s.status === 'fragile') return 1;
    if (s.status === 'learning') return 2;
    if (s.status === 'mastered') return 3;
    return 4;
  };
  return [...rows].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const sa = a.scorePercent ?? 101;
    const sb = b.scorePercent ?? 101;
    return sa - sb || openingStatsLineKey(a.fileId, a.pathId).localeCompare(
      openingStatsLineKey(b.fileId, b.pathId),
    );
  })[0]!;
}
