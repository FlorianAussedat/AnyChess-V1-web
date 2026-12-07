/**
 * Lot 04 — scoped exercise book + same-camp alternate index.
 *
 * Live book = primary PGN only (opponent stickiness + comments).
 * Alternate index = all same-side repertoire files (cached per file PGN),
 * without re-parsing the whole library into one giant PGN each launch.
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
import type { RepertoireFolder, StoredPgnFile } from './storage/types.ts';
import { isFileEnabledForReview } from './reviewActivation.ts';
import {
  isLineActivatedForReview,
  type OpeningReviewLineActivationSnapshot,
} from './openingReviewLineActivation.ts';

export type ScopedExerciseSource = {
  fileId: string;
  folderId: string;
  pgnText: string;
  displayName: string;
  trainingSide?: 'white' | 'black' | null;
  reviewEligible?: (pathId: string) => boolean | null;
  /** @deprecated */
  reviewActivated?: (pathId: string) => boolean | null;
  lineNameFor?: (path: ContinueLinePath) => string | null | undefined;
};

export type ScopedExerciseRepertoire = {
  /** Primary-file book for opponent replies + on-path assist. */
  repertoire: ParsedRepertoire;
  sourcePgn: string;
  alternateIndex: AlternateMoveIndex;
  pathMetas: AlternatePathMeta[];
};

/** Per-file alternate index cache (invalidated with trainingPaths cache). */
const fileIndexCache = new Map<
  string,
  { fingerprint: string; index: AlternateMoveIndex; metas: AlternatePathMeta[] }
>();

function fingerprintPgn(text: string): string {
  return `${text.length}:${text.slice(0, 64)}:${text.slice(-64)}`;
}

export function invalidateAlternateIndexCache(pgnText?: string): void {
  if (!pgnText) {
    fileIndexCache.clear();
    return;
  }
  const fp = fingerprintPgn(pgnText);
  for (const [key, value] of fileIndexCache) {
    if (value.fingerprint === fp || key.includes(fp)) fileIndexCache.delete(key);
  }
}

function indexForSource(source: ScopedExerciseSource): {
  index: AlternateMoveIndex;
  metas: AlternatePathMeta[];
} {
  const text = source.pgnText?.trim() ?? '';
  if (!text) return { index: { at: new Map(), plyCount: 0, pathCount: 0 }, metas: [] };
  const fp = fingerprintPgn(text);
  const cacheKey = `${source.fileId}|${fp}`;
  const eligibleFn = source.reviewEligible ?? source.reviewActivated;
  // Eligibility can change without PGN changing — bake a coarse tag into key
  // by not caching eligibility-sensitive metas when a lookup is provided.
  // We always rebuild metas with current eligibility, but reuse path geometry
  // from cachedTrainingPathsForPgn.
  const paths = cachedTrainingPathsForPgn(text);
  const metas = alternateMetasFromTrainingPaths(paths, {
    fileId: source.fileId,
    folderId: source.folderId,
    displayName: source.displayName,
    trainingSide: source.trainingSide,
    reviewEligible: eligibleFn,
    lineNameFor: source.lineNameFor,
  });
  const cached = fileIndexCache.get(cacheKey);
  if (cached && cached.fingerprint === fp && !eligibleFn) {
    return { index: cached.index, metas: cached.metas };
  }
  const index = buildAlternateMoveIndex(metas);
  if (!eligibleFn) {
    fileIndexCache.set(cacheKey, { fingerprint: fp, index, metas });
  }
  return { index, metas };
}

/**
 * Effective Lot 03 eligibility: activation ∧ folder/file review gates.
 */
export function effectiveReviewEligibility(input: {
  snap: OpeningReviewLineActivationSnapshot | null | undefined;
  folder: RepertoireFolder | null | undefined;
  file: StoredPgnFile | null | undefined;
  pathId: string;
}): boolean | null {
  if (!input.snap?.migratedAt) return null;
  if (!input.folder || !input.file) return false;
  if (!isFileEnabledForReview(input.folder, input.file)) return false;
  return isLineActivatedForReview(input.snap, input.file.id, input.pathId);
}

/**
 * All PGN files in folders of the same training side (entire repertoire camp).
 */
export function collectSameSideExerciseSources(input: {
  side: 'white' | 'black';
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  excludeFileId?: string;
  primaryFolderId?: string;
  snap?: OpeningReviewLineActivationSnapshot | null;
  displayNameFor?: (file: StoredPgnFile) => string;
}): ScopedExerciseSource[] {
  const folderById = new Map(input.folders.map((f) => [f.id, f]));
  const out: ScopedExerciseSource[] = [];
  for (const file of input.files) {
    if (input.excludeFileId && file.id === input.excludeFileId) continue;
    const folder = folderById.get(file.folderId);
    if (!folder || folder.side !== input.side) continue;
    if (!file.pgnText?.trim()) continue;
    out.push({
      fileId: file.id,
      folderId: file.folderId,
      pgnText: file.pgnText,
      displayName: input.displayNameFor?.(file) ?? file.displayName?.trim() ?? file.filename,
      trainingSide: input.side,
      reviewEligible: (pathId) =>
        effectiveReviewEligibility({
          snap: input.snap,
          folder,
          file,
          pathId,
        }),
    });
  }
  // Prefer primary folder files first for stable selection ties.
  if (input.primaryFolderId) {
    out.sort((a, b) => {
      const ap = a.folderId === input.primaryFolderId ? 0 : 1;
      const bp = b.folderId === input.primaryFolderId ? 0 : 1;
      return ap - bp || a.fileId.localeCompare(b.fileId);
    });
  }
  return out;
}

/**
 * Primary file → live book. Extras → alternate index only (same camp).
 */
export function buildScopedExerciseRepertoire(
  primary: ScopedExerciseSource,
  extras: readonly ScopedExerciseSource[] = [],
): ScopedExerciseRepertoire {
  const primaryBuilt = indexForSource(primary);
  const indexes: AlternateMoveIndex[] = [primaryBuilt.index];
  const pathMetas: AlternatePathMeta[] = [...primaryBuilt.metas];

  for (const source of extras) {
    if (source.fileId === primary.fileId) continue;
    const built = indexForSource(source);
    indexes.push(built.index);
    pathMetas.push(...built.metas);
  }

  const sourcePgn = primary.pgnText;
  const repertoire = buildRepertoire(sourcePgn);
  const alternateIndex = mergeAlternateMoveIndexes(indexes);

  return { repertoire, sourcePgn, alternateIndex, pathMetas };
}
