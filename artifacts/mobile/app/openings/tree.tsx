/**
 * Openings interactive tree (PR08) — graphic + vertical views.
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
import { OptionChip } from '@/components/ui/OptionChip';
import { OpeningTreeVertical } from '@/components/openings/tree/OpeningTreeVertical';
import { OpeningTreeGraphic } from '@/components/openings/tree/OpeningTreeGraphic';
import { OpeningTreeNodeSheet } from '@/components/openings/tree/OpeningTreeNodeSheet';
import { DesignTokens } from '@/constants/designTokens';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { sideToPlayerColor, applyReviewPick, buildRepertoire } from '@/lib/repertoire';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  buildOpeningTreeModel,
  openingTreePathToRoot,
  pickTrainingLineFromNode,
  type OpeningTreeModel,
  type OpeningTreeNodeId,
  type OpeningTreeViewMode,
} from '@/lib/openingTree';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import {
  toggleDashboardTag,
  type OpeningStatsScopeFilter,
  type OpeningStatsSideFilter,
} from '@/lib/openingStatsDashboard';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsLineKey } from '@/lib/openingStats/identity';

function resolvePath(filePgn: string, pathId: string) {
  try {
    return buildRepertoire(filePgn).trainingPaths?.find((p) => p.id === pathId) ?? null;
  } catch {
    return null;
  }
}

export default function OpeningsTreeScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);

  const [side, setSide] = useState<OpeningStatsSideFilter>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [scope, setScope] = useState<OpeningStatsScopeFilter>({ kind: 'all' });
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [tagNames, setTagNames] = useState<{ id: string; name: string }[]>([]);
  const [mode, setMode] = useState<OpeningExerciseModeId>('recite-line');
  const [view, setView] = useState<OpeningTreeViewMode>('vertical');
  const [model, setModel] = useState<OpeningTreeModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<OpeningTreeNodeId | null>(null);

  const rootFolders = useMemo(
    () => folders.filter((f) => f.parentId == null || f.parentId === undefined),
    [folders],
  );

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
      if (selectedId && !next.forest.nodes.has(selectedId)) {
        setSelectedId(next.forest.roots[0] ?? null);
      } else if (!selectedId && next.forest.roots[0]) {
        setSelectedId(next.forest.roots[0]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [favoritesOnly, files, folders, mode, scope, selectedId, side, tagIds]);

  useEffect(() => {
    if (!ready || access.locked) return;
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on filter changes only
  }, [access.locked, favoritesOnly, files, folders, mode, ready, scope, side, tagIds]);

  const selectedNode =
    model && selectedId ? model.forest.nodes.get(selectedId) ?? null : null;
  const highlightPath = useMemo(() => {
    if (!model || !selectedId) return [] as OpeningTreeNodeId[];
    return openingTreePathToRoot(model.forest, selectedId).map((n) => n.id);
  }, [model, selectedId]);

  const launchLine = (kind: 'play' | 'recite' | 'review' | 'study') => {
    if (!model || !selectedNode) return;
    const pick = pickTrainingLineFromNode({
      forest: model.forest,
      node: selectedNode,
      strategy: kind === 'review' ? 'intelligent' : 'random',
      masteryStates: model.masteryStates,
      mode,
    });
    if (!pick) return;
    const file = files.find((f) => f.id === pick.fileId);
    const folder = folders.find((f) => f.id === pick.folderId);
    if (!file || !folder) return;

    if (kind === 'study') {
      router.push(
        `/openings/study?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}` as Href,
      );
      return;
    }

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
    applyReviewPick({ file, folder, side: pick.side, path }, kind === 'review' ? 'review' : 'study');
    if (kind === 'play') {
      const color = sideToPlayerColor(pick.side);
      const band = getStrengthBand(preferencesStore.getPreferences().stockfishStrengthBandId || '').id;
      router.push(
        `/openings/play?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&color=${color}&band=${encodeURIComponent(band)}&from=study` as Href,
      );
      return;
    }
    // recite + review intelligent → continue (recite always from start of full line)
    router.push(
      `/openings/continue?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&from=${kind === 'review' ? 'review' : 'study'}` as Href,
    );
  };

  const createVariant = () => {
    if (!model || !selectedNode) return;
    const lines = model.forest.lines.filter((l) =>
      selectedNode.lineKeysThrough.includes(openingStatsLineKey(l.fileId, l.pathId)),
    );
    if (lines.length === 0) return;
    const pick =
      lines.length === 1
        ? lines[0]!
        : null;
    if (!pick) {
      confirmAction(
        t('openings.treePickLineTitle'),
        t('openings.treePickLineBody', { count: lines.length }),
        () => {
          const first = lines[0]!;
          router.push(
            `/openings/annotate?folderId=${encodeURIComponent(first.folderId)}&fileId=${encodeURIComponent(first.fileId)}` as Href,
          );
        },
      );
      return;
    }
    router.push(
      `/openings/annotate?folderId=${encodeURIComponent(pick.folderId)}&fileId=${encodeURIComponent(pick.fileId)}` as Href,
    );
  };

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

      {!access.ready || !ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <>
          <View style={styles.filters}>
            {(['all', 'white', 'black'] as OpeningStatsSideFilter[]).map((s) => (
              <OptionChip
                key={s}
                label={t(`openings.statsSide.${s}` as 'openings.statsSide.all')}
                active={side === s}
                onPress={() => setSide(s)}
              />
            ))}
            <OptionChip
              label={t('openings.statsScopeFavorites')}
              active={favoritesOnly}
              onPress={() => setFavoritesOnly((v) => !v)}
            />
            {rootFolders.map((folder) => (
              <OptionChip
                key={folder.id}
                label={folder.name}
                active={scope.kind === 'folder' && scope.folderId === folder.id}
                onPress={() =>
                  setScope((s) =>
                    s.kind === 'folder' && s.folderId === folder.id
                      ? { kind: 'all' }
                      : { kind: 'folder', folderId: folder.id },
                  )
                }
                testID={`tree-scope-folder-${folder.id}`}
              />
            ))}
            {tagNames.slice(0, 12).map((tag) => (
              <OptionChip
                key={tag.id}
                label={tag.name}
                active={tagIds.includes(tag.id)}
                onPress={() => setTagIds((ids) => toggleDashboardTag(ids, tag.id))}
                testID={`tree-tag-${tag.id}`}
              />
            ))}
            {(['recite-line', 'play', 'review'] as OpeningExerciseModeId[]).map((m) => (
              <OptionChip
                key={m}
                label={t(`openings.statsMode.${m}` as 'openings.statsMode.play')}
                active={mode === m}
                onPress={() => setMode(m)}
              />
            ))}
            <OptionChip
              label={t('openings.treeViewVertical')}
              active={view === 'vertical'}
              onPress={() => setView('vertical')}
              testID="tree-view-vertical"
            />
            <OptionChip
              label={t('openings.treeViewGraphic')}
              active={view === 'graphic'}
              onPress={() => setView('graphic')}
              testID="tree-view-graphic"
            />
          </View>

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
              <View style={styles.treePane}>
                {view === 'vertical' ? (
                  <OpeningTreeVertical
                    forest={model.forest}
                    masteryStates={model.masteryStates}
                    mode={mode}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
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
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                    highlightPath={highlightPath}
                  />
                )}
              </View>
              {selectedNode ? (
                <OpeningTreeNodeSheet
                  forest={model.forest}
                  node={selectedNode}
                  masteryStates={model.masteryStates}
                  mode={mode}
                  boardFlipped={
                    side === 'black' ||
                    (side === 'all' &&
                      (selectedNode.playedBy === 'black' ||
                        model.forest.lines.find((l) =>
                          selectedNode.lineKeysThrough.includes(
                            openingStatsLineKey(l.fileId, l.pathId),
                          ),
                        )?.side === 'black'))
                  }
                  labels={{
                    sequence: t('openings.treeSequence'),
                    lines: t('openings.treeLines'),
                    stats: t('openings.treeStats'),
                    continuations: t('openings.treeContinuations'),
                    transpositions: t('openings.treeTranspositions'),
                    study: t('openings.statsShortcutStudy'),
                    play: t('openings.statsShortcutPlay'),
                    recite: t('openings.statsShortcutRecite'),
                    review: t('openings.review'),
                    variant: t('openings.treeCreateVariant'),
                    unevaluated: t('openings.treeUnevaluated'),
                    gotoPath: t('openings.treeGotoPath'),
                  }}
                  onTrain={(k) => launchLine(k)}
                  onStudy={() => launchLine('study')}
                  onCreateVariant={createVariant}
                  onGotoTranspose={setSelectedId}
                />
              ) : null}
              <Text style={[styles.perf, { color: colors.mutedForeground }]}>
                {t('openings.treeBuiltIn', {
                  ms: model.durationMs,
                  nodes: model.forest.nodeCount,
                })}
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  body: { flex: 1, gap: 8 },
  treePane: { flex: 1, minHeight: 220 },
  empty: { fontSize: 16, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  perf: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center', marginBottom: 8 },
});
