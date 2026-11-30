/**
 * Multi-select helpers for openings folders + studies.
 * Avoids duplicate moves when a selected folder already contains other selected items.
 */
import { collectDescendantFolderIds } from './folderTree.ts';

/**
 * Keep only top-most selected folders: drop any folder whose ancestor is also selected.
 */
export function pruneNestedFolderSelection(
  folders: readonly { id: string; parentId?: string | null }[],
  selectedFolderIds: readonly string[],
): string[] {
  const selected = new Set(selectedFolderIds);
  return selectedFolderIds.filter((id) => {
    let parent = folders.find((f) => f.id === id)?.parentId ?? null;
    const guard = new Set<string>();
    while (parent) {
      if (selected.has(parent)) return false;
      if (guard.has(parent)) break;
      guard.add(parent);
      parent = folders.find((f) => f.id === parent)?.parentId ?? null;
    }
    return true;
  });
}

/**
 * Drop selected studies that live under a selected folder (or its descendants).
 * Moving the folder already relocates those studies.
 */
export function pruneFileSelectionCoveredByFolders(
  folders: readonly { id: string; parentId?: string | null }[],
  files: readonly { id: string; folderId: string }[],
  selectedFolderIds: readonly string[],
  selectedFileIds: readonly string[],
): string[] {
  const covered = new Set<string>();
  for (const folderId of pruneNestedFolderSelection(folders, selectedFolderIds)) {
    for (const id of collectDescendantFolderIds(folders, folderId)) covered.add(id);
  }
  if (covered.size === 0) return [...selectedFileIds];
  return selectedFileIds.filter((fileId) => {
    const file = files.find((f) => f.id === fileId);
    return file ? !covered.has(file.folderId) : true;
  });
}

export function selectionTotalCount(
  folderCount: number,
  fileCount: number,
): number {
  return folderCount + fileCount;
}
