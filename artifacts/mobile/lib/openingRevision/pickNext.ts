/**
 * Consume the current session queue, with strategy-aware live fallbacks.
 *
 * - Intelligent: after the soft plan drains (or preferQueue=false), re-score
 *   candidates live via pickNextIntelligentLive — never silent flat-random.
 * - Random / frequent-errors / manual: family-balanced pool draw after drain.
 * - Queue miss still advances the cursor, then falls through to the strategy
 *   fallback (does not invent a Maróczy preference).
 *
 * Lot 05 reliability: when an OpeningSessionScope is bound, every pool build
 * (queue resolve, live rebuild, random fallback) stays inside that perimeter.
 * An empty scoped pool never expands to the full repertoire.
 */
import {
  applyReviewPick,
  flattenReviewLines,
  listReviewPoolEntries,
  pickReviewLineFromMemory,
  type ReviewLinePick,
  type ReviewPoolEntry,
} from '../repertoire/pickReviewLine.ts';
import { openingReviewLineActivationStore } from '../repertoire/OpeningReviewLineActivationStore.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import {
  consumeOpeningSessionItem,
  getOpeningSessionPlan,
  getOpeningSessionScope,
  openingSessionHasScope,
  openingSessionStrategy,
  peekOpeningSessionItem,
  recordOpeningSessionUse,
  openingSessionUsedKeys,
  openingSessionLastKey,
  type OpeningSessionScope,
} from './sessionQueue.ts';
import { buildRevisionCandidates } from './buildCandidates.ts';
import { pickNextIntelligentLive } from './pickIntelligentLive.ts';
import { reconstructAdaptiveMastery } from './reconstruct.ts';
import { openingStatsStore } from '../openingStats/index.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import type { OpeningRevisionCandidate } from './types.ts';

function reviewPool(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
): ReviewPoolEntry[] {
  if (!openingReviewLineActivationStore.isReady()) return [];
  return listReviewPoolEntries(folders, files, {
    activation: openingReviewLineActivationStore.getSnapshot(),
  });
}

/** Apply the free-session perimeter to review pool entries. */
export function filterEntriesBySessionScope(
  entries: readonly ReviewPoolEntry[],
  scope: OpeningSessionScope | null | undefined,
): ReviewPoolEntry[] {
  if (!scope) return [...entries];
  const folderSet =
    scope.folderIds && scope.folderIds.length > 0 ? new Set(scope.folderIds) : null;
  const side = scope.side && scope.side !== 'all' ? scope.side : null;
  const lineKeySet =
    scope.lineKeys != null ? new Set(scope.lineKeys) : null;
  const out: ReviewPoolEntry[] = [];
  for (const entry of entries) {
    if (side && entry.side !== side) continue;
    if (folderSet && !folderSet.has(entry.folder.id)) continue;
    if (lineKeySet) {
      const paths = entry.paths.filter((path) =>
        lineKeySet.has(`${entry.file.id}:${path.id}`),
      );
      if (paths.length === 0) continue;
      out.push({ ...entry, paths });
      continue;
    }
    out.push(entry);
  }
  return out;
}

function scopedPool(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
): ReviewPoolEntry[] {
  return filterEntriesBySessionScope(reviewPool(folders, files), getOpeningSessionScope());
}

export function resolveNextReviewPick(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  preferQueue?: boolean;
  /** When provided, skip rebuilding candidates for intelligent live pick. */
  candidates?: readonly OpeningRevisionCandidate[];
  exerciseMode?: OpeningExerciseModeId;
  rng?: () => number;
}): ReviewLinePick | null {
  const strategy = openingSessionStrategy();
  const entries = scopedPool(input.folders, input.files);

  if (input.preferQueue !== false) {
    const queued = peekOpeningSessionItem();
    if (queued) {
      const match = findPick(entries, queued.candidate.fileId, queued.candidate.pathId);
      if (match) {
        consumeOpeningSessionItem();
        recordOpeningSessionUse(queued.candidate.fileId, queued.candidate.pathId);
        return match;
      }
      // Miss: advance cursor, then fall through to strategy fallback.
      consumeOpeningSessionItem();
    }
  }

  if (strategy === 'intelligent') {
    return resolveIntelligentLivePick({ ...input, entries });
  }

  // Scoped random / other strategies — never expand beyond perimeter.
  return pickReviewLineFromMemory(entries, input.rng);
}

function resolveIntelligentLivePick(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  entries?: readonly ReviewPoolEntry[];
  candidates?: readonly OpeningRevisionCandidate[];
  exerciseMode?: OpeningExerciseModeId;
  rng?: () => number;
}): ReviewLinePick | null {
  const plan = getOpeningSessionPlan();
  const mode: OpeningExerciseModeId =
    input.exerciseMode ??
    (plan?.exerciseMode === 'play' || plan?.exerciseMode === 'recite-line'
      ? plan.exerciseMode
      : 'recite-line');

  const entries = input.entries ?? scopedPool(input.folders, input.files);

  let candidates = input.candidates ? [...input.candidates] : null;
  if (!candidates) {
    // After soft-plan drain: rebuild from the scoped activated pool (not the
    // original soft-wave items alone, and never the unscoped repertoire).
    const picks = flattenReviewLines(entries);
    candidates = buildRevisionCandidates(picks, new Map(), mode);
  }

  const item = pickNextIntelligentLive({
    candidates,
    usedKeys: openingSessionUsedKeys(),
    lastKey: openingSessionLastKey(),
    rng: input.rng,
  });
  if (!item) return null;

  const match = findPick(entries, item.candidate.fileId, item.candidate.pathId);
  if (match) {
    recordOpeningSessionUse(item.candidate.fileId, item.candidate.pathId);
  }
  return match;
}

/**
 * Async intelligent pick that rebuilds adaptive states from the stats ledger
 * before choosing — use between lines when the UI can await.
 */
export async function resolveNextReviewPickLive(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  exerciseMode: OpeningExerciseModeId;
  preferQueue?: boolean;
  rng?: () => number;
}): Promise<ReviewLinePick | null> {
  const entries = scopedPool(input.folders, input.files);

  if (input.preferQueue !== false) {
    const queued = peekOpeningSessionItem();
    if (queued) {
      const match = findPick(entries, queued.candidate.fileId, queued.candidate.pathId);
      if (match) {
        consumeOpeningSessionItem();
        recordOpeningSessionUse(queued.candidate.fileId, queued.candidate.pathId);
        return match;
      }
      consumeOpeningSessionItem();
    }
  }

  if (openingSessionStrategy() !== 'intelligent') {
    return pickReviewLineFromMemory(entries, input.rng);
  }

  const { sessions, events } = await openingStatsStore.loadAll();
  const states = reconstructAdaptiveMastery({
    sessions,
    events,
    modes: [input.exerciseMode, 'review'],
  });
  const picks = flattenReviewLines(entries);
  const candidates = buildRevisionCandidates(picks, states, input.exerciseMode);
  return resolveIntelligentLivePick({
    folders: input.folders,
    files: input.files,
    entries,
    candidates,
    exerciseMode: input.exerciseMode,
    rng: input.rng,
  });
}

export function startQueuedOrRandomReview(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  origin: 'review' = 'review',
) {
  const pick = resolveNextReviewPick({ folders, files });
  if (!pick) return null;
  return applyReviewPick(pick, origin);
}

/**
 * Memory fallback for play/continue — respects the bound session perimeter.
 * Returns null when a scope is active and the scoped pool is empty (never
 * expands to the full repertoire).
 */
export function pickReviewLineRespectingSessionScope(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  rng?: () => number,
  side?: 'white' | 'black',
): ReviewLinePick | null {
  const entries = scopedPool(folders, files);
  if (openingSessionHasScope() && entries.length === 0) return null;
  return pickReviewLineFromMemory(entries, rng, side);
}

function findPick(
  entries: readonly ReviewPoolEntry[],
  fileId: string,
  pathId: string,
): ReviewLinePick | null {
  for (const entry of entries) {
    if (entry.file.id !== fileId) continue;
    for (const path of entry.paths) {
      if (path.id === pathId) {
        return { file: entry.file, folder: entry.folder, side: entry.side, path };
      }
    }
  }
  return null;
}
