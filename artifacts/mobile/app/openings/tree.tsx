/**
 * Openings interactive tree (PR08) — graphic + list views with shared active path.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OpeningTreeVertical } from '@/components/openings/tree/OpeningTreeVertical';
import { OpeningTreeGraphic } from '@/components/openings/tree/OpeningTreeGraphic';
import { OpeningTreeNodeSheet } from '@/components/openings/tree/OpeningTreeNodeSheet';
import { OpeningTreeScopePanel } from '@/components/openings/tree/OpeningTreeScopePanel';
import {
  OpeningTreeLinePicker,
  type TreeLinePickerMode,
} from '@/components/openings/tree/OpeningTreeLinePicker';
import { NameModal } from '@/components/openings/NameModal';
import { DesignTokens } from '@/constants/designTokens';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import {
  sideToPlayerColor,
  applyReviewPick,
  buildRepertoire,
  repertoireService,
} from '@/lib/repertoire';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  buildOpeningTreeModel,
  computeExpandedForActivePath,
  linesForNode,
  loadOpeningTreeUiPrefs,
  openingTreePathToRoot,
  openingTreeSansToNode,
  pickTrainingLineFromNode,
  saveOpeningTreeUiPrefs,
  type OpeningTreeLineRef,
  type OpeningTreeModel,
  type OpeningTreeNodeId,
  type OpeningTreeViewMode,
} from '@/lib/openingTree';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { openingStatsLineKey } from '@/lib/openingStats/identity';
import type { OpeningStatsScopeFilter } from '@/lib/openingStatsDashboard';
import type { OpeningTrainingSide } from '@/lib/openingStats/types';
import { planOpeningRevisionSession } from '@/lib/openingRevision';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';

function resolvePath(filePgn: string, pathId: string) {
  try {
    return buildRepertoire(filePgn).trainingPaths?.find((p) => p.id === pathId) ?? null;
  } catch {
    return null;
  }
}

type PendingTrain = {
  kind: 'play' | 'recite' | 'review' | 'study';
  strategy: 'manual' | 'random' | 'intelligent' | 'weak';
};

export default function OpeningsTreeScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { ready, folders, getAllFiles, refresh } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);

  const [side, setSide] = useState<OpeningTrainingSide>('white');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [scope, setScope] = useState<OpeningStatsScopeFilter>({ kind: 'all' });
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [tagNames, setTagNames] = useState<{ id: string; name: string }[]>([]);
  const [mode, setMode] = useState<OpeningExerciseModeId>('recite-line');
  const [view, setView] = useState<OpeningTreeViewMode>('graphic');
  const [showMastery, setShowMastery] = useState(false);
  const [repertoireOpen, setRepertoireOpen] = useState(true);
  const [masteryOpen, setMasteryOpen] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);

  const [model, setModel] = useState<OpeningTreeModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<OpeningTreeNodeId | null>(null);

  const [strategyOpen, setStrategyOpen] = useState(false);
  const [pendingTrain, setPendingTrain] = useState<PendingTrain | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<TreeLinePickerMode>('train');
  const [pickerLines, setPickerLines] = useState<OpeningTreeLineRef[]>([]);
  const [variantNameOpen, setVariantNameOpen] = useState(false);
  const [variantName, setVariantName] = useState('');
  const [variantSource, setVariantSource] = useState<OpeningTreeLineRef | null>(null);
  const [variantFolderId, setVariantFolderId] = useState<string | null>(null);
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const prefs = await loadOpeningTreeUiPrefs();
      if (cancelled) return;
      setSide(prefs.side);
      setView(prefs.view);
      setPrefsReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSide = useCallback((next: OpeningTrainingSide) => {
    setSide(next);
    void saveOpeningTreeUiPrefs({ side: next });
  }, []);

  const persistView = useCallback((next: OpeningTreeViewMode) => {
    setView(next);
    void saveOpeningTreeUiPrefs({ view: next });
  }, []);

  /** Rebuild forest only when repertoire filters / mastery mode change — never on navigation. */
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
      setTagNames(
        openingEnrichmentStore.getTags().map((tag) => ({ id: tag.id, name: tag.name })),
      );
      const next = await buildOpeningTreeModel({
        folders,
        files,
        scope,
        side,
        favoritesOnly,
        tagIds,
        mode,
      });
      setModel(next);
      setSelectedId((prev) => {
        if (prev && next.forest.nodes.has(prev)) return prev;
        return next.forest.roots[0] ?? null;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [favoritesOnly, files, folders, mode, scope, side, tagIds]);

  useEffect(() => {
    if (!ready || access.locked || !prefsReady) return;
    void reload();
  }, [access.locked, favoritesOnly, files, folders, mode, prefsReady, ready, reload, scope, side, tagIds]);

  const selectedNode =
    model && selectedId ? model.forest.nodes.get(selectedId) ?? null : null;

  const expanded = useMemo(() => {
    if (!model) return new Set<OpeningTreeNodeId>();
    return computeExpandedForActivePath(model.forest, selectedId);
  }, [model, selectedId]);

  const highlightPath = useMemo(() => {
    if (!model || !selectedId) return [] as OpeningTreeNodeId[];
    return openingTreePathToRoot(model.forest, selectedId).map((n) => n.id);
  }, [model, selectedId]);

  const selectNode = useCallback((id: OpeningTreeNodeId) => {
    setSelectedId(id);
  }, []);

  const gotoRoot = useCallback(() => {
    if (!model?.forest.roots[0]) return;
    setSelectedId(model.forest.roots[0]);
  }, [model]);

  const nodeLines = useMemo(() => {
    if (!model || !selectedNode) return [] as OpeningTreeLineRef[];
    return linesForNode(model.forest, selectedNode);
  }, [model, selectedNode]);

  const launchResolvedLines = async (
    kind: PendingTrain['kind'],
    picks: OpeningTreeLineRef[],
  ) => {
    if (picks.length === 0) return;

    if (kind === 'study') {
      const pick = picks[0]!;
      router.push(
        `/openings/study?folderId=${encodeURIComponent(pick.folderId)}&fileId=${encodeURIComponent(pick.fileId)}` as Href,
      );
      return;
    }

    if (kind === 'review' && picks.length > 1) {
      await planOpeningRevisionSession({
        folders,
        files,
        strategy: 'manual',
        exerciseMode: mode,
        count: picks.length,
        manualKeys: picks.map((p) => openingStatsLineKey(p.fileId, p.pathId)),
      });
      const first = picks[0]!;
      const file = files.find((f) => f.id === first.fileId);
      const folder = folders.find((f) => f.id === first.folderId);
      if (!file || !folder || !first.side) return;
      const path = resolvePath(file.pgnText, first.pathId);
      if (!path) return;
      applyReviewPick({ file, folder, side: first.side, path }, 'review');
      router.push(
        `/openings/continue?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&from=review` as Href,
      );
      return;
    }

    const pick = picks[0]!;
    const file = files.find((f) => f.id === pick.fileId);
    const folder = folders.find((f) => f.id === pick.folderId);
    if (!file || !folder) return;
    if (!pick.side) {
      router.push(
        `/openings/study?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}` as Href,
      );
      return;
    }
    const path = resolvePath(file.pgnText, pick.pathId);
    if (!path) {
      router.push(
        `/openings/study?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}` as Href,
      );
      return;
    }
    applyReviewPick(
      { file, folder, side: pick.side, path },
      kind === 'review' ? 'review' : 'study',
    );
    if (kind === 'play') {
      const color = sideToPlayerColor(pick.side);
      const band = getStrengthBand(preferencesStore.getPreferences().stockfishStrengthBandId || '').id;
      router.push(
        `/openings/play?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&color=${color}&band=${encodeURIComponent(band)}&from=study` as Href,
      );
      return;
    }
    router.push(
      `/openings/continue?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&from=${kind === 'review' ? 'review' : 'study'}` as Href,
    );
  };

  const beginTrain = (kind: PendingTrain['kind']) => {
    if (!model || !selectedNode) return;
    if (nodeLines.length === 0) return;
    if (nodeLines.length === 1 && kind === 'study') {
      void launchResolvedLines(kind, nodeLines);
      return;
    }
    setPendingTrain({ kind, strategy: 'manual' });
    setStrategyOpen(true);
  };

  const applyStrategy = (strategy: PendingTrain['strategy']) => {
    if (!pendingTrain || !model || !selectedNode) return;
    setStrategyOpen(false);
    if (strategy === 'manual') {
      setPickerMode('train');
      setPickerLines(nodeLines);
      setPickerOpen(true);
      setPendingTrain({ ...pendingTrain, strategy });
      return;
    }
    const pick = pickTrainingLineFromNode({
      forest: model.forest,
      node: selectedNode,
      strategy,
      masteryStates: model.masteryStates,
      mode,
    });
    if (!pick) return;
    void launchResolvedLines(pendingTrain.kind, [pick]);
    setPendingTrain(null);
  };

  const beginEditOrVariant = (kind: 'edit' | 'variant') => {
    if (!selectedNode || nodeLines.length === 0) return;
    if (nodeLines.length === 1) {
      if (kind === 'edit') {
        const line = nodeLines[0]!;
        router.push(
          `/openings/annotate?folderId=${encodeURIComponent(line.folderId)}&fileId=${encodeURIComponent(line.fileId)}` as Href,
        );
        return;
      }
      setVariantSource(nodeLines[0]!);
      setVariantFolderId(nodeLines[0]!.folderId);
      setVariantName(t('openings.createVariantNameDefault', { name: nodeLines[0]!.displayName }));
      setVariantNameOpen(true);
      return;
    }
    setPickerMode(kind === 'edit' ? 'edit' : 'variant');
    setPickerLines(nodeLines);
    setPickerOpen(true);
  };

  const submitVariant = async () => {
    if (!variantSource || !selectedNode) return;
    setVariantBusy(true);
    setVariantError(null);
    try {
      const prefix = openingTreeSansToNode(model!.forest, selectedNode.id);
      const created = await repertoireService.createVariantFromPathSans(
        variantSource.fileId,
        prefix.length ? prefix : variantSource.pathSans.slice(0, selectedNode.plyIndex),
        {
          displayName: variantName.trim() || undefined,
          folderId: variantFolderId ?? variantSource.folderId,
          plyCount: selectedNode.plyIndex,
        },
      );
      setVariantNameOpen(false);
      setVariantSource(null);
      await refresh?.();
      await reload();
      router.push(
        `/openings/annotate?fileId=${encodeURIComponent(created.id)}&intentionalDuplicate=1` as Href,
      );
    } catch (e) {
      setVariantError(e instanceof Error ? e.message : String(e));
    } finally {
      setVariantBusy(false);
    }
  };

  const rootFolders = useMemo(
    () => folders.filter((f) => f.parentId == null || f.parentId === undefined),
    [folders],
  );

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
        title={t('openings.treeTitle')}
        subtitle={t('openings.treeSubtitle')}
        onBack={() => router.replace('/openings' as Href)}
        backTestID="openings-tree-back"
      />

      {!access.ready || !ready || !prefsReady ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <>
          <OpeningTreeScopePanel
            view={view}
            onViewChange={persistView}
            side={side}
            onSideChange={persistSide}
            scope={scope}
            onScopeChange={setScope}
            favoritesOnly={favoritesOnly}
            onFavoritesOnlyChange={setFavoritesOnly}
            tagIds={tagIds}
            tagNames={tagNames}
            onTagIdsChange={setTagIds}
            folders={folders}
            mode={mode}
            onModeChange={setMode}
            showMastery={showMastery}
            onShowMasteryChange={setShowMastery}
            repertoireOpen={repertoireOpen}
            onRepertoireOpenChange={setRepertoireOpen}
            masteryOpen={masteryOpen}
            onMasteryOpenChange={setMasteryOpen}
            labels={{
              displayType: t('openings.treeDisplayType'),
              graphic: t('openings.treeViewGraphic'),
              list: t('openings.treeViewVertical'),
              repertoire: t('openings.treeRepertoireSection'),
              mastery: t('openings.treeMasterySection'),
              white: t('openings.statsSide.white'),
              black: t('openings.statsSide.black'),
              allFolders: t('openings.treeAllFoldersSide'),
              favorites: t('openings.statsScopeFavorites'),
              tags: t('openings.treeTags'),
              tagSearch: t('openings.treeTagSearch'),
              showMastery: t('openings.treeShowMastery'),
              hideMastery: t('openings.treeHideMastery'),
              play: t('openings.statsMode.play'),
              recite: t('openings.statsMode.recite-line'),
              review: t('openings.statsMode.review'),
            }}
          />

          {loading && !model ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : error ? (
            <Text style={{ color: colors.destructive, padding: 16 }}>{error}</Text>
          ) : !model || model.forest.nodeCount === 0 ? (
            <View style={styles.centered}>
              <Text style={[styles.empty, { color: colors.foreground }]}>
                {t('openings.treeEmpty')}
              </Text>
            </View>
          ) : (
            <View style={styles.body}>
              {model.forest.skippedLines.length > 0 ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.treeSkipped', { count: model.forest.skippedLines.length })}
                </Text>
              ) : null}
              <View style={styles.treePane}>
                {view === 'vertical' ? (
                  <OpeningTreeVertical
                    forest={model.forest}
                    expanded={expanded}
                    masteryStates={model.masteryStates}
                    mode={mode}
                    selectedId={selectedId}
                    onSelect={selectNode}
                    showStats={showMastery}
                    labels={{
                      root: t('openings.treeRoot'),
                      lines: t('openings.treeLines'),
                      continuations: t('openings.treeContinuations'),
                      ending: t('openings.treeEnding'),
                      transposition: t('openings.treeTransposition'),
                      unevaluated: t('openings.treeUnevaluated'),
                    }}
                  />
                ) : (
                  <OpeningTreeGraphic
                    forest={model.forest}
                    expanded={expanded}
                    selectedId={selectedId}
                    onSelect={selectNode}
                    labels={{
                      fit: t('openings.treeFit'),
                      recenter: t('openings.treeRecenter'),
                      fullscreen: t('openings.treeFullscreen'),
                      exitFullscreen: t('openings.treeExitFullscreen'),
                      zoomIn: t('openings.treeZoomIn'),
                      zoomOut: t('openings.treeZoomOut'),
                    }}
                  />
                )}
              </View>
              {/* Keep highlightPath referenced for sync assertions / future overlays */}
              {highlightPath.length >= 0 && selectedNode ? (
                <OpeningTreeNodeSheet
                  forest={model.forest}
                  node={selectedNode}
                  masteryStates={model.masteryStates}
                  events={model.events}
                  mode={mode}
                  showStats={showMastery}
                  boardFlipped={
                    side === 'black' ||
                    model.forest.lines.find((l) =>
                      selectedNode.lineKeysThrough.includes(
                        openingStatsLineKey(l.fileId, l.pathId),
                      ),
                    )?.side === 'black'
                  }
                  labels={{
                    sequence: t('openings.treeSequence'),
                    lines: t('openings.treeLines'),
                    stats: t('openings.treeStats'),
                    continuations: t('openings.treeContinuations'),
                    transpositions: t('openings.treeTranspositions'),
                    weak: t('openings.treeWeakPlies'),
                    study: t('openings.statsShortcutStudy'),
                    play: t('openings.statsShortcutPlay'),
                    recite: t('openings.statsShortcutRecite'),
                    review: t('openings.review'),
                    variant: t('openings.treeCreateVariant'),
                    edit: t('openings.treeEditLine'),
                    unevaluated: t('openings.treeUnevaluated'),
                    gotoPath: t('openings.treeGotoPath'),
                    prev: t('openings.treePrevNode'),
                    goRoot: t('openings.treeGoRoot'),
                    position: t('openings.treePosition'),
                    currentMove: t('openings.treeCurrentMove'),
                    pickContinuation: t('openings.treePickContinuation'),
                  }}
                  onTrain={(k) => beginTrain(k)}
                  onStudy={() => beginTrain('study')}
                  onCreateVariant={() => beginEditOrVariant('variant')}
                  onEdit={() => beginEditOrVariant('edit')}
                  onGotoNode={selectNode}
                  onGotoRoot={gotoRoot}
                />
              ) : null}
            </View>
          )}
        </>
      )}

      <OpeningChoiceModal
        visible={strategyOpen}
        title={t('openings.treeStrategyTitle')}
        body={t('openings.treeStrategyBody', { count: nodeLines.length })}
        testID="tree-strategy-modal"
        actions={[
          {
            label: t('openings.treeStrategyManual'),
            onPress: () => applyStrategy('manual'),
            testID: 'tree-strategy-manual',
            primary: true,
          },
          {
            label: t('openings.treeStrategyRandom'),
            onPress: () => applyStrategy('random'),
            testID: 'tree-strategy-random',
          },
          {
            label: t('openings.treeStrategyIntelligent'),
            onPress: () => applyStrategy('intelligent'),
            testID: 'tree-strategy-intelligent',
          },
          {
            label: t('openings.treeStrategyWeak'),
            onPress: () => applyStrategy('weak'),
            testID: 'tree-strategy-weak',
          },
          {
            label: t('common.cancel'),
            onPress: () => {
              setStrategyOpen(false);
              setPendingTrain(null);
            },
            testID: 'tree-strategy-cancel',
          },
        ]}
      />

      <OpeningTreeLinePicker
        visible={pickerOpen}
        lines={pickerLines}
        masteryStates={model?.masteryStates ?? new Map()}
        mode={mode}
        pickerMode={pickerMode}
        labels={{
          title: t('openings.treePickLineTitle'),
          search: t('openings.treeLineSearch'),
          confirm: t('common.confirm'),
          cancel: t('common.cancel'),
          white: t('openings.statsSide.white'),
          black: t('openings.statsSide.black'),
          unevaluated: t('openings.treeUnevaluated'),
          folder: t('openings.treeFolder'),
        }}
        onCancel={() => {
          setPickerOpen(false);
          setPendingTrain(null);
        }}
        onConfirm={(picked) => {
          setPickerOpen(false);
          if (pickerMode === 'train' && pendingTrain) {
            void launchResolvedLines(pendingTrain.kind, picked);
            setPendingTrain(null);
            return;
          }
          if (pickerMode === 'edit') {
            const line = picked[0];
            if (!line) return;
            router.push(
              `/openings/annotate?folderId=${encodeURIComponent(line.folderId)}&fileId=${encodeURIComponent(line.fileId)}` as Href,
            );
            return;
          }
          if (pickerMode === 'variant') {
            const line = picked[0];
            if (!line) return;
            setVariantSource(line);
            setVariantFolderId(line.folderId);
            setVariantName(t('openings.createVariantNameDefault', { name: line.displayName }));
            setVariantNameOpen(true);
          }
        }}
      />

      <NameModal
        visible={variantNameOpen}
        title={t('openings.createVariantTitle')}
        placeholder={t('openings.newPgnNamePlaceholder')}
        value={variantName}
        onChangeText={setVariantName}
        onCancel={() => {
          setVariantNameOpen(false);
          setVariantSource(null);
        }}
        onSubmit={() => void submitVariant()}
        busy={variantBusy}
        error={variantError}
        submitLabel={t('openings.createVariant')}
      />

      {variantNameOpen ? (
        <View style={styles.folderPick}>
          {rootFolders.map((folder) => (
            <Pressable
              key={folder.id}
              onPress={() => setVariantFolderId(folder.id)}
              style={[
                styles.folderChip,
                {
                  borderColor:
                    variantFolderId === folder.id ? colors.primary : colors.border,
                  backgroundColor: colors.card,
                },
              ]}
            >
              <Text style={{ color: colors.foreground, fontSize: 12 }}>{folder.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  body: { flex: 1, gap: 8 },
  treePane: { flex: 1, minHeight: 220 },
  empty: { fontSize: 16, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  folderPick: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  folderChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
