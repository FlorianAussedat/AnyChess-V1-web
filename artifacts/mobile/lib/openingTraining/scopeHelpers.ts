/**
 * Lot 05 — training perimeter helpers (side + recursive folder family).
 */
import { collectDescendantFolderIds } from '../repertoire/folderTree.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type { TrainingScopeFilter } from './types.ts';

/** Folder id + every descendant (inclusive). */
export function folderIdsInScope(
  folders: readonly RepertoireFolder[],
  folderId: string | null | undefined,
): Set<string> | null {
  if (!folderId) return null;
  return new Set(collectDescendantFolderIds(folders, folderId));
}

export function filterFoldersByScope(
  folders: readonly RepertoireFolder[],
  scope: TrainingScopeFilter,
): RepertoireFolder[] {
  const ids = folderIdsInScope(folders, scope.folderId);
  return folders.filter((f) => {
    if (scope.side !== 'all' && f.side !== scope.side) return false;
    if (ids && !ids.has(f.id)) return false;
    return true;
  });
}

export function filterFilesByScope(
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
  scope: TrainingScopeFilter,
): StoredPgnFile[] {
  const allowedFolders = new Set(filterFoldersByScope(folders, scope).map((f) => f.id));
  return files.filter((file) => allowedFolders.has(file.folderId));
}

export function toSessionScope(scope: TrainingScopeFilter, folders: readonly RepertoireFolder[]) {
  return {
    side: scope.side,
    folderIds: scope.folderId
      ? [...collectDescendantFolderIds(folders, scope.folderId)]
      : null,
  };
}
