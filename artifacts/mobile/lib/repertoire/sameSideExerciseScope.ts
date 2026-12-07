/**
 * Shared Lot 04 helper: build primary book + same-camp alternate index
 * for Play / Recite ephemeral sessions.
 */
import {
  buildScopedExerciseRepertoire,
  collectSameSideExerciseSources,
  effectiveReviewEligibility,
  type ScopedExerciseRepertoire,
} from './buildScopedExerciseRepertoire.ts';
import { openingReviewLineActivationStore } from './OpeningReviewLineActivationStore.ts';
import { repertoireService } from './RepertoireService.ts';
import type { EphemeralOpeningSession } from './ephemeralOpeningSession.ts';

export function buildSameSideScopedExercise(
  session: Pick<
    EphemeralOpeningSession,
    'fileId' | 'folderId' | 'sourcePgn' | 'displayName' | 'side'
  >,
): ScopedExerciseRepertoire & { eligiblePathIds: string[] } {
  const snap = openingReviewLineActivationStore.getSnapshot();
  const folders = repertoireService.getFolders();
  const files = repertoireService.getAllFiles();
  const primaryFile = repertoireService.getFile(session.fileId);
  const primaryFolder = repertoireService.getFolder(session.folderId);

  const extras = collectSameSideExerciseSources({
    side: session.side,
    folders,
    files,
    excludeFileId: session.fileId,
    primaryFolderId: session.folderId,
    snap,
  });

  const scoped = buildScopedExerciseRepertoire(
    {
      fileId: session.fileId,
      folderId: session.folderId,
      pgnText: session.sourcePgn || primaryFile?.pgnText || '',
      displayName: session.displayName,
      trainingSide: session.side,
      reviewEligible: (pathId) =>
        effectiveReviewEligibility({
          snap,
          folder: primaryFolder,
          file: primaryFile,
          pathId,
        }),
    },
    extras,
  );

  const eligiblePathIds = scoped.pathMetas
    .filter((m) => m.fileId === session.fileId && m.reviewEligible === true)
    .map((m) => m.pathId);

  return { ...scoped, eligiblePathIds };
}
