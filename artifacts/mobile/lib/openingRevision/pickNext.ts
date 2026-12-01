/**
 * Consume the current intelligent session queue, falling back to uniform random.
 */
import {
  applyReviewPick,
  listReviewPoolEntries,
  pickReviewLineFromMemory,
  type ReviewLinePick,
  type ReviewPoolEntry,
} from '../repertoire/pickReviewLine.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { consumeOpeningSessionItem, peekOpeningSessionItem } from './sessionQueue.ts';

export function resolveNextReviewPick(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  preferQueue?: boolean;
}): ReviewLinePick | null {
  if (input.preferQueue !== false) {
    const queued = peekOpeningSessionItem();
    if (queued) {
      const entries = listReviewPoolEntries(input.folders, input.files);
      const match = findPick(entries, queued.candidate.fileId, queued.candidate.pathId);
      if (match) {
        consumeOpeningSessionItem();
        return match;
      }
      consumeOpeningSessionItem();
    }
  }
  return pickReviewLineFromMemory(listReviewPoolEntries(input.folders, input.files));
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
