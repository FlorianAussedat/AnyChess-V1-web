/**
 * Lot 04 — build the live book for a Play / Recite exercise.
 *
 * Review/Study previously used {@link repertoireFromSans} (linear only), which
 * blocked sibling variants. We now parse the full source PGN (and optionally
 * sibling files of the same camp) so {@link movesForPosition} sees alternatives,
 * while the host still seeds a preferred training path for opponent replies.
 */
import { buildRepertoire } from './repertoireTree.ts';
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
  mergeAlternateMoveIndexes,
  type AlternateMoveIndex,
  type AlternatePathMeta,
} from './alternateContinuations.ts';
import type { ParsedRepertoire } from './types.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';
import { cachedTrainingPathsForPgn } from './trainingPathsCache.ts';

export type ScopedExerciseSource = {
  fileId: string;
  folderId: string;
  pgnText: string;
  displayName: string;
  /** Lot 03 activation lookup; omit / null when not review-scoped. */
  reviewActivated?: (pathId: string) => boolean | null;
  lineNameFor?: (path: ContinueLinePath) => string | null | undefined;
};

export type ScopedExerciseRepertoire = {
  /** Merged position index used as the OpeningOpponent book. */
  repertoire: ParsedRepertoire;
  /** Combined annotated PGN text (primary first). */
  sourcePgn: string;
  alternateIndex: AlternateMoveIndex;
  pathMetas: AlternatePathMeta[];
};

/**
 * Primary file always included. Extra sources (other files / folders, same
 * camp) enlarge the alternate index and the live book without rewriting PGNs.
 */
export function buildScopedExerciseRepertoire(
  primary: ScopedExerciseSource,
  extras: readonly ScopedExerciseSource[] = [],
): ScopedExerciseRepertoire {
  const sources = [primary, ...extras.filter((s) => s.fileId !== primary.fileId)];
  const pgnParts: string[] = [];
  const pathMetas: AlternatePathMeta[] = [];
  const indexes: AlternateMoveIndex[] = [];

  for (const source of sources) {
    const text = source.pgnText?.trim();
    if (!text) continue;
    pgnParts.push(text);
    const paths = cachedTrainingPathsForPgn(text);
    const metas = alternateMetasFromTrainingPaths(paths, {
      fileId: source.fileId,
      folderId: source.folderId,
      displayName: source.displayName,
      reviewActivated: source.reviewActivated,
      lineNameFor: source.lineNameFor,
    });
    pathMetas.push(...metas);
    indexes.push(buildAlternateMoveIndex(metas));
  }

  const sourcePgn = pgnParts.join('\n\n\n');
  const repertoire = buildRepertoire(sourcePgn || primary.pgnText);
  const alternateIndex = mergeAlternateMoveIndexes(indexes);

  return { repertoire, sourcePgn, alternateIndex, pathMetas };
}
