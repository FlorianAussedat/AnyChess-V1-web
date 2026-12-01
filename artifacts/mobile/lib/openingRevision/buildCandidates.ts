import type { ReviewLinePick } from '../repertoire/pickReviewLine.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import type { OpeningExerciseModeId } from '../openingStats/types.ts';
import type { OpeningAdaptiveMasteryState, OpeningRevisionCandidate } from './types.ts';
import { emptyAdaptiveState } from './score.ts';
import { adaptiveStateKey } from './reconstruct.ts';

export function buildRevisionCandidates(
  picks: readonly ReviewLinePick[],
  states: Map<string, OpeningAdaptiveMasteryState>,
  exerciseMode: OpeningExerciseModeId,
): OpeningRevisionCandidate[] {
  const out: OpeningRevisionCandidate[] = [];
  for (const pick of picks) {
    const contentRevision =
      openingEnrichmentStore.contentRevisionFor?.(pick.file.id) ??
      openingEnrichmentStore.getFileMeta(pick.file.id)?.contentRevision ??
      0;
    const key = adaptiveStateKey(pick.file.id, pick.path.id, exerciseMode, contentRevision);
    const state =
      states.get(key) ??
      emptyAdaptiveState({
        fileId: pick.file.id,
        pathId: pick.path.id,
        contentRevision,
        exerciseMode,
        trainingSide: pick.side === 'black' ? 'black' : 'white',
      });
    out.push({
      fileId: pick.file.id,
      pathId: pick.path.id,
      folderId: pick.folder.id,
      side: pick.side === 'black' ? 'black' : 'white',
      contentRevision,
      displayName: pick.file.displayName || pick.file.filename,
      pathSans: pick.path.sans,
      state,
    });
  }
  return out;
}
