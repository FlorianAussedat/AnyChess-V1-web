import { subscribeKeyValueWrites } from '@/lib/storage/AsyncKeyValueStorage';
/**
 * Openings interactive tree — graphic (default) + discrete list, branch/global exploration.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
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
import {
  OpeningTreeBoard,
  OpeningTreeNodeSheet,
} from '@/components/openings/tree/OpeningTreeNodeSheet';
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
  cachedTrainingPathsForPgn,
  repertoireService,
} from '@/lib/repertoire';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { openingReviewLineActivationStore } from '@/lib/repertoire/OpeningReviewLineActivationStore';
import {
  buildForestMovePerformance,
  buildOpeningTreeModel,
  buildTargetedTrainingScope,
  buildTreeCommentIndex,
  commentsForNode,
  computeExpandedForActivePath,
  countAcquiredInLines,
  countTargetedEligibles,
  difficultyVisualFromPerformance,
  filterForestByPedagogicalPerimeter,
  firstTryErrorRate,
  expandAllNodeIds,
  frequentErrorLineKeysFromForestPerf,
  knowledgeVisualForNode,
  linesForNode,
  loadOpeningTreeUiPrefs,
  openingTreePathToRoot,
  openingTreeSansToNode,
  pickTrainingLineFromNode,
  saveOpeningTreeUiPrefs,
  searchOpeningTreeDetailed,
  treeSearchHitKindMessageKey,
  type OpeningTreeExplorationMode,
  type OpeningTreePedagogicalPerimeterId,
  type OpeningTreeLineRef,
  type OpeningTreeModel,
  type OpeningTreeNodeId,
  type OpeningTreeReadingMode,
  type OpeningTreeViewMode,
  type TargetedTrainingMode,
  type TargetedTrainingSelection,
  type TreeKnowledgeVisual,
  type TreeNodeComment,
} from '@/lib/openingTree';
import { openingTreeRequestGate } from '@/lib/openingTree/modelRequest';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { openingStatsLineKey } from '@/lib/openingStats/identity';
import type { OpeningStatsScopeFilter } from '@/lib/openingStatsDashboard';
import type { OpeningTrainingSide } from '@/lib/openingStats/types';
import {
  planOpeningRevisionSession,
  setOpeningSessionScope,
} from '@/lib/openingRevision';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';
import {
  takeParkedTreeFocus,
  type ParkedTreeFocus,
} from '@/lib/gameRepertoireAnalysis';
import { chessPositionKey } from '@/lib/openingTree/positionIdentity';

function resolvePath(filePgn: string, pathId: string) {
  try {
    return cachedTrainingPathsForPgn(filePgn).find((p) => p.id === pathId) ?? null;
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
  const files = useMemo(() => getAllFiles(), [folders, getAllFiles, ready]);

  const [side, setSide] = useState<OpeningTrainingSide>('white');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [scope, setScope] = useState<OpeningStatsScopeFilter>({ kind: 'all' });
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [tagNames, setTagNames] = useState<{ id: string; name: string }[]>([]);
  /** Fixed projection mode for always-on node mastery (no UI toggle). */
  const mode: OpeningExerciseModeId = 'review';
  const [view, setView] = useState<OpeningTreeViewMode>('graphic');
  const [exploration, setExploration] =
    useState<OpeningTreeExplorationMode>('branch');
  /** Lot 07 — independent of Liste/Graphique. */
  const [readingMode, setReadingMode] =
    useState<OpeningTreeReadingMode>('standard');
  const [pedagogicalPerimeter, setPedagogicalPerimeter] =
    useState<OpeningTreePedagogicalPerimeterId>('all');
  const [activationTick, setActivationTick] = useState(0);
  const [prefsReady, setPrefsReady] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [targetKindOpen, setTargetKindOpen] = useState(false);
  const [targetSelection, setTargetSelection] =
    useState<TargetedTrainingSelection>('all-branch');
  const [targetMode, setTargetMode] = useState<TargetedTrainingMode>('recite');

  const request = useMemo(
    () => ({ folders, files, scope, side, favoritesOnly, tagIds }),
    [folders, files, scope, side, favoritesOnly, tagIds],
  );
  const [requests] = useState(openingTreeRequestGate);
  const [ledgerTick, setLedgerTick] = useState(0);
  const latestForest = React.useRef<{ request: typeof request; forest: OpeningTreeModel['forest'] } | null>(null);
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeKeyValueWrites((key) => {
      if (!key.startsWith('anychess.openingStats.')) return;
      clearTimeout(timeout);
      timeout = setTimeout(() => setLedgerTick((value) => value + 1), 200);
    });
    return () => { unsubscribe(); clearTimeout(timeout); };
  }, []);
  const [result, setResult] = useState<{
    request: typeof request;
    model?: OpeningTreeModel;
    error?: string;
  }>();
  const model = result?.request === request ? result.model : undefined;
  const [selectedId, setSelectedId] = useState<OpeningTreeNodeId | null>(null);

  const [strategyOpen, setStrategyOpen] = useState(false);
  const [pendingTrain, setPendingTrain] = useState<PendingTrain | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<TreeLinePickerMode>('train');
  const [pickerLines, setPickerLines] = useState<OpeningTreeLineRef[]>([]);
  const [variantNameOpen, setVariantNameOpen] = useState(false);
  const [variantName, setVariantName] = useState('');
  const [variantSource, setVariantSource] = useState<OpeningTreeLineRef | null>(
    null,
  );
  const [variantFolderId, setVariantFolderId] = useState<string | null>(null);
  const [variantBusy, setVariantBusy] = useState(false);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<ParkedTreeFocus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const prefs = await loadOpeningTreeUiPrefs();
      if (cancelled) return;
      const focus = takeParkedTreeFocus();
      if (focus) {
        setPendingFocus(focus);
        setSide(focus.side);
        if (focus.folderId) {
          setScope({ kind: 'folder', folderId: focus.folderId });
        }
        void saveOpeningTreeUiPrefs({ side: focus.side }).catch(() => {});
      } else {
        setSide(prefs.side);
      }
      setView('graphic');
      setExploration(prefs.exploration ?? 'branch');
      setReadingMode(prefs.readingMode ?? 'standard');
      setPedagogicalPerimeter(prefs.pedagogicalPerimeter ?? 'all');
      void openingReviewLineActivationStore.ensureLoaded().catch(() => {});
      setPrefsReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSide = useCallback((next: OpeningTrainingSide) => {
    setSide(next);
    void saveOpeningTreeUiPrefs({ side: next }).catch(() => {});
  }, []);

  const persistView = useCallback((next: OpeningTreeViewMode) => {
    setView(next);
    // List is session-local; next entry always reopens the graphic tree.
    void saveOpeningTreeUiPrefs({ view: 'graphic' }).catch(() => {});
  }, []);

  const persistExploration = useCallback((next: OpeningTreeExplorationMode) => {
    setExploration(next);
    void saveOpeningTreeUiPrefs({ exploration: next }).catch(() => {});
  }, []);

  const persistReadingMode = useCallback((next: OpeningTreeReadingMode) => {
    setReadingMode(next);
    void saveOpeningTreeUiPrefs({ readingMode: next }).catch(() => {});
  }, []);

  const persistPedagogicalPerimeter = useCallback(
    (next: OpeningTreePedagogicalPerimeterId) => {
      setPedagogicalPerimeter(next);
      void saveOpeningTreeUiPrefs({ pedagogicalPerimeter: next }).catch(() => {});
    },
    [],
  );

  useEffect(() => {
    return openingReviewLineActivationStore.subscribe(() => {
      setActivationTick((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    if (!ready || !access.ready || access.locked || !prefsReady) return;
    const id = requests.start();
    void buildOpeningTreeModel({
      ...request, mode,
      reuseForest: latestForest.current?.request === request ? latestForest.current.forest : undefined,
    })
      .then((next) => {
        if (!requests.isCurrent(id)) return;
        setTagNames(
          openingEnrichmentStore
            .getTags()
            .map(({ id, name }) => ({ id, name })),
        );
        let focusedId: OpeningTreeNodeId | null = null;
        const focus = pendingFocus;
        if (focus?.fen) {
          const hits = searchOpeningTreeDetailed({
            forest: next.forest,
            query: focus.fen,
            limit: 8,
          }).hits;
          const preferred =
            hits.find(
              (h) =>
                (!focus.fileId || h.line.fileId === focus.fileId) &&
                (!focus.pathId || h.line.pathId === focus.pathId),
            ) ?? hits[0];
          if (preferred?.nodeId && next.forest.nodes.has(preferred.nodeId)) {
            focusedId = preferred.nodeId;
          } else {
            const key = chessPositionKey(focus.fen);
            for (const node of next.forest.nodes.values()) {
              if (node.positionKey === key) {
                focusedId = node.id;
                break;
              }
            }
          }
        }
        setSelectedId((prev) =>
          focusedId ??
          (prev && next.forest.nodes.has(prev)
            ? prev
            : (next.forest.roots[0] ?? null)),
        );
        if (focus) setPendingFocus(null);
        latestForest.current = { request, forest: next.forest };
        setResult({ request, model: next });
      })
      .catch((error: unknown) => {
        if (requests.isCurrent(id)) {
          setResult({
            request,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      });
    return requests.invalidate;
  }, [
    access.locked,
    access.ready,
    mode,
    ledgerTick,
    pendingFocus,
    prefsReady,
    ready,
    request,
    requests,
  ]);

  /**
   * Global move performance (full repertoire) — used only to discover which
   * lines qualify as frequent-error for the perimeter filter. Display colors
   * / captions use `forestMovePerf` below (filtered lines only).
   */
  const globalForestMovePerf = useMemo(() => {
    if (!model) return null;
    return buildForestMovePerformance({
      forest: model.forest,
      events: model.events,
    });
  }, [model]);

  const frequentErrorLineKeys = useMemo(() => {
    if (!model || !globalForestMovePerf) return new Set<string>();
    return frequentErrorLineKeysFromForestPerf(
      globalForestMovePerf,
      model.forest,
    );
  }, [globalForestMovePerf, model]);

  const perimeterContext = useMemo(
    () => ({
      pedagogicalStates: model?.pedagogicalStates ?? new Map(),
      activationSnap: openingReviewLineActivationStore.getSnapshot(),
      masteryStates: model?.masteryStates ?? new Map(),
      masteryMode: mode,
      frequentErrorLineKeys,
    }),
    [activationTick, frequentErrorLineKeys, model, mode],
  );

  const displayForest = useMemo(() => {
    if (!model) return null;
    if (pedagogicalPerimeter === 'all') return model.forest;
    return filterForestByPedagogicalPerimeter({
      source: model.forest,
      perimeter: pedagogicalPerimeter,
      ctx: perimeterContext,
    });
  }, [model, pedagogicalPerimeter, perimeterContext]);

  /** Display SoT for difficulty colors / captions / node sheet — filtered perimeter. */
  const forestMovePerf = useMemo(() => {
    if (!model || !displayForest) return null;
    if (pedagogicalPerimeter === 'all') return globalForestMovePerf;
    return buildForestMovePerformance({
      forest: displayForest,
      events: model.events,
    });
  }, [displayForest, globalForestMovePerf, model, pedagogicalPerimeter]);

  const knowledgePerimeterSummary = useMemo(() => {
    if (!model || readingMode !== 'knowledge') return null;
    const lines = displayForest?.lines ?? [];
    return countAcquiredInLines(lines, model.pedagogicalStates);
  }, [displayForest, model, readingMode]);

  const selectedNode =
    displayForest && selectedId
      ? displayForest.nodes.get(selectedId)
      : undefined;
  const expanded = useMemo(() => {
    if (!displayForest) return new Set<OpeningTreeNodeId>();
    if (view === 'graphic' && exploration === 'global') {
      return expandAllNodeIds(displayForest);
    }
    return computeExpandedForActivePath(displayForest, selectedId);
  }, [displayForest, exploration, selectedId, view]);
  const selectNode = useCallback(
    (id: OpeningTreeNodeId) => setSelectedId(id),
    [],
  );
  const gotoRoot = () => {
    if (!displayForest || !selectedId) return;
    const root = openingTreePathToRoot(displayForest, selectedId)[0];
    if (root) setSelectedId(root.id);
  };

  const nodeLines = useMemo(() => {
    if (!displayForest || !selectedNode) return [] as OpeningTreeLineRef[];
    return linesForNode(displayForest, selectedNode);
  }, [displayForest, selectedNode]);

  const commentIndex = useMemo(() => {
    if (!displayForest) return null;
    return buildTreeCommentIndex({ forest: displayForest, files });
  }, [displayForest, files]);

  useEffect(() => {
    if (!displayForest) return;
    if (selectedId && displayForest.nodes.has(selectedId)) return;
    setSelectedId(displayForest.roots[0] ?? null);
  }, [displayForest, pedagogicalPerimeter, selectedId]);

  const knowledgeVisuals = useMemo(() => {
    const map = new Map<OpeningTreeNodeId, TreeKnowledgeVisual>();
    if (!displayForest || !model || readingMode !== 'knowledge') return map;
    for (const node of displayForest.nodes.values()) {
      map.set(
        node.id,
        knowledgeVisualForNode({
          node,
          pedagogicalStates: model.pedagogicalStates,
        }),
      );
    }
    return map;
  }, [displayForest, model, readingMode]);

  const nodeColors = useMemo(() => {
    const map = new Map<OpeningTreeNodeId, string>();
    if (!displayForest || readingMode === 'standard') return map;
    for (const node of displayForest.nodes.values()) {
      if (readingMode === 'knowledge') {
        const knowledge = knowledgeVisuals.get(node.id);
        if (knowledge?.color) map.set(node.id, knowledge.color);
      } else {
        const perf = forestMovePerf?.get(node.id);
        map.set(node.id, difficultyVisualFromPerformance(perf).color);
      }
    }
    return map;
  }, [displayForest, forestMovePerf, knowledgeVisuals, readingMode]);

  /**
   * Lot 13C bis — difficulty captions use first-try rate from move performance,
   * never mastery averageScore (that mismatch made e4/c5 look like 15% "errors").
   */
  const difficultyCaptions = useMemo(() => {
    const map = new Map<OpeningTreeNodeId, string>();
    if (!displayForest || readingMode !== 'difficulty' || !forestMovePerf) {
      return map;
    }
    for (const node of displayForest.nodes.values()) {
      const perf = forestMovePerf.get(node.id);
      if (!perf || perf.firstTryDenominator <= 0) continue;
      const rate = firstTryErrorRate(perf);
      if (rate == null) continue;
      map.set(node.id, `${Math.round(100 * rate)}%`);
    }
    return map;
  }, [displayForest, forestMovePerf, readingMode]);

  const searchResult = useMemo(() => {
    if (!displayForest || !searchQuery.trim()) {
      return { hits: [], totalMatched: 0, truncatedCount: 0 };
    }
    return searchOpeningTreeDetailed({
      forest: displayForest,
      query: searchQuery,
      commentIndex: commentIndex?.byLineKeyDetailed ?? commentIndex?.byLineKey,
      limit: 30,
    });
  }, [commentIndex, displayForest, searchQuery]);
  const searchHits = searchResult.hits;

  const selectedComments = useMemo(() => {
    if (!selectedNode || !commentIndex) return [] as TreeNodeComment[];
    return commentsForNode(commentIndex, selectedNode);
  }, [commentIndex, selectedNode]);

  const targetEligibles = useMemo(() => {
    if (!displayForest || !selectedNode) return { learn: 0, review: 0 };
    const foldersById = new Map(folders.map((f) => [f.id, f]));
    const filesById = new Map(files.map((f) => [f.id, f]));
    return countTargetedEligibles({
      forest: displayForest,
      node: selectedNode,
      selection: targetSelection,
      pedagogicalStates: model!.pedagogicalStates,
      frequentErrorLineKeys,
      foldersById,
      filesById,
      activationSnap: openingReviewLineActivationStore.getSnapshot(),
    });
  }, [
    displayForest,
    files,
    folders,
    frequentErrorLineKeys,
    model,
    selectedNode,
    targetSelection,
  ]);

  const launchTargetedBranch = async (kind: 'learn' | 'review') => {
    if (!displayForest || !model || !selectedNode) return;
    await openingReviewLineActivationStore.ensureLoaded().catch(() => {});
    const foldersById = new Map(folders.map((f) => [f.id, f]));
    const filesById = new Map(files.map((f) => [f.id, f]));
    const scope = buildTargetedTrainingScope({
      forest: displayForest,
      node: selectedNode,
      kind,
      selection: targetSelection,
      mode: targetMode,
      pedagogicalStates: model.pedagogicalStates,
      frequentErrorLineKeys,
      foldersById,
      filesById,
      activationSnap: openingReviewLineActivationStore.getSnapshot(),
    });
    setTargetKindOpen(false);
    if (scope.lineCount === 0) return;
    // Freeze perimeter so next-line never silently widens.
    setOpeningSessionScope({
      side,
      lineKeys: scope.lineKeys,
    });
    const launchKind =
      kind === 'review'
        ? 'review'
        : targetMode === 'play'
          ? 'play'
          : 'recite';
    void launchResolvedLines(launchKind, scope.lines);
  };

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
      const band = getStrengthBand(
        preferencesStore.getPreferences().stockfishStrengthBandId || '',
      ).id;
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
    if (!displayForest || !model || !selectedNode) return;
    if (nodeLines.length === 0) return;
    if (nodeLines.length === 1 && kind === 'study') {
      void launchResolvedLines(kind, nodeLines);
      return;
    }
    setPendingTrain({ kind, strategy: 'manual' });
    setStrategyOpen(true);
  };

  const applyStrategy = async (strategy: PendingTrain['strategy']) => {
    if (!pendingTrain || !displayForest || !model || !selectedNode) return;
    setStrategyOpen(false);
    if (strategy === 'manual') {
      setPickerMode('train');
      setPickerLines(nodeLines);
      setPickerOpen(true);
      setPendingTrain({ ...pendingTrain, strategy });
      return;
    }
    const pick = pickTrainingLineFromNode({
      forest: displayForest,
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
      setVariantName(
        t('openings.createVariantNameDefault', {
          name: nodeLines[0]!.displayName,
        }),
      );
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
      const prefix = openingTreeSansToNode(displayForest!, selectedNode.id);
      const created = await repertoireService.createVariantFromPathSans(
        variantSource.fileId,
        prefix.length
          ? prefix
          : variantSource.pathSans.slice(0, selectedNode.plyIndex),
        {
          displayName: variantName.trim() || undefined,
          folderId: variantFolderId ?? variantSource.folderId,
          plyCount: selectedNode.plyIndex,
        },
      );
      setVariantNameOpen(false);
      setVariantSource(null);
      await refresh?.();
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

  const perimeterLabels = useMemo(
    (): Record<OpeningTreePedagogicalPerimeterId, string> => ({
      all: t('openings.treePerimeterAllLines'),
      'activated-review': t('openings.treePerimeterActivatedReview'),
      'not-activated': t('openings.treePerimeterNotActivated'),
      'to-discover': t('openings.treePerimeterToDiscover'),
      'in-learning': t('openings.treePerimeterInLearning'),
      'to-consolidate': t('openings.treePerimeterToConsolidate'),
      acquired: t('openings.treePerimeterAcquired'),
      'review-due': t('openings.treePerimeterReviewDue'),
      'frequent-errors': t('openings.treePerimeterFrequentErrors'),
    }),
    [t],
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
        trailing={
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                view === 'vertical'
                  ? t('openings.treeViewGraphic')
                  : t('openings.treeViewVertical')
              }
              onPress={() =>
                persistView(view === 'vertical' ? 'graphic' : 'vertical')
              }
              testID="tree-list-toggle"
              hitSlop={8}
            >
              <Text style={{ color: colors.mutedForeground, fontSize: 15 }}>
                {view === 'vertical' ? '◈' : '☰'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => setSearchOpen(true)}
              testID="tree-search-open"
              hitSlop={8}
            >
              <Text style={{ color: colors.primary, fontSize: 16 }}>⌕</Text>
            </Pressable>
          </View>
        }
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
            exploration={exploration}
            onExplorationChange={persistExploration}
            showExploration={view === 'graphic'}
            side={side}
            onSideChange={persistSide}
            readingMode={readingMode}
            onReadingModeChange={persistReadingMode}
            perimeter={pedagogicalPerimeter}
            onPerimeterChange={persistPedagogicalPerimeter}
            scope={scope}
            onScopeChange={setScope}
            folders={folders}
            knowledgeSummary={knowledgePerimeterSummary}
            labels={{
              camp: t('openings.treeFilterCamp'),
              readingMode: t('openings.treeFilterReadingMode'),
              perimeter: t('openings.treeFilterPedagogicalPerimeter'),
              exploration: t('openings.treeExploration'),
              folder: t('openings.treeFolder'),
              white: t('openings.statsSide.white'),
              black: t('openings.statsSide.black'),
              byBranch: t('openings.treeByBranch'),
              global: t('openings.treeGlobalView'),
              allFolders: t('openings.treeAllFoldersSide'),
              readingStandard: t('openings.treeReadingStandard'),
              readingKnowledge: t('openings.treeReadingKnowledge'),
              readingDifficulty: t('openings.treeReadingDifficulty'),
              perimeterLabels,
              knowledgeLegend: {
                acquired: t('openings.statsMetricAcquired'),
                consolidate: t('openings.statsMetricConsolidate'),
                learning: t('openings.statsMetricLearning'),
                unworked: t('openings.statsMetricUnworked'),
              },
              difficultyLegend: {
                none: t('openings.treeDifficultyFirstTryNone'),
                low: t('openings.treeDifficultyFirstTryLow'),
                high: t('openings.treeDifficultyFirstTryHigh'),
                unknown: t('openings.treeDifficultyFirstTryUnknown'),
              },
              knowledgeAcquiredSummary: (acquired, total) =>
                t('openings.treePerimeterAcquiredSummary', { acquired, total }),
            }}
          />

          {result?.request !== request ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : result.error ? (
            <Text style={{ color: colors.destructive, padding: 16 }}>
              {result.error}
            </Text>
          ) : !model || model.forest.roots.length === 0 ? (
            <View style={styles.centered}>
              <Text style={[styles.empty, { color: colors.foreground }]}>
                {t('openings.treeEmptyForFilters')}
              </Text>
            </View>
          ) : !displayForest || displayForest.roots.length === 0 ? (
            <View style={styles.centered} testID="tree-perimeter-empty">
              <Text style={[styles.empty, { color: colors.foreground }]}>
                {t('openings.treePerimeterEmpty')}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => persistPedagogicalPerimeter('all')}
                style={{ marginTop: 12 }}
                testID="tree-perimeter-reset-all"
              >
                <Text style={{ color: colors.primary }}>
                  {t('openings.treePerimeterAllLines')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.body}>
              {displayForest.skippedLines.length > 0 ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.treeSkipped', {
                    count: displayForest.skippedLines.length,
                  })}
                </Text>
              ) : null}
              <View style={styles.treePane}>
                {view === 'vertical' ? (
                  <OpeningTreeVertical
                    forest={displayForest}
                    expanded={expanded}
                    masteryStates={model.masteryStates}
                    pedagogicalStates={model.pedagogicalStates}
                    mode={mode}
                    selectedId={selectedId}
                    onSelect={selectNode}
                    nodeColors={nodeColors}
                    knowledgeVisuals={
                      readingMode === 'knowledge' ? knowledgeVisuals : undefined
                    }
                    nodeCaptions={
                      readingMode === 'difficulty' ? difficultyCaptions : undefined
                    }
                    hideMasteryCaptions
                    commentNodeIds={commentIndex?.nodeIdsWithComments}
                    labels={{
                      root: t('openings.treeRoot'),
                      lines: t('openings.treeLines'),
                      continuations: t('openings.treeContinuations'),
                      ending: t('openings.treeEnding'),
                      transposition: t('openings.treeTransposition'),
                      unevaluated: t('openings.treeUnevaluated'),
                      acquiredOfTotal: (acquired, total) =>
                        t('openings.treeAcquiredOfTotal', { acquired, total }),
                    }}
                  />
                ) : (
                  <OpeningTreeGraphic
                    forest={displayForest}
                    expanded={expanded}
                    selectedId={selectedId}
                    onSelect={selectNode}
                    exploration={exploration}
                    masteryStates={model.masteryStates}
                    mode={mode}
                    unevaluatedLabel={t('openings.treeUnevaluated')}
                    nodeColors={nodeColors}
                    knowledgeVisuals={
                      readingMode === 'knowledge' ? knowledgeVisuals : undefined
                    }
                    nodeCaptions={
                      readingMode === 'difficulty' ? difficultyCaptions : undefined
                    }
                    hideMasteryCaptions
                    commentNodeIds={commentIndex?.nodeIdsWithComments}
                    position={
                      selectedNode ? (
                        <OpeningTreeBoard
                          fen={selectedNode.fen}
                          flipped={request.side === 'black'}
                          size={144}
                        />
                      ) : null
                    }
                    labels={{
                      fit: t('openings.treeFit'),
                      recenter: t('openings.treeRecenter'),
                      fullscreen: t('openings.treeFullscreen'),
                      exitFullscreen: t('openings.treeExitFullscreen'),
                      zoomIn: t('openings.treeZoomIn'),
                      zoomOut: t('openings.treeZoomOut'),
                      position: t('openings.treePosition'),
                      root: t('openings.treeRoot'),
                      folded: (count) =>
                        t('openings.treeFoldedContinuations', { count }),
                      acquiredOfTotal: (acquired, total) =>
                        t('openings.treeAcquiredOfTotal', { acquired, total }),
                    }}
                  />
                )}
              </View>
              {selectedNode ? (
                <>
                  {view === 'graphic' && exploration === 'global' ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => persistExploration('branch')}
                      style={[
                        styles.workBranch,
                        {
                          backgroundColor: colors.card,
                          borderWidth: 1,
                          borderColor: colors.border,
                        },
                      ]}
                      testID="tree-explore-by-branch"
                    >
                      <Text
                        style={{
                          color: colors.foreground,
                          fontFamily: DesignTokens.typography.weightSemiBold,
                        }}
                      >
                        {t('openings.treeExploreByBranch')}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setTargetKindOpen(true)}
                    style={[
                      styles.workBranch,
                      { backgroundColor: colors.primary },
                    ]}
                    testID="tree-work-branch"
                  >
                    <Text
                      style={{
                        color: colors.primaryForeground,
                        fontFamily: DesignTokens.typography.weightSemiBold,
                      }}
                    >
                      {t('openings.treeWorkBranch')}
                    </Text>
                  </Pressable>
                  <OpeningTreeNodeSheet
                    forest={displayForest}
                    node={selectedNode}
                    masteryStates={model.masteryStates}
                    pedagogicalStates={model.pedagogicalStates}
                    events={model.events}
                    mode={mode}
                    boardFlipped={request.side === 'black'}
                    comments={selectedComments}
                    movePerformance={forestMovePerf?.get(selectedNode.id)}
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
                      currentMove: t('openings.treeCurrentMove'),
                      root: t('openings.treeRoot'),
                      details: t('openings.treeNodeDetails'),
                      expandBoard: t('openings.treeExpandBoard'),
                      position: t('openings.treePosition'),
                      close: t('common.close'),
                      shortPrev: t('openings.treeShortPrev'),
                      shortRoot: t('openings.treeShortRoot'),
                      pickContinuation: t('openings.treePickContinuation'),
                      comments: t('openings.treeComments'),
                      commentBefore: t('openings.treeCommentBefore'),
                      commentAfter: t('openings.treeCommentAfter'),
                      openInEditor: t('openings.treeOpenCommentSource'),
                      moveStats: t('openings.treeMoveStats'),
                      presentations: t('openings.treePresentations'),
                      firstTry: t('openings.treeFirstTry'),
                    }}
                    onTrain={(k) => beginTrain(k)}
                    onStudy={() => beginTrain('study')}
                    onCreateVariant={() => beginEditOrVariant('variant')}
                    onEdit={() => beginEditOrVariant('edit')}
                    onOpenCommentSource={(c) => {
                      router.push(
                        `/openings/annotate?folderId=${encodeURIComponent(
                          files.find((f) => f.id === c.fileId)?.folderId ?? '',
                        )}&fileId=${encodeURIComponent(c.fileId)}&ply=${c.ply}` as Href,
                      );
                    }}
                    onGotoNode={selectNode}
                    onGotoRoot={gotoRoot}
                  />
                </>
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
            setVariantName(
              t('openings.createVariantNameDefault', {
                name: line.displayName,
              }),
            );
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
                    variantFolderId === folder.id
                      ? colors.primary
                      : colors.border,
                  backgroundColor: colors.card,
                },
              ]}
            >
              <Text style={{ color: colors.foreground, fontSize: 12 }}>
                {folder.name}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <Modal
        visible={targetKindOpen}
        animationType="slide"
        onRequestClose={() => setTargetKindOpen(false)}
      >
        <View
          style={[
            styles.searchRoot,
            { backgroundColor: colors.background, paddingTop: contentTop },
          ]}
          testID="tree-work-branch-modal"
        >
          <Text
            style={{
              color: colors.foreground,
              fontFamily: 'Inter_600SemiBold',
              fontSize: 18,
            }}
          >
            {t('openings.treeWorkBranch')}
          </Text>
          <Text style={{ color: colors.mutedForeground, marginBottom: 8 }}>
            {t('openings.treeWorkBranchEligible', {
              learn: targetEligibles.learn,
              review: targetEligibles.review,
            })}
          </Text>
          {selectedNode && selectedNode.plyIndex > 0 ? (
            <Text
              style={{ color: colors.mutedForeground, fontSize: 12, marginBottom: 8 }}
              testID="tree-target-from-start-note"
            >
              {t('openings.treeTargetStartsFromBeginning')}
            </Text>
          ) : null}
          <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
            {t('openings.treeTargetSelectionLabel')}
          </Text>
          {(
            [
              ['all-branch', 'openings.treeTargetSelectionAll'],
              ['consolidate', 'openings.treeTargetSelectionConsolidate'],
              ['frequent-errors', 'openings.treeTargetSelectionFrequent'],
              ['unworked', 'openings.treeTargetSelectionUnworked'],
            ] as const
          ).map(([id, key]) => (
            <Pressable
              key={id}
              onPress={() => setTargetSelection(id)}
              style={[
                styles.searchHit,
                {
                  borderColor:
                    targetSelection === id ? colors.primary : colors.border,
                  backgroundColor: colors.card,
                },
              ]}
              testID={`tree-target-sel-${id}`}
            >
              <Text style={{ color: colors.foreground }}>{t(key)}</Text>
            </Pressable>
          ))}
          <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
            {t('openings.treeTargetModeLabel')}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['play', 'recite'] as const).map((modeId) => (
              <Pressable
                key={modeId}
                onPress={() => setTargetMode(modeId)}
                style={[
                  styles.searchHit,
                  {
                    flex: 1,
                    borderColor:
                      targetMode === modeId ? colors.primary : colors.border,
                    backgroundColor: colors.card,
                  },
                ]}
                testID={`tree-target-mode-${modeId}`}
              >
                <Text style={{ color: colors.foreground, textAlign: 'center' }}>
                  {modeId === 'play'
                    ? t('openings.treeTargetModePlay')
                    : t('openings.treeTargetModeRecite')}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            onPress={() => void launchTargetedBranch('learn')}
            style={[styles.searchHit, { backgroundColor: colors.primary }]}
            testID="tree-targeted-learn"
          >
            <Text style={{ color: colors.primaryForeground, textAlign: 'center' }}>
              {t('openings.treeTargetedLearn')} ({targetEligibles.learn})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void launchTargetedBranch('review')}
            style={[
              styles.searchHit,
              { borderColor: colors.border, backgroundColor: colors.card },
            ]}
            testID="tree-targeted-review"
          >
            <Text style={{ color: colors.foreground, textAlign: 'center' }}>
              {t('openings.treeTargetedReview')} ({targetEligibles.review})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setTargetKindOpen(false)}
            style={[styles.searchClose, { borderColor: colors.border }]}
            testID="tree-targeted-cancel"
          >
            <Text style={{ color: colors.foreground }}>{t('common.close')}</Text>
          </Pressable>
        </View>
      </Modal>

      <Modal
        visible={searchOpen}
        animationType="slide"
        onRequestClose={() => setSearchOpen(false)}
      >
        <View
          style={[
            styles.searchRoot,
            { backgroundColor: colors.background, paddingTop: contentTop },
          ]}
          testID="tree-search-modal"
        >
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('openings.treeSearchPlaceholder')}
            placeholderTextColor={colors.mutedForeground}
            autoFocus
            style={[
              styles.searchInput,
              {
                color: colors.foreground,
                borderColor: colors.border,
                backgroundColor: colors.card,
              },
            ]}
            testID="tree-search-input"
          />
          <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 32 }}>
            {searchHits.map((hit) => (
              <Pressable
                key={
                  hit.compositeId ??
                  `${hit.kind}:${hit.line.fileId}:${hit.line.pathId}:${hit.nodeId}`
                }
                onPress={() => {
                  if (hit.nodeId) selectNode(hit.nodeId);
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
                style={[
                  styles.searchHit,
                  { borderColor: colors.border, backgroundColor: colors.card },
                ]}
                testID={`tree-search-hit-${hit.kind}`}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {hit.label}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t(treeSearchHitKindMessageKey(hit.kind) as never)}
                </Text>
              </Pressable>
            ))}
            {searchResult.truncatedCount > 0 ? (
              <Text
                style={{ color: colors.mutedForeground, fontSize: 12, padding: 8 }}
                testID="tree-search-truncated"
              >
                {t('openings.treeSearchAndMore', {
                  count: searchResult.truncatedCount,
                })}
              </Text>
            ) : null}
          </ScrollView>
          <Pressable
            onPress={() => setSearchOpen(false)}
            style={[styles.searchClose, { borderColor: colors.border }]}
          >
            <Text style={{ color: colors.foreground }}>{t('common.close')}</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12, gap: 4 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  body: { flex: 1, gap: 4 },
  treePane: { flex: 1, minHeight: 0 },
  empty: { fontSize: 16, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  workBranch: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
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
  searchRoot: { flex: 1, paddingHorizontal: 16, gap: 12 },
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: DesignTokens.minTouchTarget,
  },
  searchHit: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  searchClose: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    marginBottom: 16,
  },
});
