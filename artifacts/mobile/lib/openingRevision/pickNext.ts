/**
 * Consume the current session queue, with strategy-aware live fallbacks.
 *
 * - Intelligent: after the soft plan drains (or preferQueue=false), re-score
 *   candidates live via pickNextIntelligentLive — never silent flat-random.
 * - Random / frequent-errors / manual: family-balanced pool draw after drain.
 * - Queue miss still advances the cursor, then falls through to the strategy
 *   fallback (does not invent a Maróczy preference).
 */
import {
  applyReviewPick,
  flattenReviewLines,
  listReviewPoolEntries,
  pickReviewLineFromMemory,
  type ReviewLinePick,
  type ReviewPoolEntry,
} from '../repertoire/pickReviewLine.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import {
  consumeOpeningSessionItem,
  getOpeningSessionPlan,
  openingSessionStrategy,
  peekOpeningSessionItem,
  recordOpeningSessionUse,
  openingSessionUsedKeys,
  openingSessionLastKey,
} from './sessionQueue.ts';
import { buildRevisionCandidates } from './buildCandidates.ts';
import { pickNextIntelligentLive } from './pickIntelligentLive.ts';
import { reconstructAdaptiveMastery } from './reconstruct.ts';
import { openingStatsStore } from '../openingStats/index.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import type { OpeningRevisionCandidate } from './types.ts';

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

  if (input.preferQueue !== false) {
    const queued = peekOpeningSessionItem();
    if (queued) {
      const entries = listReviewPoolEntries(input.folders, input.files);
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
    return resolveIntelligentLivePick(input);
  }

  return pickReviewLineFromMemory(
    listReviewPoolEntries(input.folders, input.files),
    input.rng,
  );
}

function resolveIntelligentLivePick(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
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

  let candidates = input.candidates ? [...input.candidates] : null;
  if (!candidates) {
    const fromPlan = plan?.items.map((i) => i.candidate) ?? [];
    if (fromPlan.length > 0) {
      candidates = fromPlan;
    } else {
      const picks = flattenReviewLines(listReviewPoolEntries(input.folders, input.files));
      candidates = buildRevisionCandidates(picks, new Map(), mode);
    }
  }

  const item = pickNextIntelligentLive({
    candidates,
    usedKeys: openingSessionUsedKeys(),
    lastKey: openingSessionLastKey(),
    rng: input.rng,
  });
  if (!item) return null;

  const entries = listReviewPoolEntries(input.folders, input.files);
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
  if (input.preferQueue !== false) {
    const queued = peekOpeningSessionItem();
    if (queued) {
      const entries = listReviewPoolEntries(input.folders, input.files);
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
    return pickReviewLineFromMemory(
      listReviewPoolEntries(input.folders, input.files),
      input.rng,
    );
  }

  const { sessions, events } = await openingStatsStore.loadAll();
  const states = reconstructAdaptiveMastery({
    sessions,
    events,
    modes: [input.exerciseMode, 'review'],
  });
  const picks = flattenReviewLines(listReviewPoolEntries(input.folders, input.files));
  const candidates = buildRevisionCandidates(picks, states, input.exerciseMode);
  return resolveIntelligentLivePick({
    folders: input.folders,
    files: input.files,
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
