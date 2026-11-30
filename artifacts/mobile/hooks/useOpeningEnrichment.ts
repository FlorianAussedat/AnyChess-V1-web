/**
 * React hook over the openings enrichment sidecar (favorites + custom tags).
 * Favorites are written through repertoireService.setFilePriority so the
 * Learning `priority` flag and the sidecar stay mirrored.
 */
import { useCallback, useEffect, useState } from 'react';
import { getActiveCloudEngine } from '@/lib/cloud';
import {
  openingEnrichmentStore,
  repertoireService,
  type OpeningTag,
  type OpeningTagColor,
} from '@/lib/repertoire';

export function useOpeningEnrichment() {
  const [ready, setReady] = useState(false);
  const [tick, setTick] = useState(0);
  const [tags, setTags] = useState<OpeningTag[]>([]);

  const refresh = useCallback(async () => {
    try {
      await repertoireService.ensureLoaded();
      await openingEnrichmentStore.ensureLoaded();
      await openingEnrichmentStore.mirrorPrioritiesFromFiles(repertoireService.getAllFiles());
      setTags(openingEnrichmentStore.getTags());
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, tick]);

  const bump = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => {
    const engine = getActiveCloudEngine();
    let revision = engine.getState().libraryRevision ?? 0;
    return engine.subscribe(() => {
      const next = engine.getState().libraryRevision ?? 0;
      if (next === revision) return;
      revision = next;
      openingEnrichmentStore.discardCachedSnapshot();
      bump();
    });
  }, [bump]);

  const isFavorite = useCallback(
    (fileId: string) => openingEnrichmentStore.isFavorite(fileId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick],
  );

  const tagIdsForFile = useCallback(
    (fileId: string) => openingEnrichmentStore.tagIdsForFile(fileId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick],
  );

  const setFavorite = useCallback(
    async (fileId: string, favorite: boolean) => {
      await repertoireService.setFilePriority(fileId, favorite);
      bump();
    },
    [bump],
  );

  const createTag = useCallback(
    async (name: string, color?: OpeningTagColor | string) => {
      const tag = await openingEnrichmentStore.createTag(name, color);
      bump();
      return tag;
    },
    [bump],
  );

  const renameTag = useCallback(
    async (tagId: string, name: string) => {
      const tag = await openingEnrichmentStore.renameTag(tagId, name);
      bump();
      return tag;
    },
    [bump],
  );

  const deleteTag = useCallback(
    async (tagId: string) => {
      await openingEnrichmentStore.deleteTag(tagId);
      bump();
    },
    [bump],
  );

  const setFileTags = useCallback(
    async (fileId: string, tagIds: readonly string[]) => {
      await openingEnrichmentStore.setFileTags(fileId, tagIds);
      bump();
    },
    [bump],
  );

  const addTagsToFiles = useCallback(
    async (fileIds: readonly string[], tagIds: readonly string[]) => {
      await openingEnrichmentStore.addTagsToFiles(fileIds, tagIds);
      bump();
    },
    [bump],
  );

  const removeTagsFromFiles = useCallback(
    async (fileIds: readonly string[], tagIds: readonly string[]) => {
      await openingEnrichmentStore.removeTagsFromFiles(fileIds, tagIds);
      bump();
    },
    [bump],
  );

  return {
    ready,
    tick,
    tags,
    isFavorite,
    tagIdsForFile,
    setFavorite,
    createTag,
    renameTag,
    deleteTag,
    setFileTags,
    addTagsToFiles,
    removeTagsFromFiles,
    refresh,
  };
}
