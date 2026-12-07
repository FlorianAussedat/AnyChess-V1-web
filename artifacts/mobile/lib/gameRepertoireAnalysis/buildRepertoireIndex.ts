/**
 * Build an AlternateMoveIndex covering ALL repertoire lines for a training side.
 * Lot 08: activated and deactivated lines both count — never filter by programme.
 */
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
  mergeAlternateMoveIndexes,
  type AlternateMoveIndex,
  type AlternatePathMeta,
} from '../repertoire/alternateContinuations.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import { isLineEffectivelyActivatedForReview } from '../repertoire/effectiveReviewActivation.ts';
import type { OpeningReviewLineActivationSnapshot } from '../repertoire/openingReviewLineActivation.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';

export type BuildGameRepertoireIndexInput = {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  /** Only folders matching this side (white/black). */
  side: 'white' | 'black';
  /** Optional — used only to annotate reviewEligible, never to exclude lines. */
  activationSnap?: OpeningReviewLineActivationSnapshot | null;
};

export type GameRepertoireIndexBuild = {
  index: AlternateMoveIndex;
  pathMetas: AlternatePathMeta[];
  fileCount: number;
  lineCount: number;
  durationMs: number;
};

export function buildGameRepertoireIndex(
  input: BuildGameRepertoireIndexInput,
): GameRepertoireIndexBuild {
  const t0 = performance.now();
  const foldersById = new Map(input.folders.map((f) => [f.id, f]));
  const indexes: AlternateMoveIndex[] = [];
  const allMetas: AlternatePathMeta[] = [];
  let fileCount = 0;

  for (const file of input.files) {
    const folder = foldersById.get(file.folderId);
    if (!folder) continue;
    if (folder.side !== input.side) continue;
    if (!file.pgnText?.trim()) continue;

    let paths;
    try {
      paths = cachedTrainingPathsForPgn(file.pgnText);
    } catch {
      continue;
    }
    if (paths.length === 0) continue;
    fileCount += 1;

    const metas = alternateMetasFromTrainingPaths(paths, {
      fileId: file.id,
      folderId: folder.id,
      displayName: file.displayName || file.filename,
      trainingSide: input.side,
      reviewEligible: (pathId) => {
        if (!input.activationSnap) return null;
        try {
          return isLineEffectivelyActivatedForReview(
            input.activationSnap,
            folder,
            file,
            pathId,
          );
        } catch {
          return null;
        }
      },
      lineNameFor: (p) => p.sourceLabel ?? null,
    });
    allMetas.push(...metas);
    indexes.push(buildAlternateMoveIndex(metas));
  }

  const index =
    indexes.length === 0
      ? buildAlternateMoveIndex([])
      : indexes.length === 1
        ? indexes[0]!
        : mergeAlternateMoveIndexes(indexes);

  return {
    index,
    pathMetas: allMetas,
    fileCount,
    lineCount: allMetas.length,
    durationMs: performance.now() - t0,
  };
}

/** All distinct SANs known at a position (any UCI). */
export function knownSansAtPosition(
  index: AlternateMoveIndex,
  fenBefore: string,
  positionKeyFn: (fen: string) => string,
): { sans: string[]; hits: import('../repertoire/alternateContinuations.ts').AlternateContinuationHit[] } {
  const key = positionKeyFn(fenBefore);
  const byUci = index.at.get(key);
  if (!byUci) return { sans: [], hits: [] };
  const hits: import('../repertoire/alternateContinuations.ts').AlternateContinuationHit[] = [];
  const sans = new Set<string>();
  for (const list of byUci.values()) {
    for (const hit of list) {
      hits.push(hit);
      sans.add(hit.san);
    }
  }
  return { sans: [...sans].sort(), hits };
}

/** Stable line identity helper for reports. */
export function lineKey(fileId: string, pathId: string): string {
  return openingStatsLineKey(fileId, pathId);
}
