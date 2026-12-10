/**
 * List view of the openings tree — expansion controlled by active-path sync.
 */
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import {
  buildOpeningTreeNodeStats,
  collectVisibleTreeRows,
  type OpeningTreeForest,
  type OpeningTreeNodeId,
  type TreeKnowledgeVisual,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import type { PedagogicalLineState } from '@/lib/openingPedagogy';
import { TreeKnowledgeSegments, TreeKnowledgeFill } from '@/components/openings/tree/TreeKnowledgeSegments';

import {
  deepSelectionScroll,
  OPENING_TREE_ROW_HEIGHT,
} from '@/lib/openingTree/deepSelectionScroll';
/** Selection text on amber fill — Éclipse primaryForeground. */
const ACTIVE_TEXT = '#10141D';

export function OpeningTreeVertical({
  forest,
  expanded,
  masteryStates,
  pedagogicalStates,
  mode,
  selectedId,
  onSelect,
  labels,
  nodeColors,
  knowledgeVisuals,
  commentNodeIds,
  nodeCaptions,
  hideMasteryCaptions = false,
}: {
  forest: OpeningTreeForest;
  expanded: ReadonlySet<OpeningTreeNodeId>;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  pedagogicalStates?: Map<string, PedagogicalLineState>;
  mode: OpeningExerciseModeId;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
  /** Lot 07 reading-mode tint (difficulty / uniform knowledge). */
  nodeColors?: ReadonlyMap<OpeningTreeNodeId, string>;
  /** Lot 07 knowledge segments — preferred over solid tint when mixed. */
  knowledgeVisuals?: ReadonlyMap<OpeningTreeNodeId, TreeKnowledgeVisual>;
  commentNodeIds?: ReadonlySet<OpeningTreeNodeId>;
  nodeCaptions?: ReadonlyMap<OpeningTreeNodeId, string>;
  hideMasteryCaptions?: boolean;
  labels: {
    root: string;
    lines: string;
    continuations: string;
    ending: string;
    transposition: string;
    unevaluated: string;
    acquiredOfTotal?: (acquired: number, total: number) => string;
  };
}) {
  const colors = useColors();
  const listRef = useRef<FlatList<(typeof rows)[number]>>(null);
  const rows = useMemo(
    () => collectVisibleTreeRows(forest, expanded, selectedId),
    [expanded, forest, selectedId],
  );

  const activeIndex = rows.findIndex((row) => row.isActive);
  const scroll = useRef<ReturnType<typeof deepSelectionScroll>>(null);
  useLayoutEffect(() => {
    const request = deepSelectionScroll(activeIndex, () => listRef.current);
    scroll.current = request;
    request.scroll();
    return () => request.cancel();
  }, [activeIndex, rows]);

  return (
    <FlatList
      ref={listRef}
      data={rows}
      keyExtractor={(item) => item.node.id}
      testID="opening-tree-vertical"
      initialNumToRender={24}
      windowSize={8}
      getItemLayout={(_, index) => ({
        length: OPENING_TREE_ROW_HEIGHT,
        offset: OPENING_TREE_ROW_HEIGHT * index,
        index,
      })}
      onScrollToIndexFailed={({ index }) => scroll.current?.failed(index)}
      renderItem={({ item }) => {
        const {
          node,
          depth,
          onActivePath,
          isActive,
          isContinuation,
          isAlternative,
        } = item;
        const hasChildren = node.childIds.length > 0;
        const open = expanded.has(node.id);
        const stats = buildOpeningTreeNodeStats({
          forest,
          node,
          masteryStates,
          pedagogicalStates,
          mode,
        });
        const label =
          node.san == null
            ? labels.root
            : `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}`;
        const knowledge = knowledgeVisuals?.get(node.id);
        const tint =
          knowledge && !knowledge.mixed && !knowledge.unavailable
            ? knowledge.color
            : nodeColors?.get(node.id);
        const hasComment = commentNodeIds?.has(node.id) === true;
        const useLightText =
          Boolean(tint) || Boolean(knowledge && (knowledge.mixed || knowledge.unavailable));
        const detailColor = isActive || tint || knowledge?.mixed
          ? ACTIVE_TEXT
          : useLightText
            ? colors.foreground
            : colors.mutedForeground;
        const border =
          isActive || onActivePath
            ? colors.primary
            : tint
              ? tint
              : knowledge?.mixed
                ? colors.border
                : isContinuation || isAlternative
                  ? colors.primary
                  : colors.border;
        const acquiredCaption =
          knowledge &&
          !knowledge.unavailable &&
          labels.acquiredOfTotal
            ? labels.acquiredOfTotal(
                knowledge.acquiredLabel.acquired,
                knowledge.acquiredLabel.total,
              )
            : undefined;
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected: isActive }}
            onPress={() => onSelect(node.id)}
            style={[
              styles.row,
              {
                marginLeft: Math.min(depth, 6) * 12,
                borderColor: border,
                backgroundColor: tint
                        ? tint
                        : isActive
                          ? colors.primary
                    : knowledge
                      ? (colors.surfaceElevated ?? colors.secondary)
                      : colors.background,
                borderWidth: isActive || onActivePath ? 2 : 1,
              },
            ]}
            testID={`tree-node-${node.plyIndex}-${node.san ?? 'root'}`}
          >
            <TreeKnowledgeFill visual={knowledge} />
            {hasComment ? (
              <View
                style={styles.commentDot}
                testID={`tree-list-comment-${node.san ?? 'root'}`}
              />
            ) : null}
            <Text style={{ color: detailColor, width: 18 }}>
              {hasChildren
                ? open
                  ? '▾'
                  : '▸'
                : node.lineKeysEnding.length
                  ? '▮'
                  : '·'}
            </Text>
            <View style={styles.body}>
              <Text
                numberOfLines={1}
                style={[
                  styles.san,
                  {
                    color: isActive || tint || knowledge?.mixed ? ACTIVE_TEXT : colors.foreground,
                  },
                ]}
              >
                {label}
                {node.transpositionNodeIds.length
                  ? ` · ${labels.transposition}`
                  : ''}
              </Text>
              {knowledge ? (
                <TreeKnowledgeSegments
                  visual={knowledge}
                  compact
                  caption={acquiredCaption}
                />
              ) : null}
              <Text
                numberOfLines={1}
                style={[styles.meta, { color: detailColor }]}
                testID={`tree-node-mastery-${node.plyIndex}-${node.san ?? 'root'}`}
              >
                {labels.lines}: {stats.lineCount}
                {' · '}
                {labels.continuations}: {stats.continuationCount}
                {node.lineKeysEnding.length
                  ? ` · ${labels.ending}: ${node.lineKeysEnding.length}`
                  : ''}
                {nodeCaptions?.has(node.id)
                  ? ` · ${nodeCaptions.get(node.id)}`
                  : hideMasteryCaptions
                    ? ''
                    : stats.pedagogy
                      ? ` · ${Math.round(stats.pedagogy.acquiredPercent ?? 0)}%`
                      : stats.averageScore == null
                        ? ` · ${labels.unevaluated}`
                        : ` · ${stats.averageScore}%`}
              </Text>
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    height: OPENING_TREE_ROW_HEIGHT - 6,
  },
  commentDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 6,
    backgroundColor: '#79A7DC',
  },
  body: { flex: 1, gap: 2 },
  san: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  meta: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
