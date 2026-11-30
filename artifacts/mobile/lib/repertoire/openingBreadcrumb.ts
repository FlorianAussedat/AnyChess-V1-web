/**
 * Compact ancestor path for openings folder navigation.
 */
import { folderParentId, isUnfiledTreeFolder } from './folderTree.ts';

export type BreadcrumbFolder = {
  id: string;
  name: string;
  parentId?: string | null;
  systemKey?: 'unfiled';
};

export type OpeningBreadcrumbCrumb = {
  id: string;
  name: string;
  /** True for the current folder (last crumb). */
  current: boolean;
};

/**
 * Root → … → current. Cycles/orphans stop early. Unfiled uses the provided label.
 */
export function openingFolderBreadcrumb(
  folders: readonly BreadcrumbFolder[],
  folderId: string,
  options: { unfiledLabel?: string } = {},
): OpeningBreadcrumbCrumb[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: BreadcrumbFolder[] = [];
  const guard = new Set<string>();
  let current = byId.get(folderId);
  while (current) {
    if (guard.has(current.id)) break;
    guard.add(current.id);
    chain.push(current);
    const parent = folderParentId(current);
    current = parent ? byId.get(parent) : undefined;
    if (chain.length > 64) break;
  }
  chain.reverse();
  return chain.map((folder, index) => ({
    id: folder.id,
    name: isUnfiledTreeFolder(folder)
      ? (options.unfiledLabel ?? folder.name)
      : folder.name,
    current: index === chain.length - 1,
  }));
}
