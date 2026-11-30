/**
 * Opening-library sort modes and sibling ordering.
 *
 * Manual order lives on each folder/file as additive `sortIndex` (synced with
 * the repertoire document). The active *display* mode is a device preference
 * and never clears stored indices — switching back to « manual » restores them.
 *
 * Kept free of folderTree imports to avoid a cycle (folderTree uses these helpers).
 */

const UNFILED_ID = 'folder_system_unfiled';

function isUnfiledSortFolder(folder: {
  id?: string;
  systemKey?: string;
}): boolean {
  return folder.systemKey === 'unfiled' || folder.id === UNFILED_ID;
}

function parentIdOf(folder: { parentId?: string | null }): string | null {
  return typeof folder.parentId === 'string' && folder.parentId.length > 0
    ? folder.parentId
    : null;
}

function siblingScope(folder: {
  id?: string;
  parentId?: string | null;
  side?: string;
  systemKey?: string;
}): string {
  if (isUnfiledSortFolder(folder)) return 'system:unfiled';
  const parent = parentIdOf(folder);
  if (parent) return `parent:${parent}`;
  return `root:${folder.side ?? 'none'}`;
}

export type OpeningLibrarySortMode =
  | 'manual'
  | 'name-asc'
  | 'name-desc'
  | 'created-asc'
  | 'created-desc'
  | 'updated-asc'
  | 'updated-desc';

export const OPENING_LIBRARY_SORT_MODES: readonly OpeningLibrarySortMode[] = [
  'manual',
  'name-asc',
  'name-desc',
  'created-asc',
  'created-desc',
  'updated-asc',
  'updated-desc',
] as const;

export const DEFAULT_OPENING_LIBRARY_SORT_MODE: OpeningLibrarySortMode = 'manual';

export function isOpeningLibrarySortMode(value: unknown): value is OpeningLibrarySortMode {
  return (
    typeof value === 'string' &&
    (OPENING_LIBRARY_SORT_MODES as readonly string[]).includes(value)
  );
}

export type SortableFolder = {
  id: string;
  name: string;
  parentId?: string | null;
  side?: 'white' | 'black';
  systemKey?: 'unfiled';
  sortIndex?: number;
  createdAt?: string;
  updatedAt?: string;
};

export type SortableFile = {
  id: string;
  folderId: string;
  filename: string;
  displayName?: string;
  sortIndex?: number;
  importedAt?: string;
  updatedAt?: string;
};

function fileLabel(file: SortableFile): string {
  const named = file.displayName?.trim();
  return named || file.filename;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'fr', { sensitivity: 'base' });
}

function compareIso(a: string | undefined, b: string | undefined, desc: boolean): number {
  const left = a ?? '';
  const right = b ?? '';
  if (left === right) return 0;
  const cmp = left < right ? -1 : 1;
  return desc ? -cmp : cmp;
}

/** Stable fallback when sortIndex is missing or tied. */
export function compareFoldersByMode(
  a: SortableFolder,
  b: SortableFolder,
  mode: OpeningLibrarySortMode,
): number {
  if (isUnfiledSortFolder(a) && !isUnfiledSortFolder(b)) return -1;
  if (!isUnfiledSortFolder(a) && isUnfiledSortFolder(b)) return 1;

  switch (mode) {
    case 'name-desc':
      return compareText(b.name, a.name) || a.id.localeCompare(b.id);
    case 'created-asc':
      return compareIso(a.createdAt, b.createdAt, false) || compareText(a.name, b.name);
    case 'created-desc':
      return compareIso(a.createdAt, b.createdAt, true) || compareText(a.name, b.name);
    case 'updated-asc':
      return compareIso(a.updatedAt, b.updatedAt, false) || compareText(a.name, b.name);
    case 'updated-desc':
      return compareIso(a.updatedAt, b.updatedAt, true) || compareText(a.name, b.name);
    case 'manual': {
      const ai = a.sortIndex;
      const bi = b.sortIndex;
      if (typeof ai === 'number' && typeof bi === 'number' && ai !== bi) return ai - bi;
      if (typeof ai === 'number' && typeof bi !== 'number') return -1;
      if (typeof ai !== 'number' && typeof bi === 'number') return 1;
      return compareText(a.name, b.name) || a.id.localeCompare(b.id);
    }
    case 'name-asc':
    default:
      return compareText(a.name, b.name) || a.id.localeCompare(b.id);
  }
}

export function compareFilesByMode(
  a: SortableFile,
  b: SortableFile,
  mode: OpeningLibrarySortMode,
): number {
  switch (mode) {
    case 'name-desc':
      return compareText(fileLabel(b), fileLabel(a)) || a.id.localeCompare(b.id);
    case 'created-asc':
      return (
        compareIso(a.importedAt, b.importedAt, false) ||
        compareText(fileLabel(a), fileLabel(b))
      );
    case 'created-desc':
      return (
        compareIso(a.importedAt, b.importedAt, true) ||
        compareText(fileLabel(a), fileLabel(b))
      );
    case 'updated-asc':
      return (
        compareIso(a.updatedAt ?? a.importedAt, b.updatedAt ?? b.importedAt, false) ||
        compareText(fileLabel(a), fileLabel(b))
      );
    case 'updated-desc':
      return (
        compareIso(a.updatedAt ?? a.importedAt, b.updatedAt ?? b.importedAt, true) ||
        compareText(fileLabel(a), fileLabel(b))
      );
    case 'manual': {
      const ai = a.sortIndex;
      const bi = b.sortIndex;
      if (typeof ai === 'number' && typeof bi === 'number' && ai !== bi) return ai - bi;
      if (typeof ai === 'number' && typeof bi !== 'number') return -1;
      if (typeof ai !== 'number' && typeof bi === 'number') return 1;
      return compareText(fileLabel(a), fileLabel(b)) || a.id.localeCompare(b.id);
    }
    case 'name-asc':
    default:
      return compareText(fileLabel(a), fileLabel(b)) || a.id.localeCompare(b.id);
  }
}

export function sortFolders<F extends SortableFolder>(
  folders: readonly F[],
  mode: OpeningLibrarySortMode,
): F[] {
  return [...folders].sort((a, b) => compareFoldersByMode(a, b, mode));
}

export function sortFiles<T extends SortableFile>(
  files: readonly T[],
  mode: OpeningLibrarySortMode,
): T[] {
  return [...files].sort((a, b) => compareFilesByMode(a, b, mode));
}

export function nextSiblingSortIndex(
  siblings: readonly { sortIndex?: number }[],
): number {
  let max = -1;
  for (const item of siblings) {
    if (typeof item.sortIndex === 'number' && item.sortIndex > max) max = item.sortIndex;
  }
  return max + 1;
}

/**
 * Fill missing sortIndex values within each sibling group.
 * When every sibling already has an index, leave them untouched (idempotent,
 * no sync churn, preserves LWW-inherited indices from older clients).
 */
export function ensureFolderSortIndices<F extends SortableFolder>(
  folders: F[],
): { folders: F[]; changed: boolean } {
  let changed = false;
  const groups = new Map<string, F[]>();
  for (const folder of folders) {
    const key = siblingScope(folder);
    const list = groups.get(key) ?? [];
    list.push(folder);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    if (list.every((folder) => typeof folder.sortIndex === 'number')) continue;
    const ordered = sortFolders(list, 'manual');
    ordered.forEach((folder, index) => {
      if (folder.sortIndex !== index) {
        folder.sortIndex = index;
        changed = true;
      }
    });
  }
  return { folders, changed };
}

export function ensureFileSortIndices<T extends SortableFile>(
  files: T[],
): { files: T[]; changed: boolean } {
  let changed = false;
  const groups = new Map<string, T[]>();
  for (const file of files) {
    const list = groups.get(file.folderId) ?? [];
    list.push(file);
    groups.set(file.folderId, list);
  }
  for (const list of groups.values()) {
    if (list.every((file) => typeof file.sortIndex === 'number')) continue;
    const ordered = sortFiles(list, 'manual');
    ordered.forEach((file, index) => {
      if (file.sortIndex !== index) {
        file.sortIndex = index;
        changed = true;
      }
    });
  }
  return { files, changed };
}

/** Reindex a sibling list after a manual reorder (0..n-1). */
export function reindexSortOrder<T extends { sortIndex?: number }>(
  ordered: T[],
): void {
  ordered.forEach((item, index) => {
    item.sortIndex = index;
  });
}

export function moveItemInOrderedList<T>(
  items: T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const next = [...items];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item!);
  return next;
}

export function siblingFoldersAtParent<F extends SortableFolder>(
  folders: readonly F[],
  parentId: string | null,
  side?: 'white' | 'black',
): F[] {
  return folders.filter((folder) => {
    if (isUnfiledSortFolder(folder)) return false;
    if (parentIdOf(folder) !== parentId) return false;
    if (parentId == null && side && folder.side !== side) return false;
    return true;
  });
}
