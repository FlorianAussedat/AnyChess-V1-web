/**
 * Presentation-only filters for the openings library (do not mutate sortIndex).
 */
import { pgnFileDisplayName, type RepertoireSide, type StoredPgnFile } from './storage/types.ts';
import type { OpeningTag } from './openingEnrichment.ts';

export type OpeningLibraryFilter = {
  side?: RepertoireSide | 'all';
  /** Restrict to these folder ids (already expanded subtree). */
  folderIds?: ReadonlySet<string> | null;
  favoritesOnly?: boolean;
  /** Match files that have ALL of these tag ids. */
  tagIds?: readonly string[];
  query?: string;
};

export type OpeningFilterableFile = StoredPgnFile & {
  favorite?: boolean;
  tagIds?: string[];
  folderSide?: RepertoireSide | null;
};

function normalizeQuery(query: string): string {
  return query.trim().toLocaleLowerCase('fr');
}

export function openingFileMatchesFilter(
  file: OpeningFilterableFile,
  filter: OpeningLibraryFilter,
  tagsById: ReadonlyMap<string, OpeningTag> = new Map(),
): boolean {
  const side = filter.side ?? 'all';
  if (side !== 'all') {
    if (file.folderSide !== side) return false;
  }
  if (filter.folderIds && !filter.folderIds.has(file.folderId)) return false;
  if (filter.favoritesOnly && file.favorite !== true) return false;
  if (filter.tagIds?.length) {
    const have = new Set(file.tagIds ?? []);
    if (!filter.tagIds.every((id) => have.has(id))) return false;
  }
  const q = filter.query ? normalizeQuery(filter.query) : '';
  if (q) {
    const name = normalizeQuery(pgnFileDisplayName(file));
    const filename = normalizeQuery(file.filename);
    const tagNames = (file.tagIds ?? [])
      .map((id) => tagsById.get(id)?.name ?? '')
      .join(' ')
      .toLocaleLowerCase('fr');
    if (!name.includes(q) && !filename.includes(q) && !tagNames.includes(q)) return false;
  }
  return true;
}

export function filterOpeningFiles<T extends OpeningFilterableFile>(
  files: readonly T[],
  filter: OpeningLibraryFilter,
  tagsById?: ReadonlyMap<string, OpeningTag>,
): T[] {
  return files.filter((file) => openingFileMatchesFilter(file, filter, tagsById));
}

export function activeOpeningFilterCount(filter: OpeningLibraryFilter): number {
  let n = 0;
  if (filter.side && filter.side !== 'all') n += 1;
  if (filter.favoritesOnly) n += 1;
  if (filter.tagIds?.length) n += 1;
  if (filter.query?.trim()) n += 1;
  return n;
}

export function emptyOpeningLibraryFilter(): OpeningLibraryFilter {
  return { side: 'all', favoritesOnly: false, tagIds: [], query: '' };
}
