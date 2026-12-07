/**
 * React hook wrapping RepertoireService for the Openings management screens.
 * Keeps a local refresh counter so list UIs re-render after mutations.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getActiveCloudEngine } from '@/lib/cloud';
import {
  DEFAULT_OPENING_LIBRARY_SORT_MODE,
  loadOpeningLibrarySortMode,
  openingReviewLineActivationStore,
  repertoireService,
  saveOpeningLibrarySortMode,
  type OpeningLibrarySortMode,
  type OpeningSelectionMoveTarget,
  type RepertoireFolder,
  type RepertoireSide,
  type StoredPgnFile,
} from '@/lib/repertoire';

function seedFromCache(sortMode: OpeningLibrarySortMode): {
  ready: boolean;
  folders: RepertoireFolder[];
} {
  const cached = repertoireService.peekSnapshot();
  if (!cached) return { ready: false, folders: [] };
  return {
    ready: true,
    folders: repertoireService.getFolders(sortMode),
  };
}

export function useRepertoireLibrary() {
  const [sortMode, setSortModeState] = useState<OpeningLibrarySortMode>(
    DEFAULT_OPENING_LIBRARY_SORT_MODE,
  );
  const seed = seedFromCache(sortMode);
  const [ready, setReady] = useState(seed.ready);
  const [folders, setFolders] = useState<RepertoireFolder[]>(seed.folders);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);
  const [activationReady, setActivationReady] = useState(
    openingReviewLineActivationStore.isReady(),
  );
  const [activationError, setActivationError] = useState<string | null>(null);
  const [activationTick, setActivationTick] = useState(0);

  const refresh = useCallback(async () => {
    const hadCache = repertoireService.hasCachedSnapshot();
    if (hadCache) setRefreshing(true);
    try {
      await repertoireService.ensureLoaded();
      try {
        await repertoireService.migrateReviewLineActivation();
        setActivationReady(openingReviewLineActivationStore.isReady());
        setActivationError(null);
      } catch (migrationErr) {
        // Do not fall back to the legacy full pool — keep review empty until fixed.
        setActivationReady(false);
        setActivationError(
          migrationErr instanceof Error ? migrationErr.message : String(migrationErr),
        );
      }
      setFolders(repertoireService.getFolders(sortMode));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReady(true);
      setRefreshing(false);
    }
  }, [sortMode]);

  useEffect(() => {
    void loadOpeningLibrarySortMode().then(setSortModeState);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, tick]);

  const bump = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    return openingReviewLineActivationStore.subscribe(() => {
      setActivationReady(openingReviewLineActivationStore.isReady());
      setActivationTick((n) => n + 1);
      bump();
    });
  }, [bump]);

  const accountId = useRef<string | null>(getActiveCloudEngine().getState().user?.id ?? null);
  const libraryRevision = useRef(getActiveCloudEngine().getState().libraryRevision ?? 0);
  useEffect(() => {
    const engine = getActiveCloudEngine();
    return engine.subscribe(() => {
      const next = engine.getState().user?.id ?? null;
      const revision = engine.getState().libraryRevision ?? 0;
      if (next === accountId.current && revision === libraryRevision.current) return;
      libraryRevision.current = revision;
      accountId.current = next;
      repertoireService.discardCachedSnapshot();
      openingReviewLineActivationStore.discardCachedSnapshot();
      setActivationReady(false);
      bump();
    });
  }, [bump]);

  const createFolder = useCallback(
    async (
      name: string,
      side: RepertoireSide,
      enabled = true,
      parentId?: string | null,
    ) => {
      const folder = await repertoireService.createFolder(name, side, enabled, parentId);
      bump();
      return folder;
    },
    [bump],
  );

  const renameFolder = useCallback(
    async (folderId: string, name: string) => {
      const folder = await repertoireService.renameFolder(folderId, name);
      bump();
      return folder;
    },
    [bump],
  );

  const deleteFolder = useCallback(
    async (folderId: string, options?: { relocateContents?: boolean }) => {
      await repertoireService.deleteFolder(folderId, options);
      bump();
    },
    [bump],
  );

  const deleteFolderSubtree = useCallback(
    async (folderId: string) => {
      await repertoireService.deleteFolderSubtree(folderId);
      bump();
    },
    [bump],
  );

  const duplicateFolder = useCallback(
    async (
      folderId: string,
      options?: { includeSubtree?: boolean; nameSuffix?: string },
    ) => {
      const folder = await repertoireService.duplicateFolder(folderId, options);
      bump();
      return folder;
    },
    [bump],
  );

  const getFiles = useCallback((folderId: string): StoredPgnFile[] => {
    return repertoireService.getFiles(folderId, sortMode);
  }, [tick, sortMode]);

  const setSortMode = useCallback(async (mode: OpeningLibrarySortMode) => {
    setSortModeState(mode);
    await saveOpeningLibrarySortMode(mode);
  }, []);

  const getSubtreeFiles = useCallback((folderId: string): StoredPgnFile[] => {
    return repertoireService.getFilesInSubtree(folderId);
  }, [tick]);

  const importPgn = useCallback(
    async (
      folderId: string,
      filename: string,
      pgnText: string,
      displayName?: string,
    ) => {
      const file = await repertoireService.importPgn(
        folderId,
        filename,
        pgnText,
        displayName,
      );
      bump();
      return file;
    },
    [bump],
  );

  const renamePgnDisplayName = useCallback(
    async (fileId: string, displayName: string) => {
      const file = await repertoireService.renamePgnDisplayName(fileId, displayName);
      bump();
      return file;
    },
    [bump],
  );

  const movePgn = useCallback(
    async (fileId: string, targetFolderId: string) => {
      const file = await repertoireService.movePgn(fileId, targetFolderId);
      bump();
      return file;
    },
    [bump],
  );

  const movePgns = useCallback(
    async (fileIds: readonly string[], targetFolderId: string) => {
      const files = await repertoireService.movePgns(fileIds, targetFolderId);
      bump();
      return files;
    },
    [bump],
  );

  const moveFolder = useCallback(
    async (folderId: string, parentId: string | null, side?: RepertoireSide) => {
      const folder = await repertoireService.moveFolder(folderId, parentId, side);
      bump();
      return folder;
    },
    [bump],
  );

  const moveFolders = useCallback(
    async (folderIds: readonly string[], parentId: string | null, side?: RepertoireSide) => {
      const moved = await repertoireService.moveFolders(folderIds, parentId, side);
      bump();
      return moved;
    },
    [bump],
  );

  const moveSelection = useCallback(
    async (
      folderIds: readonly string[],
      fileIds: readonly string[],
      target: OpeningSelectionMoveTarget,
    ) => {
      const snap = await repertoireService.moveSelection(folderIds, fileIds, target);
      bump();
      return snap;
    },
    [bump],
  );

  const reorderFolder = useCallback(
    async (folderId: string, direction: 'up' | 'down') => {
      const folder = await repertoireService.reorderFolder(folderId, direction);
      bump();
      return folder;
    },
    [bump],
  );

  const reorderPgn = useCallback(
    async (fileId: string, direction: 'up' | 'down') => {
      const file = await repertoireService.reorderPgn(fileId, direction);
      bump();
      return file;
    },
    [bump],
  );

  const reorderFolderToIndex = useCallback(
    async (folderId: string, toIndex: number) => {
      const folder = await repertoireService.reorderFolderToIndex(folderId, toIndex);
      bump();
      return folder;
    },
    [bump],
  );

  const reorderPgnToIndex = useCallback(
    async (fileId: string, toIndex: number) => {
      const file = await repertoireService.reorderPgnToIndex(fileId, toIndex);
      bump();
      return file;
    },
    [bump],
  );

  const copyPgnToFolder = useCallback(
    async (fileId: string, targetFolderId: string) => {
      const file = await repertoireService.copyPgnToFolder(fileId, targetFolderId);
      bump();
      return file;
    },
    [bump],
  );

  const replacePgn = useCallback(
    async (fileId: string, pgnText: string, filename?: string) => {
      const file = await repertoireService.replacePgn(fileId, pgnText, filename);
      bump();
      return file;
    },
    [bump],
  );

  const deletePgn = useCallback(
    async (fileId: string) => {
      await repertoireService.deletePgn(fileId);
      bump();
    },
    [bump],
  );

  const setFileEnabled = useCallback(
    async (
      fileId: string,
      enabled: boolean,
      options?: { syncLineActivations?: boolean },
    ) => {
      const file = await repertoireService.setFileEnabled(fileId, enabled, options);
      bump();
      return file;
    },
    [bump],
  );

  const setReviewLineActivated = useCallback(
    async (fileId: string, pathId: string, activated: boolean) => {
      await repertoireService.setReviewLineActivated(fileId, pathId, activated);
      bump();
    },
    [bump],
  );

  const setFilePriority = useCallback(
    async (fileId: string, priority: boolean) => {
      const file = await repertoireService.setFilePriority(fileId, priority);
      bump();
      return file;
    },
    [bump],
  );

  const duplicateOpening = useCallback(
    async (
      fileId: string,
      options?: { displayName?: string; folderId?: string; copyTags?: boolean },
    ) => {
      const file = await repertoireService.duplicateOpening(fileId, options);
      bump();
      return file;
    },
    [bump],
  );

  const createVariantFromPly = useCallback(
    async (
      fileId: string,
      plyCount: number,
      options?: { displayName?: string; folderId?: string },
    ) => {
      const file = await repertoireService.createVariantFromPly(fileId, plyCount, options);
      bump();
      return file;
    },
    [bump],
  );

  const getFolder = useCallback(
    (folderId: string) => repertoireService.getFolder(folderId),
    [tick],
  );

  const setFolderSide = useCallback(
    async (folderId: string, side: RepertoireSide) => {
      const folder = await repertoireService.setFolderSide(folderId, side);
      bump();
      return folder;
    },
    [bump],
  );

  const setFolderEnabled = useCallback(
    async (folderId: string, enabled: boolean) => {
      const folder = await repertoireService.setFolderEnabled(folderId, enabled);
      bump();
      return folder;
    },
    [bump],
  );

  const getAllFiles = useCallback(
    () => repertoireService.getAllFiles(),
    [tick],
  );

  const getTrainableFolders = useCallback(
    () => repertoireService.getTrainableFolders(),
    [tick],
  );

  const getFoldersMissingSide = useCallback(
    () => repertoireService.getFoldersMissingSide(),
    [tick],
  );

  return {
    ready,
    folders,
    error,
    refreshing,
    refresh,
    sortMode,
    setSortMode,
    activationReady,
    activationError,
    activationTick,
    createFolder,
    renameFolder,
    deleteFolder,
    deleteFolderSubtree,
    duplicateFolder,
    getFolder,
    getFiles,
    getSubtreeFiles,
    movePgns,
    moveFolder,
    moveFolders,
    moveSelection,
    reorderFolder,
    reorderPgn,
    reorderFolderToIndex,
    reorderPgnToIndex,
    importPgn,
    replacePgn,
    deletePgn,
    renamePgnDisplayName,
    movePgn,
    copyPgnToFolder,
    setFileEnabled,
    setReviewLineActivated,
    setFilePriority,
    duplicateOpening,
    createVariantFromPly,
    setFolderSide,
    setFolderEnabled,
    getAllFiles,
    getTrainableFolders,
    getFoldersMissingSide,
  };
}
