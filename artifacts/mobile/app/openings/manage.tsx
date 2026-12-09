import { parseReaderPgn } from '@/lib/gameReader/parseReaderPgn';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { useOpeningTreeExpanded } from '@/hooks/useOpeningTreeExpanded';
import { useOpeningEnrichment } from '@/hooks/useOpeningEnrichment';
import {
  activeOpeningFilterCount,
  emptyOpeningLibraryFilter,
  exportOpeningLines,
  filterOpeningFiles,
  hasAssignedRepertoireSide,
  isOpeningFolderRoot,
  isUnfiledOpeningFolder,
  listChildFolders,
  needsOppositeSideMoveConfirm,
  openingExportInputsFromSources,
  openingFolderBreadcrumb,
  openingImportFilename,
  applyAnyChessPgnImportHints,
  openingEnrichmentStore,
  planOpeningPgnImport,
  pgnBatchHasRestorableHints,
  pgnFileDisplayName,
  pruneFileSelectionCoveredByFolders,
  pruneNestedFolderSelection,
  repertoireService,
  resolveOpeningExportSelection,
  resolveOpeningSideExport,
  selectLinesForImport,
  selectedPgnImports,
  selectionTotalCount,
  cachedTrainingPathsForPgn,
  countLinesNeedingActivation,
  openingReviewLineActivationStore,
  type OpeningExportFormat,
  type OpeningExportSource,
  type OpeningFilterableFile,
  type OpeningLibraryFilter,
  type RepertoireFolder,
  type RepertoireSide,
  type StoredPgnFile,
} from '@/lib/repertoire';
import { requestPgnExport } from '@/lib/files/presentChessExport';
import { pickPgnFile } from '@/lib/repertoire/pickPgnFile';
import {
  indexPgnGamesLight,
  MAX_OPENINGS_PGN_IMPORT_BATCH,
  type PgnGameIndexEntry,
} from '@/lib/gameLibrary';
import { parkExternalOpeningPgn } from '@/lib/openingStudy';
import { confirmAction } from '@/lib/openings/confirmAction';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { ScreenHeader } from '@/components/ScreenHeader';
import { LibraryFolderFab } from '@/components/library/LibraryFolderFab';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import { NameModal } from '@/components/openings/NameModal';
import { FolderPickModal } from '@/components/openings/FolderPickModal';
import { ManageOpeningTree } from '@/components/openings/ManageOpeningTree';
import { OpeningSortMenu } from '@/components/openings/OpeningSortMenu';
import { OpeningFilterBar } from '@/components/openings/OpeningFilterBar';
import { OpeningTagsModal } from '@/components/openings/OpeningTagsModal';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OpeningExportModal } from '@/components/openings/OpeningExportModal';
import { RepertoireDuplicateGroups } from '@/components/openings/tree/RepertoireDuplicateGroups';
import { RepertoireSidePicker, sideLabel } from '@/components/RepertoireSidePicker';
import {
  PgnGameSelectModal,
  type PgnGameSelectCandidate,
} from '@/components/parties/PgnGameSelectModal';
import { localStorageErrorMessageKey } from '@/lib/storage/localStorageErrors';
import { CloudOperationError } from '@/lib/cloud/diagnostics';
import { buildRepertoireHealthReport } from '@/lib/openingTree';
import type { MessageKey } from '@/lib/i18n/messages';

function openingsPersistErrorMessage(
  err: unknown,
  t: (key: MessageKey) => string,
): string {
  if (err instanceof CloudOperationError) {
    return t(localStorageErrorMessageKey(err));
  }
  if (err instanceof Error && /^[a-z_]+$/.test(err.message)) {
    return t(localStorageErrorMessageKey(err));
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return t('cloud.errorLocalStorage');
}

type PendingImport = {
  filename: string;
  sourceText: string;
  entries: PgnGameIndexEntry[];
  selectedIndices: number[];
};

export default function OpeningsManageScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { communityPublicationId } = useLocalSearchParams<{
    communityPublicationId?: string;
  }>();
  const access = usePersonalPgnAccess();

  const {
    ready,
    folders,
    error,
    sortMode,
    setSortMode,
    createFolder,
    renameFolder,
    deleteFolder,
    deleteFolderSubtree,
    duplicateFolder,
    getFiles,
    getAllFiles,
    importPgn,
    deletePgn,
    renamePgnDisplayName,
    moveFolder,
    moveSelection,
    reorderFolder,
    reorderPgn,
    reorderFolderToIndex,
    reorderPgnToIndex,
    setFolderSide,
    setFolderEnabled,
    setFileEnabled,
    duplicateOpening,
  } = useRepertoireLibrary();
  const enrichment = useOpeningEnrichment();
  const { expanded, toggle: toggleExpanded, expand: expandFolders } = useOpeningTreeExpanded();
  const scrollRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  const [dragging, setDragging] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createSide, setCreateSide] = useState<RepertoireSide | null>(null);
  const [createParent, setCreateParent] = useState<RepertoireFolder | null>(null);
  const [renameTarget, setRenameTarget] = useState<RepertoireFolder | null>(null);
  const [renameFile, setRenameFile] = useState<StoredPgnFile | null>(null);
  const [moveFile, setMoveFile] = useState<StoredPgnFile | null>(null);
  const [moveFileIds, setMoveFileIds] = useState<string[] | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<RepertoireFolder | null>(null);
  const [moveFolderIds, setMoveFolderIds] = useState<string[] | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [nameDraft, setNameDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [gameSelectOpen, setGameSelectOpen] = useState(false);
  const [gameCandidates, setGameCandidates] = useState<PgnGameSelectCandidate[]>([]);
  const [gameSelected, setGameSelected] = useState<Set<string>>(new Set());
  const [folderPickOpen, setFolderPickOpen] = useState(false);
  const [createPgn, setCreatePgn] = useState(false);
  const [createPgnFolderId, setCreatePgnFolderId] = useState<string | null>(null);
  const [createPgnNameOpen, setCreatePgnNameOpen] = useState(false);
  const [pgnPickMode, setPgnPickMode] = useState<'import' | 'edit' | null>(null);
  const [filter, setFilter] = useState<OpeningLibraryFilter>(() => emptyOpeningLibraryFilter());
  const [duplicateTarget, setDuplicateTarget] = useState<StoredPgnFile | null>(null);
  const [tagsModal, setTagsModal] = useState<
    { kind: 'file'; file: StoredPgnFile } | { kind: 'bulk' } | { kind: 'catalog' } | null
  >(null);
  const [tagsError, setTagsError] = useState<string | null>(null);
  const [healthOpen, setHealthOpen] = useState(false);

  const filterActive = activeOpeningFilterCount(filter) > 0;
  const allFiles = useMemo(() => getAllFiles(), [getAllFiles]);
  const healthReport = useMemo(() => {
    if (!healthOpen) return null;
    return buildRepertoireHealthReport({
      folders,
      files: allFiles,
    });
  }, [allFiles, folders, healthOpen]);
  const tagsById = useMemo(
    () => new Map(enrichment.tags.map((tag) => [tag.id, tag])),
    [enrichment.tags],
  );
  // Presentation-only: never rewrites sortIndex or file order in storage.
  const visibleFiles = useMemo(() => {
    if (!filterActive) return allFiles;
    const decorated: OpeningFilterableFile[] = allFiles.map((file) => ({
      ...file,
      favorite: enrichment.isFavorite(file.id),
      tagIds: enrichment.tagIdsForFile(file.id),
    }));
    const matching = new Set(filterOpeningFiles(decorated, filter, tagsById).map((f) => f.id));
    return allFiles.filter((file) => matching.has(file.id));
  }, [allFiles, enrichment.isFavorite, enrichment.tagIdsForFile, filter, filterActive, tagsById]);
  const visibleFolders = useMemo(() => {
    if (!filterActive) return folders;
    const keep = new Set<string>();
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    for (const file of visibleFiles) {
      let id: string | null | undefined = file.folderId;
      while (id && !keep.has(id)) {
        keep.add(id);
        id = byId.get(id)?.parentId;
      }
    }
    return folders.filter((folder) => keep.has(folder.id));
  }, [filterActive, folders, visibleFiles]);
  const visibleExpanded = useMemo<ReadonlySet<string>>(
    () => (filterActive ? new Set(visibleFolders.map((folder) => folder.id)) : expanded),
    [expanded, filterActive, visibleFolders],
  );

  const whiteFolders = useMemo(
    () =>
      visibleFolders.filter(
        (f) => f.side === 'white' && !isUnfiledOpeningFolder(f) && isOpeningFolderRoot(f),
      ),
    [visibleFolders],
  );
  const blackFolders = useMemo(
    () =>
      visibleFolders.filter(
        (f) => f.side === 'black' && !isUnfiledOpeningFolder(f) && isOpeningFolderRoot(f),
      ),
    [visibleFolders],
  );
  const unassignedFolders = useMemo(
    () =>
      visibleFolders.filter(
        (f) =>
          !hasAssignedRepertoireSide(f.side) &&
          !isUnfiledOpeningFolder(f) &&
          isOpeningFolderRoot(f),
      ),
    [visibleFolders],
  );
  const unfiledFolder = useMemo(
    () => visibleFolders.find((f) => isUnfiledOpeningFolder(f)) ?? null,
    [visibleFolders],
  );

  const openCreatePgn = useCallback(() => {
    setFormError(null);
    setStatusMsg(null);
    setMoveFile(null);
    setPendingImport(null);
    setCreatePgn(true);
    setFolderPickOpen(true);
  }, []);

  const openCreate = useCallback((parent?: RepertoireFolder | null) => {
    setNameDraft('');
    setCreateParent(parent ?? null);
    setCreateSide(parent?.side ?? null);
    setFormError(null);
    setCreateOpen(true);
  }, []);

  const beginFolderPick = useCallback((pending: PendingImport) => {
    setPendingImport(pending);
    setGameSelectOpen(false);
    setFolderPickOpen(true);
  }, []);

  const clearImportFlow = useCallback(() => {
    setPendingImport(null);
    setGameSelectOpen(false);
    setFolderPickOpen(false);
    setGameCandidates([]);
    setGameSelected(new Set());
    setPgnPickMode(null);
  }, []);

  const displayNameFromFilename = (filename: string) =>
    filename.replace(/\.pgn$/i, '').trim() || filename;

  const launchExternalEditor = useCallback(
    (
      filename: string,
      sourceText: string,
      entries: PgnGameIndexEntry[],
      selectedIndices: number[],
    ) => {
      const items = selectedPgnImports(sourceText, entries, selectedIndices, filename);
      const item = items[0];
      if (!item) return;
      if (!parseReaderPgn(item.pgnText, { allowEmptyMoves: true }).ok) { setStatusMsg(t('files.invalidPgn')); return; }
      parkExternalOpeningPgn({
        pgnText: item.pgnText,
        displayName: item.displayName || displayNameFromFilename(filename),
      });
      clearImportFlow();
      router.push('/openings/annotate?external=1' as Href);
    },
    [clearImportFlow, router, t],
  );

  const pickOpeningPgn = useCallback(
    async (mode: 'import' | 'edit') => {
      setFormError(null);
      setStatusMsg(null);
      setMoveFile(null);
      setCreatePgn(false);
      setPgnPickMode(mode);
      try {
        const picked = await pickPgnFile();
        if (!picked) {
          setPgnPickMode(null);
          return;
        }
        const indexed = indexPgnGamesLight(picked.text);
        if (indexed.entries.length === 0) {
          setStatusMsg(t('openings.noValidPositions'));
          setPgnPickMode(null);
          return;
        }
        if (indexed.entries.length === 1) {
          if (mode === 'edit') {
            launchExternalEditor(
              picked.filename,
              picked.text,
              indexed.entries,
              [indexed.entries[0]!.index],
            );
            return;
          }
          beginFolderPick({
            filename: picked.filename,
            sourceText: picked.text,
            entries: indexed.entries,
            selectedIndices: [indexed.entries[0]!.index],
          });
          return;
        }
        const candidates: PgnGameSelectCandidate[] = indexed.entries.map((e) => ({
          ...e,
          id: `g-${e.index}`,
          sourceLabel: picked.filename,
        }));
        setPendingImport({
          filename: picked.filename,
          sourceText: picked.text,
          entries: indexed.entries,
          selectedIndices: [],
        });
        setGameCandidates(candidates);
        setGameSelected(new Set());
        setGameSelectOpen(true);
      } catch (error) {
        const reason = error instanceof Error ? error.message : '';
        setStatusMsg(t(reason === 'empty' ? 'files.empty' : reason === 'tooLarge' ? 'files.tooLarge' : 'files.unreadable'));
        setPgnPickMode(null);
      }
    },
    [beginFolderPick, launchExternalEditor, t],
  );

  const [exportOpen, setExportOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<OpeningExportFormat>('independent');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportSources, setExportSources] = useState<OpeningExportSource[]>([]);

  const openImport = useCallback(() => {
    router.push('/openings/import' as Href);
  }, [router]);

  const exportSelectionSources = useMemo(() => {
    const count = selectionTotalCount(selectedFolderIds.size, selectedFileIds.size);
    if (!selecting || count === 0) return [];
    return resolveOpeningExportSelection({
      folders,
      files: getAllFiles(),
      selectedFolderIds,
      selectedFileIds,
    });
  }, [folders, getAllFiles, selectedFileIds, selectedFolderIds, selecting]);

  const beginExport = useCallback((sources: OpeningExportSource[]) => {
    if (sources.length === 0) {
      setStatusMsg(t('openings.noValidPositions'));
      return;
    }
    setExportSources(sources);
    setExportFormat('independent');
    setExportOpen(true);
  }, [t]);

  const runExportSelection = useCallback(async () => {
    if (exportSources.length === 0) return;
    setExportBusy(true);
    try {
      const sideByFolderId = new Map(
        folders.map((f) => [f.id, (f.side ?? null) as RepertoireSide | null]),
      );
      const folderPathById = new Map(
        folders.map((f) => [
          f.id,
          openingFolderBreadcrumb(folders, f.id, { unfiledLabel: t('openings.toClassify') })
            .map((c) => c.name)
            .join('/'),
        ]),
      );
      const tagsByFileId = new Map<string, string[]>();
      const favoriteByFileId = new Map<string, boolean>();
      for (const src of exportSources) {
        const tagIds = enrichment.tagIdsForFile(src.id);
        const tagNames = tagIds
          .map((id) => enrichment.tags.find((tag) => tag.id === id)?.name)
          .filter((n): n is string => !!n);
        if (tagNames.length) tagsByFileId.set(src.id, tagNames);
        if (enrichment.isFavorite(src.id)) favoriteByFileId.set(src.id, true);
      }
      const inputs = openingExportInputsFromSources(exportSources, {
        sideByFolderId,
        folderPathById,
        tagsByFileId,
        favoriteByFileId,
      });
      const exported = exportOpeningLines(inputs, exportFormat);
      if (!exported.pgnText.trim()) {
        setStatusMsg(t('files.failed'));
        return;
      }
      await requestPgnExport(
        exportSources.length === 1
          ? exportSources[0]!.filename
          : 'anychess-openings.pgn',
        exported.pgnText,
      );
      setExportOpen(false);
      setExportSources([]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setExportBusy(false);
    }
  }, [enrichment, exportFormat, exportSources, folders, t]);

  const openEditPgn = useCallback(() => {
    void pickOpeningPgn('edit');
  }, [pickOpeningPgn]);

  const confirmGameSelect = useCallback(() => {
    if (!pendingImport) return;
    const indices = [...gameSelected]
      .map((id) => Number(id.replace(/^g-/, '')))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    if (indices.length === 0) return;
    if (pgnPickMode === 'edit') {
      launchExternalEditor(
        pendingImport.filename,
        pendingImport.sourceText,
        pendingImport.entries,
        [indices[0]!],
      );
      return;
    }
    beginFolderPick({
      ...pendingImport,
      selectedIndices: indices,
    });
  }, [beginFolderPick, gameSelected, launchExternalEditor, pendingImport, pgnPickMode]);

  const importIntoFolder = useCallback(
    async (folderId: string) => {
      if (!pendingImport) return;
      setBusy(true);
      setFormError(null);
      try {
        const imports = selectedPgnImports(
          pendingImport.sourceText,
          pendingImport.entries,
          pendingImport.selectedIndices,
          pendingImport.filename,
        );
        const folder = folders.find((f) => f.id === folderId) ?? null;
        const side = folder && hasAssignedRepertoireSide(folder.side) ? folder.side : null;
        const sourceText = imports.map((item) => item.pgnText.trim()).filter(Boolean).join('\n\n');
        const plan = planOpeningPgnImport({
          pgnText: sourceText,
          side,
          existingFiles: getAllFiles(),
          destinationFolderId: folderId,
        });
        const lines = selectLinesForImport(plan, 'skip') ?? [];
        if (lines.length === 0 && plan.linesDetected > 0) {
          setStatusMsg(
            t('openings.importResultSummary', {
              imported: 0,
              skipped: plan.duplicateCount,
              invalid: plan.invalidCount,
              destination: folder?.name ?? folderId,
            }),
          );
          clearImportFlow();
          return;
        }
        let importedFiles: StoredPgnFile[] = [];
        if (lines.length > 0) {
          const batch = await repertoireService.importOpeningLinesBatch(
            folderId,
            lines.map((line, index) => ({
              filename: openingImportFilename(line.suggestedName, index),
              pgnText: line.pgnText,
              displayName: line.suggestedName,
            })),
          );
          importedFiles = batch.imported;
        } else {
          // Fallback: legacy single-game write when expansion finds nothing.
          for (const item of imports) {
            importedFiles.push(
              await importPgn(folderId, item.filename, item.pgnText, item.displayName),
            );
          }
        }
        clearImportFlow();
        expandFolders([folderId]);
        if (
          importedFiles.length > 0 &&
          pgnBatchHasRestorableHints(importedFiles)
        ) {
          const files = importedFiles;
          confirmAction(
            t('openings.importRestoreMetaTitle'),
            t('openings.importRestoreMetaBody'),
            () => {
              void applyAnyChessPgnImportHints(openingEnrichmentStore, files, {
                applyFavorite: true,
                applyTags: true,
                setFavorite: (fileId, favorite) =>
                  repertoireService.setFilePriority(fileId, favorite),
              })
                .then(() => enrichment.refresh())
                .catch(() => undefined);
            },
            {
              confirmLabel: t('common.yes'),
              cancelLabel: t('common.no'),
            },
          );
        }
      } catch (err) {
        const message = openingsPersistErrorMessage(err, t);
        setFormError(message);
        setStatusMsg(message);
      } finally {
        setBusy(false);
      }
    },
    [clearImportFlow, enrichment, expandFolders, folders, getAllFiles, importPgn, pendingImport, t],
  );

  const submitCreate = useCallback(async () => {
    const side = createParent && hasAssignedRepertoireSide(createParent.side)
      ? createParent.side
      : createSide;
    if (!side) {
      setFormError(t('openings.sideRequired'));
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const folder = await createFolder(nameDraft, side, true, createParent?.id ?? null);
      setCreateOpen(false);
      setCreateParent(null);
      if (pendingImport) {
        await importIntoFolder(folder.id);
        return;
      }
      if (createPgn) {
        setCreatePgnFolderId(folder.id);
        setCreatePgn(false);
        setNameDraft(t('openings.newStudyDefault'));
        setCreatePgnNameOpen(true);
        return;
      }
      expandFolders([folder.id, ...(createParent ? [createParent.id] : [])]);
    } catch (err) {
      setFormError(openingsPersistErrorMessage(err, t));
    } finally {
      setBusy(false);
    }
  }, [createFolder, createParent, createPgn, createSide, expandFolders, importIntoFolder, nameDraft, pendingImport, t]);

  const submitRenameFolder = useCallback(async () => {
    if (!renameTarget) return;
    setBusy(true);
    setFormError(null);
    try {
      await renameFolder(renameTarget.id, nameDraft);
      setRenameTarget(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [nameDraft, renameFolder, renameTarget]);

  const submitRenameFile = useCallback(async () => {
    if (!renameFile) return;
    setBusy(true);
    setFormError(null);
    try {
      await renamePgnDisplayName(renameFile.id, nameDraft);
      setRenameFile(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [nameDraft, renameFile, renamePgnDisplayName]);

  const confirmSideChange = useCallback(
    (from: RepertoireFolder | null, to: RepertoireFolder | null, run: () => void) => {
      if (!needsOppositeSideMoveConfirm(from, to)) {
        run();
        return;
      }
      confirmAction(
        t('openings.changeSideConfirmTitle'),
        t('openings.changeSideConfirmBody', {
          from: from?.side ? sideLabel(from.side) : '',
          to: to?.side ? sideLabel(to.side) : '',
        }),
        run,
      );
    },
    [t],
  );

  const applyAtomicMove = useCallback(
    async (
      folderIds: string[],
      fileIds: string[],
      target:
        | { kind: 'folder'; folderId: string }
        | { kind: 'root'; side: RepertoireSide },
    ) => {
      setBusy(true);
      try {
        await moveSelection(folderIds, fileIds, target);
        setMoveFolderTarget(null);
        setMoveFolderIds(null);
        setMoveFile(null);
        setMoveFileIds(null);
        setSelecting(false);
        setSelectedFolderIds(new Set());
        setSelectedFileIds(new Set());
        setFolderPickOpen(false);
        if (target.kind === 'folder') expandFolders([target.folderId]);
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [expandFolders, moveSelection],
  );

  const onPickMoveFolder = useCallback(
    (targetFolderId: string) => {
      const ids = moveFileIds ?? (moveFile ? [moveFile.id] : []);
      if (ids.length === 0) return;
      const library = getAllFiles();
      const to = folders.find((folder) => folder.id === targetFolderId) ?? null;
      const changesSide = ids.some((id) => {
        const file = library.find((item) => item.id === id);
        const from = folders.find((folder) => folder.id === file?.folderId) ?? null;
        return needsOppositeSideMoveConfirm(from, to);
      });
      const run = () => {
        void applyAtomicMove([], ids, { kind: 'folder', folderId: targetFolderId });
      };
      if (!changesSide) {
        run();
        return;
      }
      const sample = library.find((item) => ids.includes(item.id));
      const from = folders.find((folder) => folder.id === sample?.folderId) ?? null;
      confirmSideChange(from, to, run);
    },
    [applyAtomicMove, confirmSideChange, folders, getAllFiles, moveFile, moveFileIds],
  );

  const applyFolderMove = useCallback(
    async (parentId: string | null, side?: RepertoireSide) => {
      const ids = moveFolderIds ?? (moveFolderTarget ? [moveFolderTarget.id] : []);
      const files = moveFileIds ?? [];
      if (ids.length === 0 && files.length === 0) return;
      if (parentId == null) {
        if (!side) return;
        await applyAtomicMove(ids, files, { kind: 'root', side });
        return;
      }
      await applyAtomicMove(ids, files, { kind: 'folder', folderId: parentId });
    },
    [applyAtomicMove, moveFileIds, moveFolderIds, moveFolderTarget],
  );

  const onDragMove = useCallback((absoluteY: number) => {
    const { height } = Dimensions.get('window');
    const edge = 72;
    if (absoluteY < edge) {
      scrollOffsetRef.current = Math.max(0, scrollOffsetRef.current - 18);
      scrollRef.current?.scrollTo({ y: scrollOffsetRef.current, animated: false });
    } else if (absoluteY > height - edge) {
      scrollOffsetRef.current += 18;
      scrollRef.current?.scrollTo({ y: scrollOffsetRef.current, animated: false });
    }
  }, []);

  const clearSelection = useCallback(() => {
    setSelecting(false);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
  }, []);

  const selectAllVisible = useCallback(() => {
    const nextFiles = new Set<string>();
    const nextFolders = new Set<string>();
    for (const folder of visibleFolders) {
      if (!isUnfiledOpeningFolder(folder)) nextFolders.add(folder.id);
    }
    for (const file of visibleFiles) nextFiles.add(file.id);
    setSelectedFolderIds(nextFolders);
    setSelectedFileIds(nextFiles);
  }, [visibleFiles, visibleFolders]);

  const openBulkMove = useCallback(() => {
    const folderIds = pruneNestedFolderSelection(folders, [...selectedFolderIds]);
    const fileIds = pruneFileSelectionCoveredByFolders(
      folders,
      getAllFiles(),
      folderIds,
      [...selectedFileIds],
    );
    setMoveFile(null);
    setCreatePgn(false);
    setPendingImport(null);
    if (folderIds.length > 0 && fileIds.length === 0) {
      setMoveFileIds(null);
      setMoveFolderTarget(null);
      setMoveFolderIds(folderIds);
      setFolderPickOpen(true);
      return;
    }
    if (fileIds.length > 0 && folderIds.length === 0) {
      setMoveFolderTarget(null);
      setMoveFolderIds(null);
      setMoveFileIds(fileIds);
      setFolderPickOpen(true);
      return;
    }
    // Mixed: move folders first destination, then remaining files to same target via two-step UX —
    // require a single destination; apply folders then files.
    setMoveFolderIds(folderIds);
    setMoveFileIds(fileIds);
    setMoveFolderTarget(null);
    setMoveFile(null);
    setFolderPickOpen(true);
  }, [folders, getAllFiles, selectedFileIds, selectedFolderIds]);

  const selectedCount = selectionTotalCount(selectedFolderIds.size, selectedFileIds.size);

  const openDuplicate = useCallback(
    (file: StoredPgnFile) => {
      setFormError(null);
      setNameDraft(t('openings.duplicateNameDefault', { name: pgnFileDisplayName(file) }));
      setDuplicateTarget(file);
    },
    [t],
  );

  const submitDuplicate = useCallback(async () => {
    if (!duplicateTarget) return;
    setBusy(true);
    setFormError(null);
    try {
      const created = await duplicateOpening(duplicateTarget.id, {
        displayName: nameDraft.trim() || undefined,
      });
      setDuplicateTarget(null);
      expandFolders([created.folderId]);
      router.push(
        `/openings/annotate?fileId=${encodeURIComponent(created.id)}&intentionalDuplicate=1` as Href,
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [duplicateOpening, duplicateTarget, expandFolders, nameDraft, router]);

  const closeTagsModal = useCallback(() => {
    setTagsModal(null);
    setTagsError(null);
  }, []);

  const runTagsAction = useCallback(
    async (action: () => Promise<unknown>, closeAfter: boolean) => {
      setBusy(true);
      setTagsError(null);
      try {
        await action();
        if (closeAfter) closeTagsModal();
      } catch (err) {
        setTagsError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [closeTagsModal],
  );

  const removeDeletedTagFromFilter = useCallback(
    async (tagId: string) => {
      await enrichment.deleteTag(tagId);
      setFilter((prev) =>
        prev.tagIds?.includes(tagId)
          ? { ...prev, tagIds: prev.tagIds.filter((id) => id !== tagId) }
          : prev,
      );
    },
    [enrichment],
  );

  const askDeleteFolder = useCallback(
    (folder: RepertoireFolder) => {
      const children = listChildFolders(folders, folder.id);
      const contained = getFiles(folder.id);
      if (children.length === 0 && contained.length === 0) {
        confirmAction(
          t('openings.deleteFolderTitle'),
          t('openings.deleteEmptyFolderBody', { name: folder.name }),
          () => {
            void deleteFolder(folder.id);
          },
          { destructive: true, confirmLabel: t('openings.delete') },
        );
        return;
      }
      const parent = folder.parentId
        ? folders.find((item) => item.id === folder.parentId) ?? null
        : null;
      const parentName = parent
        ? isUnfiledOpeningFolder(parent)
          ? t('openings.toClassify')
          : parent.name
        : '';
      presentAppDialog({
        title: t('openings.deleteFolderTitle'),
        message: parent
          ? t('openings.deleteFolderKeepBody', { name: folder.name, parent: parentName })
          : t('openings.deleteFolderKeepRootBody', { name: folder.name }),
        variant: 'destructive',
        actions: [
          {
            label: t('openings.keepContents'),
            onPress: () => {
              void deleteFolder(folder.id, { relocateContents: true });
            },
          },
          {
            label: t('openings.deleteFolderSubtree'),
            variant: 'destructive',
            onPress: () => {
              presentAppDialog({
                title: t('openings.deleteFolderSubtree'),
                message: t('openings.deleteFolderSubtreeBody', { name: folder.name }),
                variant: 'destructive',
                actions: [
                  {
                    label: t('openings.deleteFolderSubtree'),
                    variant: 'destructive',
                    onPress: () => {
                      void deleteFolderSubtree(folder.id);
                    },
                  },
                  { label: t('common.cancel'), onPress: () => {} },
                ],
              });
            },
          },
          { label: t('common.cancel'), onPress: () => {} },
        ],
      });
    },
    [deleteFolder, deleteFolderSubtree, folders, getFiles, t],
  );

  const askDuplicateFolder = useCallback(
    (folder: RepertoireFolder) => {
      confirmAction(
        t('openings.duplicateFolder'),
        t('openings.duplicateFolderBody'),
        () => {
          void (async () => {
            try {
              const created = await duplicateFolder(folder.id, { includeSubtree: true });
              expandFolders([created.id]);
            } catch (err) {
              presentAppDialog({
                title: t('openings.duplicateFolder'),
                message: err instanceof Error ? err.message : String(err),
                variant: 'destructive',
                actions: [{ label: t('common.close'), onPress: () => {} }],
              });
            }
          })();
        },
        { confirmLabel: t('openings.duplicateFolder') },
      );
    },
    [duplicateFolder, expandFolders, t],
  );

  const treeProps = {
    folders: visibleFolders,
    files: visibleFiles,
    expanded: visibleExpanded,
    reorderDisabled: filterActive,
    isFavorite: enrichment.isFavorite,
    onToggleFavorite: (file: StoredPgnFile) => {
      void enrichment.setFavorite(file.id, !enrichment.isFavorite(file.id));
    },
    tagLabels: (fileId: string) =>
      enrichment
        .tagIdsForFile(fileId)
        .map((id) => tagsById.get(id))
        .filter((tag): tag is NonNullable<typeof tag> => tag != null)
        .map((tag) => ({ id: tag.id, name: tag.name, color: tag.color })),
    onDuplicateFile: openDuplicate,
    onManageTags: (file: StoredPgnFile) => {
      setTagsError(null);
      setTagsModal({ kind: 'file', file });
    },
    onToggle: toggleExpanded,
    sortMode,
    selecting,
    selectedFileIds,
    selectedFolderIds,
    onToggleSelectedFile: (fileId: string) => {
      setSelectedFileIds((prev) => {
        const next = new Set(prev);
        if (next.has(fileId)) next.delete(fileId);
        else next.add(fileId);
        return next;
      });
    },
    onToggleSelectedFolder: (folderId: string) => {
      setSelectedFolderIds((prev) => {
        const next = new Set(prev);
        if (next.has(folderId)) next.delete(folderId);
        else next.add(folderId);
        return next;
      });
    },
    onCreateSubfolder: (folder: RepertoireFolder) => openCreate(folder),
    onRenameFolder: (folder: RepertoireFolder) => {
      setRenameTarget(folder);
      setNameDraft(folder.name);
      setFormError(null);
    },
    onMoveFolder: (folder: RepertoireFolder) => {
      setMoveFile(null);
      setMoveFileIds(null);
      setMoveFolderIds(null);
      setCreatePgn(false);
      setPendingImport(null);
      setMoveFolderTarget(folder);
      setFolderPickOpen(true);
    },
    onDeleteFolder: askDeleteFolder,
    onDuplicateFolder: askDuplicateFolder,
    onPublishFolder: (folder: RepertoireFolder) => {
      const pubQuery = communityPublicationId
        ? `&publicationId=${encodeURIComponent(String(communityPublicationId))}`
        : '';
      router.push(
        `/openings/community/publish?folderId=${encodeURIComponent(folder.id)}${pubQuery}` as Href,
      );
    },
    onReorderFolder: (folder: RepertoireFolder, direction: 'up' | 'down') => {
      void reorderFolder(folder.id, direction);
    },
    onReorderFile: (file: StoredPgnFile, direction: 'up' | 'down') => {
      void reorderPgn(file.id, direction);
    },
    onReorderFolderToIndex: (folder: RepertoireFolder, toIndex: number) => {
      void reorderFolderToIndex(folder.id, toIndex);
    },
    onReorderFileToIndex: (file: StoredPgnFile, toIndex: number) => {
      void reorderPgnToIndex(file.id, toIndex);
    },
    onDragActiveChange: setDragging,
    onDragMove,
    onSetSide: (folderId: string, side: RepertoireSide) => {
      void setFolderSide(folderId, side);
    },
    onSetFolderEnabled: (folderId: string, enabled: boolean) => {
      if (!enabled) {
        void setFolderEnabled(folderId, enabled);
        return;
      }
      void (async () => {
        await openingReviewLineActivationStore.ensureLoaded();
        const subtree = repertoireService.getFilesInSubtree(folderId);
        const count = countLinesNeedingActivation(
          subtree,
          openingReviewLineActivationStore.getSnapshot(),
          cachedTrainingPathsForPgn,
        );
        if (count <= 0) {
          void setFolderEnabled(folderId, enabled);
          return;
        }
        confirmAction(
          t('openings.activateInReview'),
          t('openings.activateLinesConfirm', { count }),
          () => {
            void setFolderEnabled(folderId, enabled);
          },
        );
      })();
    },
    onSetFileEnabled: (fileId: string, enabled: boolean) => {
      if (!enabled) {
        void setFileEnabled(fileId, enabled);
        return;
      }
      void (async () => {
        await openingReviewLineActivationStore.ensureLoaded();
        const file = repertoireService.getFile(fileId);
        if (!file) {
          void setFileEnabled(fileId, enabled);
          return;
        }
        const count = countLinesNeedingActivation(
          [file],
          openingReviewLineActivationStore.getSnapshot(),
          cachedTrainingPathsForPgn,
        );
        if (count <= 0) {
          void setFileEnabled(fileId, enabled);
          return;
        }
        confirmAction(
          t('openings.activateInReview'),
          t('openings.activateLinesConfirm', { count }),
          () => {
            void setFileEnabled(fileId, enabled);
          },
        );
      })();
    },
    onRenameFile: (file: StoredPgnFile) => {
      setRenameFile(file);
      setNameDraft(pgnFileDisplayName(file));
      setFormError(null);
    },
    onMoveFile: (file: StoredPgnFile) => {
      setMoveFolderTarget(null);
      setMoveFolderIds(null);
      setMoveFileIds(null);
      setMoveFile(file);
      setCreatePgn(false);
      setFolderPickOpen(true);
    },
    onDeleteFile: (file: StoredPgnFile) => {
      confirmAction(
        t('openings.deleteFileTitle'),
        t('openings.deleteFileBody', { name: pgnFileDisplayName(file) }),
        () => {
          void deletePgn(file.id);
        },
        { destructive: true, confirmLabel: t('openings.delete') },
      );
    },
  };

  if (access.ready && access.locked) {
    return (
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingTop: contentTop,
            paddingBottom: contentBottom,
          },
        ]}
      >
        <ScreenHeader
            title={t('openings.manageTitle')}
          titleNumberOfLines={2}
        />
        <GuestLibraryLock />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
    >
      <ScreenHeader
        title={t('openings.manageTitle')}
        titleNumberOfLines={2}
      />

      {statusMsg ? (
        <Text style={[styles.status, { color: colors.mutedForeground }]}>{statusMsg}</Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        onPress={() => setHealthOpen(true)}
        style={({ pressed }) => [
          styles.healthCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: pressed ? 0.9 : 1,
          },
        ]}
        testID="manage-repertoire-health"
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Inter_600SemiBold',
            }}
          >
            {t('openings.treeHealthTitle')}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {t('openings.manageHealthSubtitle')}
          </Text>
        </View>
        <Text style={{ color: colors.primary }}>›</Text>
      </Pressable>

      <View style={styles.pgnActionRow} testID="opening-pgn-actions">
        <Pressable
          testID="create-pgn-btn"
          accessibilityRole="button"
          accessibilityLabel={t('openings.createOpeningPgn')}
          onPress={openCreatePgn}
          style={({ pressed }) => [
            styles.compactAction,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="add" size={20} color={colors.primary} />
          <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
            {t('openings.create')}
          </Text>
        </Pressable>
        <Pressable
          testID="edit-pgn-root-btn"
          accessibilityRole="button"
          accessibilityLabel={t('openings.editOpeningPgn')}
          onPress={openEditPgn}
          style={({ pressed }) => [
            styles.compactAction,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="create-outline" size={20} color={colors.primary} />
          <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
            {t('openings.edit')}
          </Text>
        </Pressable>
        <Pressable
          testID="import-pgn-root-btn"
          accessibilityRole="button"
          accessibilityLabel={t('openings.importOpeningPgn')}
          onPress={openImport}
          style={({ pressed }) => [
            styles.compactAction,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <Ionicons name="arrow-up-outline" size={20} color={colors.primary} />
          <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
            {t('openings.import')}
          </Text>
        </Pressable>
      </View>

      {!ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : error ? (
        <View style={styles.centered}>
          <Text style={{ color: colors.destructive }}>{error}</Text>
        </View>
      ) : (
        <View style={styles.treePane}>
        <OpeningFilterBar
          filter={filter}
          onChange={setFilter}
          tags={enrichment.tags}
          onManageTags={() => {
            setTagsError(null);
            setTagsModal({ kind: 'catalog' });
          }}
        />
        <View style={styles.toolbarRow}>
          <OpeningSortMenu value={sortMode} onChange={(mode) => void setSortMode(mode)} />
        </View>
        <View style={styles.selectRow}>
          <Pressable
            testID="select-studies-btn"
            accessibilityRole="button"
            onPress={() => {
              if (selecting) clearSelection();
              else {
                setSelecting(true);
                setSelectedFileIds(new Set());
                setSelectedFolderIds(new Set());
              }
            }}
            style={({ pressed }) => [
              styles.selectBtn,
              { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
              {selecting ? t('openings.cancelSelection') : t('openings.selectStudies')}
            </Text>
          </Pressable>
          {selecting ? (
            <Pressable
              testID="select-all-btn"
              accessibilityRole="button"
              onPress={selectAllVisible}
              style={({ pressed }) => [
                styles.selectBtn,
                { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
                {t('openings.selectAll')}
              </Text>
            </Pressable>
          ) : null}
          {selecting && selectedCount > 0 ? (
            <Pressable
              testID="move-selection-btn"
              accessibilityRole="button"
              onPress={openBulkMove}
              style={({ pressed }) => [
                styles.selectBtnPrimary,
                { backgroundColor: colors.primary, borderColor: colors.primary, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={[styles.compactActionLabel, { color: colors.primaryForeground }]}>
                {t('openings.moveSelection', { count: selectedCount })}
              </Text>
            </Pressable>
          ) : null}
          {selecting && selectedFileIds.size > 0 ? (
            <Pressable
              testID="tag-selection-btn"
              accessibilityRole="button"
              accessibilityLabel={t('openings.tags')}
              onPress={() => {
                setTagsError(null);
                setTagsModal({ kind: 'bulk' });
              }}
              style={({ pressed }) => [
                styles.selectBtn,
                { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
                {t('openings.tags')}
              </Text>
            </Pressable>
          ) : null}
          {selecting && exportSelectionSources.length > 0 ? (
            <Pressable
              testID="export-selection-btn"
              accessibilityRole="button"
              accessibilityLabel={t('openings.exportPgn')}
              onPress={() => beginExport(exportSelectionSources)}
              style={({ pressed }) => [
                styles.selectBtn,
                { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
                {t('openings.exportPgn')}
              </Text>
            </Pressable>
          ) : null}
          {!selecting ? (
            <Pressable
              testID="export-repertoire-btn"
              accessibilityRole="button"
              accessibilityLabel={t('openings.exportRepertoire')}
              onPress={() =>
                beginExport(
                  resolveOpeningSideExport('all', folders, getAllFiles()),
                )
              }
              style={({ pressed }) => [
                styles.selectBtn,
                { borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
              ]}
            >
              <Text style={[styles.compactActionLabel, { color: colors.foreground }]}>
                {t('openings.exportRepertoire')}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {selecting && selectedCount > 0 ? (
          <Text style={[styles.hint, { color: colors.mutedForeground }]} testID="selection-count">
            {t('openings.selectedCount', { count: selectedCount })}
          </Text>
        ) : null}
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!dragging}
          onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
            scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
          }}
          scrollEventThrottle={16}
        >
          {filterActive && visibleFiles.length === 0 ? (
            <Text
              style={[styles.hint, { color: colors.mutedForeground }]}
              testID="opening-filter-empty"
            >
              {t('openings.filterEmpty')}
            </Text>
          ) : null}
          {whiteFolders.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>
                {t('openings.sectionWhite')}
              </Text>
              <ManageOpeningTree roots={whiteFolders} {...treeProps} />
            </View>
          )}
          {blackFolders.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>
                {t('openings.sectionBlack')}
              </Text>
              <ManageOpeningTree roots={blackFolders} {...treeProps} />
            </View>
          )}
          {unfiledFolder ? (
            <View style={styles.section} testID="openings-unfiled-section">
              <ManageOpeningTree roots={[unfiledFolder]} {...treeProps} />
            </View>
          ) : null}
          {unassignedFolders.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.mutedForeground }]}>
                {t('openings.sectionUnassigned')}
              </Text>
              <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                {t('openings.sectionUnassignedHint')}
              </Text>
              <ManageOpeningTree roots={unassignedFolders} {...treeProps} />
            </View>
          )}
        </ScrollView>
        </View>
      )}

      <LibraryFolderFab
        label={t('openings.createFolderFab')}
        accessibilityLabel={t('openings.createFolderA11y')}
        onPress={() => openCreate(null)}
        testID="create-folder-btn"
      />

      <NameModal
        visible={createOpen}
        title={createParent ? t('openings.createSubfolder') : t('openings.newRepertoire')}
        placeholder={t('openings.namePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => {
          setCreateOpen(false);
          if (pendingImport || createPgn) setFolderPickOpen(true);
        }}
        onSubmit={() => {
          void submitCreate();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('openings.create')}
      >
        {createParent && hasAssignedRepertoireSide(createParent.side) ? null : (
          <View style={{ gap: 8, marginBottom: 8 }}>
            <Text style={{ color: colors.foreground, fontSize: 13, fontFamily: 'Inter_500Medium' }}>
              {t('openings.setSide')}
            </Text>
            <RepertoireSidePicker value={createSide} onChange={setCreateSide} />
          </View>
        )}
      </NameModal>

      <NameModal
        visible={renameTarget != null}
        title={t('openings.renameRepertoire')}
        placeholder={t('openings.renamePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => setRenameTarget(null)}
        onSubmit={() => {
          void submitRenameFolder();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('common.save')}
      />
      <NameModal
        visible={createPgnNameOpen}
        title={t('openings.newPgnName')}
        placeholder={t('openings.newPgnNamePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => {
          setCreatePgnNameOpen(false);
          setCreatePgnFolderId(null);
        }}
        onSubmit={() => {
          if (!createPgnFolderId) return;
          const title = nameDraft.trim() || t('openings.newStudyDefault');
          const folderId = createPgnFolderId;
          setCreatePgnNameOpen(false);
          setCreatePgnFolderId(null);
          router.push(
            `/openings/annotate?folderId=${encodeURIComponent(folderId)}&name=${encodeURIComponent(title)}` as Href,
          );
        }}
        busy={busy}
        error={formError}
        submitLabel={t('openings.annotatePgn')}
      />
      <NameModal
        visible={renameFile != null}
        title={t('openings.renameDisplayName')}
        placeholder={t('openings.renameDisplayPlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => setRenameFile(null)}
        onSubmit={() => {
          void submitRenameFile();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('common.save')}
      />

      <NameModal
        visible={duplicateTarget != null}
        title={t('openings.duplicateNameTitle')}
        placeholder={t('openings.newPgnNamePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => setDuplicateTarget(null)}
        onSubmit={() => {
          void submitDuplicate();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('openings.duplicateLine')}
      />

      <Modal
        visible={healthOpen}
        animationType="slide"
        onRequestClose={() => setHealthOpen(false)}
      >
        <View
          style={[
            styles.root,
            {
              backgroundColor: colors.background,
              paddingTop: contentTop,
              paddingBottom: contentBottom,
              paddingHorizontal: EclipseFocusTokens.spacing.screenX,
            },
          ]}
          testID="manage-health-modal"
        >
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Inter_600SemiBold',
              fontSize: 18,
              marginBottom: 8,
            }}
          >
            {t('openings.treeHealthTitle')}
          </Text>
          <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 32 }}>
            <RepertoireDuplicateGroups
              files={allFiles}
              folders={folders}
              onOpen={() => setHealthOpen(false)}
              onRename={renamePgnDisplayName}
              onDelete={deletePgn}
            />
            {(healthReport?.issues ?? []).length === 0 ? (
              <Text style={{ color: colors.mutedForeground }}>
                {t('openings.treeHealthOk')}
              </Text>
            ) : (
              (healthReport?.issues ?? [])
                .filter((issue) => issue.code !== 'exact-duplicate')
                .map((issue) => (
                  <Pressable
                    key={issue.id}
                    onPress={() => {
                      if (!issue.fileId) return;
                      const file = allFiles.find((f) => f.id === issue.fileId);
                      if (!file) return;
                      setHealthOpen(false);
                      router.push(
                        `/openings/annotate?folderId=${encodeURIComponent(file.folderId)}&fileId=${encodeURIComponent(file.id)}` as Href,
                      );
                    }}
                    style={{
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: colors.border,
                      backgroundColor: colors.card,
                      borderRadius: 12,
                      padding: 12,
                      gap: 4,
                    }}
                    testID={`manage-health-issue-${issue.code}`}
                  >
                    <Text style={{ color: colors.foreground }}>
                      {t(issue.messageKey as never)}
                    </Text>
                    {issue.fileId ? (
                      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                        {allFiles.find((f) => f.id === issue.fileId)?.displayName ??
                          allFiles.find((f) => f.id === issue.fileId)?.filename}
                      </Text>
                    ) : null}
                    {issue.detail ? (
                      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                        {issue.detail}
                      </Text>
                    ) : null}
                  </Pressable>
                ))
            )}
          </ScrollView>
          <Pressable
            onPress={() => setHealthOpen(false)}
            style={[
              styles.selectBtn,
              { borderColor: colors.border, marginBottom: 8 },
            ]}
            testID="manage-health-close"
          >
            <Text style={{ color: colors.foreground }}>{t('common.close')}</Text>
          </Pressable>
        </View>
      </Modal>

      <OpeningExportModal
        visible={exportOpen}
        lineCount={exportSources.length}
        busy={exportBusy}
        format={exportFormat}
        onFormatChange={setExportFormat}
        onCancel={() => {
          setExportOpen(false);
          setExportSources([]);
        }}
        onConfirm={() => {
          void runExportSelection();
        }}
      />

      <OpeningTagsModal
        visible={tagsModal != null}
        tags={enrichment.tags}
        initialSelectedIds={
          tagsModal?.kind === 'file' ? enrichment.tagIdsForFile(tagsModal.file.id) : undefined
        }
        bulkCount={tagsModal?.kind === 'bulk' ? selectedFileIds.size : undefined}
        busy={busy}
        error={tagsError}
        onClose={closeTagsModal}
        onSave={
          tagsModal?.kind === 'file'
            ? (tagIds) => {
                const fileId = tagsModal.file.id;
                void runTagsAction(() => enrichment.setFileTags(fileId, tagIds), true);
              }
            : undefined
        }
        onBulkAdd={(tagIds) =>
          void runTagsAction(
            () => enrichment.addTagsToFiles([...selectedFileIds], tagIds),
            true,
          )
        }
        onBulkRemove={(tagIds) =>
          void runTagsAction(
            () => enrichment.removeTagsFromFiles([...selectedFileIds], tagIds),
            true,
          )
        }
        onCreateTag={(name) => enrichment.createTag(name)}
        onRenameTag={(tagId, name) => enrichment.renameTag(tagId, name)}
        onDeleteTag={removeDeletedTagFromFilter}
      />

      <PgnGameSelectModal
        visible={gameSelectOpen}
        candidates={gameCandidates}
        selected={gameSelected}
        onChangeSelected={(next) => setGameSelected(next)}
        onCancel={clearImportFlow}
        onConfirm={confirmGameSelect}
        maxSelection={pgnPickMode === 'edit' ? 1 : MAX_OPENINGS_PGN_IMPORT_BATCH}
        confirmLabel={pgnPickMode === 'edit' ? t('openings.editOpeningPgn') : t('openings.import')}
      />

      <FolderPickModal
        visible={folderPickOpen}
        folders={folders}
        busy={busy}
        title={
          moveFolderTarget || moveFolderIds || moveFile || moveFileIds
            ? t('openings.moveToTitle')
            : undefined
        }
        excludeFolderId={moveFileIds || moveFolderIds ? null : moveFile?.folderId}
        movingFolderId={moveFolderTarget?.id ?? null}
        movingFolderIds={
          moveFolderIds ?? (moveFolderTarget ? [moveFolderTarget.id] : null)
        }
        showRootTargets={moveFolderTarget != null || (moveFolderIds?.length ?? 0) > 0}
        onSelectRoot={(side) => {
          if (!moveFolderTarget && !(moveFolderIds?.length)) return;
          const sample =
            moveFolderTarget ??
            folders.find((folder) => folder.id === moveFolderIds?.[0]) ??
            null;
          if (!sample) return;
          const synthetic = { ...sample, side };
          confirmSideChange(sample, synthetic, () => {
            void applyFolderMove(null, side);
          });
        }}
        onSelect={(folderId) => {
          if (moveFolderTarget || (moveFolderIds?.length ?? 0) > 0) {
            const target = folders.find((folder) => folder.id === folderId) ?? null;
            const sample =
              moveFolderTarget ??
              folders.find((folder) => folder.id === moveFolderIds?.[0]) ??
              null;
            confirmSideChange(sample, target, () => {
              void applyFolderMove(folderId);
            });
            return;
          }
          if (moveFile || moveFileIds) onPickMoveFolder(folderId);
          else if (createPgn) {
            setCreatePgnFolderId(folderId);
            setCreatePgn(false);
            setFolderPickOpen(false);
            setNameDraft(t('openings.newStudyDefault'));
            setCreatePgnNameOpen(true);
          } else void importIntoFolder(folderId);
        }}
        onCreateFolder={() => {
          setFolderPickOpen(false);
          openCreate(null);
        }}
        onCancel={() => {
          if (moveFile || moveFileIds || moveFolderTarget || moveFolderIds) {
            setMoveFile(null);
            setMoveFileIds(null);
            setMoveFolderTarget(null);
            setMoveFolderIds(null);
            setFolderPickOpen(false);
            return;
          }
          if (createPgn) {
            setCreatePgn(false);
            setFolderPickOpen(false);
            return;
          }
          clearImportFlow();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.screenX,
    gap: EclipseFocusTokens.spacing.md,
  },
  healthCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: EclipseFocusTokens.minTouchTarget,
  },
  pgnActionRow: { flexDirection: 'row', gap: EclipseFocusTokens.spacing.sm },
  compactAction: {
    flex: 1,
    minHeight: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.card,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  compactActionLabel: {
    fontSize: 14,
    lineHeight: 18,
    textAlign: 'center',
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  pgnActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.card,
    paddingHorizontal: 14,
    paddingVertical: 14,
    minHeight: EclipseFocusTokens.minTouchTarget,
  },
  pgnActionIcon: {
    width: 36,
    height: 36,
    borderRadius: EclipseFocusTokens.radius.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pgnActionLabel: {
    flex: 1,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  treePane: { flex: 1, gap: EclipseFocusTokens.spacing.sm },
  toolbarRow: { flexDirection: 'row', alignItems: 'center' },
  list: { gap: EclipseFocusTokens.spacing.lg, paddingBottom: 140 },
  section: { gap: 10 },
  sectionTitle: {
    fontSize: 11,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    letterSpacing: 0.8,
  },
  folderCard: {
    borderRadius: EclipseFocusTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  folderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: EclipseFocusTokens.minTouchTarget,
  },
  compactFolderHeader: { minHeight: EclipseFocusTokens.minTouchTarget },
  compactFolderName: { flex: 1, flexShrink: 1 },
  folderIcon: {
    width: 40,
    height: 40,
    borderRadius: EclipseFocusTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderBody: { flex: 1, gap: 2 },
  folderName: {
    fontSize: 15,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  meta: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  hint: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    lineHeight: 17,
  },
  folderTools: { gap: 8 },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pgnList: { gap: 8 },
  pgnRow: {
    borderRadius: EclipseFocusTokens.radius.button,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  pgnTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pgnMain: { flex: 1, gap: 2 },
  pgnName: {
    fontSize: 14,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  pgnActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  selectRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: EclipseFocusTokens.spacing.sm,
    alignItems: 'stretch',
  },
  selectBtn: {
    minWidth: '47%',
    flexGrow: 1,
    minHeight: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.button,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  selectBtnPrimary: {
    minWidth: '100%',
    flexGrow: 1,
    minHeight: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.button,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  status: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  folderFab: {
    position: 'absolute',
    right: EclipseFocusTokens.spacing.md,
    minHeight: EclipseFocusTokens.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: EclipseFocusTokens.radius.button,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    zIndex: 20,
  },
  folderFabLabel: {
    fontSize: 14,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
});
