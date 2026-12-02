/**
 * Explicit restore of AnyChess PGN presentation hints after import (PR09).
 *
 * Never changes the user-chosen destination folder or sortIndex.
 * Never imports account / line / stats identifiers.
 */
import { parsePgn } from './pgnParser.ts';
import {
  readAnyChessPgnImportHints,
  type AnyChessPgnImportHints,
} from './anyChessPgnMeta.ts';
import { normalizeTagName } from './openingEnrichment.ts';
import type { OpeningEnrichmentStore } from './OpeningEnrichmentStore.ts';

export type ApplyAnyChessPgnImportHintsOptions = {
  /** Apply favorite=true from metadata (never clears an existing favorite). */
  applyFavorite: boolean;
  /** Create-or-reuse tags by name and attach (no duplicate catalog entries). */
  applyTags: boolean;
  /**
   * Optional favorite writer (e.g. repertoireService.setFilePriority) so the
   * repertoire `priority` mirror stays aligned with enrichment.
   */
  setFavorite?: (fileId: string, favorite: boolean) => Promise<unknown>;
};

export function hintsFromPgnText(pgnText: string): AnyChessPgnImportHints {
  try {
    const game = parsePgn(pgnText)[0];
    return readAnyChessPgnImportHints(game?.headers ?? null);
  } catch {
    return { side: null, folderPath: null, tags: [], favorite: false };
  }
}

export function pgnBatchHasRestorableHints(
  lines: readonly { pgnText: string }[],
): boolean {
  return lines.some((line) => {
    const h = hintsFromPgnText(line.pgnText);
    return h.favorite || h.tags.length > 0;
  });
}

/**
 * Resolve tag ids by normalized name — reuse existing, create missing once.
 */
export async function ensureTagsByNames(
  store: OpeningEnrichmentStore,
  names: readonly string[],
): Promise<string[]> {
  await store.ensureLoaded();
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const key = normalizeTagName(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const existing = store.getTags().find((t) => normalizeTagName(t.name) === key);
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    try {
      const created = await store.createTag(raw.trim());
      ids.push(created.id);
    } catch {
      const again = store.getTags().find((t) => normalizeTagName(t.name) === key);
      if (again) ids.push(again.id);
    }
  }
  return ids;
}

export async function applyAnyChessPgnImportHints(
  store: OpeningEnrichmentStore,
  imported: readonly { id: string; pgnText: string }[],
  options: ApplyAnyChessPgnImportHintsOptions,
): Promise<{ favorites: number; tagsAttached: number }> {
  if (!options.applyFavorite && !options.applyTags) {
    return { favorites: 0, tagsAttached: 0 };
  }
  let favorites = 0;
  let tagsAttached = 0;
  for (const file of imported) {
    const hints = hintsFromPgnText(file.pgnText);
    if (options.applyFavorite && hints.favorite) {
      if (options.setFavorite) await options.setFavorite(file.id, true);
      else await store.setFavorite(file.id, true);
      favorites += 1;
    }
    if (options.applyTags && hints.tags.length) {
      const tagIds = await ensureTagsByNames(store, hints.tags);
      if (tagIds.length) {
        const current = store.tagIdsForFile(file.id);
        await store.setFileTags(file.id, [...current, ...tagIds]);
        tagsAttached += tagIds.length;
      }
    }
  }
  return { favorites, tagsAttached };
}
