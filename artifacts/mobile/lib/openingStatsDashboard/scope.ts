/**
 * Resolve repertoire line keys in the current filter scope.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTrainingSide } from '../openingStats/types.ts';
import type { RepertoireFolder, StoredPgnFile } from '../repertoire/storage/types.ts';
import type { ContinueLinePath } from '../continueLine/types.ts';
import { openingEnrichmentStore } from '../repertoire/OpeningEnrichmentStore.ts';
import { cachedTrainingPathsForPgn } from '../repertoire/trainingPathsCache.ts';
import { matchesDashboardTags, type OpeningStatsScopeFilter, type OpeningStatsSideFilter } from './filters.ts';

export type DashboardLineRef = {
  fileId: string;
  pathId: string;
  folderId: string;
  side: OpeningTrainingSide | null;
  displayName: string;
  folderName: string;
  pathSans: string[];
  contentRevision: number;
  favorite: boolean;
  tags: string[];
};

function folderDescendants(
  folders: readonly RepertoireFolder[],
  rootId: string,
): Set<string> {
  const children = new Map<string, string[]>();
  for (const f of folders) {
    const parent = (f as { parentId?: string | null }).parentId ?? null;
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(f.id);
    children.set(parent, list);
  }
  const out = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const child of children.get(id) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      stack.push(child);
    }
  }
  return out;
}

export function collectDashboardLines(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  scope: OpeningStatsScopeFilter;
  side: OpeningStatsSideFilter;
  tagIds?: readonly string[];
  favoritesOnly?: boolean;
}): DashboardLineRef[] {
  const byFolder = new Map(input.folders.map((f) => [f.id, f]));
  let folderIds: Set<string> | null = null;
  if (input.scope.kind === 'folder') {
    folderIds = folderDescendants(input.folders, input.scope.folderId);
  }

  const out: DashboardLineRef[] = [];
  for (const file of input.files) {
    const folder = byFolder.get(file.folderId);
    if (!folder) continue;
    if (folderIds && !folderIds.has(folder.id)) continue;

    const meta = openingEnrichmentStore.getFileMeta(file.id);
    const favorite = meta?.favorite === true;
    const tags = openingEnrichmentStore.tagIdsForFile(file.id);
    if ((input.scope.kind === 'favorites' || input.favoritesOnly) && !favorite) continue;
    if (!matchesDashboardTags(tags, input.tagIds ?? [])) continue;
    if (input.scope.kind === 'tag' && !tags.includes(input.scope.tag)) continue;

    const side = (folder.side === 'white' || folder.side === 'black' ? folder.side : null) as
      | OpeningTrainingSide
      | null;
    if (input.side !== 'all' && side !== input.side) continue;

    const contentRevision = openingEnrichmentStore.contentRevisionFor(file.id);
    const paths: ContinueLinePath[] = cachedTrainingPathsForPgn(file.pgnText);
    for (const path of paths) {
      if (input.scope.kind === 'line') {
        if (file.id !== input.scope.fileId || path.id !== input.scope.pathId) continue;
      }
      out.push({
        fileId: file.id,
        pathId: path.id,
        folderId: folder.id,
        side,
        displayName: file.displayName || file.filename || path.id,
        folderName: folder.name,
        pathSans: path.sans ?? [],
        contentRevision,
        favorite,
        tags,
      });
    }
  }
  return out;
}

export function dashboardLineKeys(lines: readonly DashboardLineRef[]): string[] {
  return lines.map((l) => openingStatsLineKey(l.fileId, l.pathId));
}

export function currentRevisionMap(
  lines: readonly DashboardLineRef[],
): Map<string, number> {
  const map = new Map<string, number>();
  for (const l of lines) {
    map.set(openingStatsLineKey(l.fileId, l.pathId), l.contentRevision);
  }
  return map;
}

/**
 * Line keys (`fileId:pathId`) for every folder including descendants —
 * required so folder tombstones hide only their own subtree.
 *
 * O(lines + folders): collect once, then roll each line key up to ancestors
 * (avoids O(folders × files) re-walks that dominated stats focus).
 */
export function folderLineKeyIndex(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
}): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const folder of input.folders) {
    index.set(folder.id, new Set());
  }
  const byId = new Map(input.folders.map((f) => [f.id, f]));
  const lines = collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: { kind: 'all' },
    side: 'all',
  });
  for (const line of lines) {
    const key = openingStatsLineKey(line.fileId, line.pathId);
    let folderId: string | null | undefined = line.folderId;
    const seen = new Set<string>();
    while (folderId && !seen.has(folderId)) {
      seen.add(folderId);
      const set = index.get(folderId);
      if (set) set.add(key);
      else index.set(folderId, new Set([key]));
      folderId = byId.get(folderId)?.parentId ?? null;
    }
  }
  return index;
}

/** Count lines in a folder scope including recursive descendants. */
export function countLinesInFolderScope(input: {
  folders: readonly RepertoireFolder[];
  files: readonly StoredPgnFile[];
  folderId: string;
}): number {
  return collectDashboardLines({
    folders: input.folders,
    files: input.files,
    scope: { kind: 'folder', folderId: input.folderId },
    side: 'all',
  }).length;
}
