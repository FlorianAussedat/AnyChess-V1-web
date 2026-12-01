/**
 * Resolve openings export selection: files + folders (recursive), without
 * exporting the same line twice when a parent and descendant are both selected.
 */
import type { RepertoireFolder, StoredPgnFile } from './storage/types.ts';

export type OpeningExportSource = {
  id: string;
  filename: string;
  displayName?: string;
  folderId: string;
  pgnText: string;
};

function folderDescendantIds(
  rootId: string,
  folders: readonly RepertoireFolder[],
): Set<string> {
  const children = new Map<string | null, string[]>();
  for (const f of folders) {
    const parent = f.parentId ?? null;
    const list = children.get(parent) ?? [];
    list.push(f.id);
    children.set(parent, list);
  }
  const out = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return out;
}

/**
 * Collect unique files to export from selected folder/file ids.
 * When both a folder and a file inside it are selected, the file appears once.
 */
export function resolveOpeningExportSelection(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  selectedFolderIds: ReadonlySet<string>;
  selectedFileIds: ReadonlySet<string>;
}): OpeningExportSource[] {
  const folderIds = new Set<string>();
  for (const id of input.selectedFolderIds) {
    for (const desc of folderDescendantIds(id, input.folders)) {
      folderIds.add(desc);
    }
  }

  const byId = new Map<string, OpeningExportSource>();

  for (const file of input.files) {
    if (folderIds.has(file.folderId) || input.selectedFileIds.has(file.id)) {
      byId.set(file.id, {
        id: file.id,
        filename: file.filename,
        displayName: file.displayName,
        folderId: file.folderId,
        pgnText: file.pgnText,
      });
    }
  }

  return [...byId.values()];
}

/** All files under a single folder (recursive). */
export function resolveOpeningFolderExport(
  folderId: string,
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
): OpeningExportSource[] {
  return resolveOpeningExportSelection({
    folders,
    files,
    selectedFolderIds: new Set([folderId]),
    selectedFileIds: new Set(),
  });
}

/** All files in white / black / whole personal repertoire. */
export function resolveOpeningSideExport(
  side: 'white' | 'black' | 'all',
  folders: readonly RepertoireFolder[],
  files: readonly StoredPgnFile[],
): OpeningExportSource[] {
  const sideFolderIds = new Set(
    folders
      .filter((f) => {
        if (side === 'all') return true;
        return f.side === side;
      })
      .map((f) => f.id),
  );
  return files
    .filter((f) => sideFolderIds.has(f.folderId))
    .map((f) => ({
      id: f.id,
      filename: f.filename,
      displayName: f.displayName,
      folderId: f.folderId,
      pgnText: f.pgnText,
    }));
}
