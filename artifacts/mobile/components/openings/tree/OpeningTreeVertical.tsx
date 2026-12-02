/**
 * List view of the openings tree — expansion controlled by active-path sync.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import {
  buildOpeningTreeNodeStats,
  collectVisibleTreeRows,
  type OpeningTreeForest,
  type OpeningTreeNodeId,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { DesignTokens } from '@/constants/designTokens';

const ACTIVE_ORANGE = '#E67A2E';

export function OpeningTreeVertical({
  forest,
  expanded,
  masteryStates,
  mode,
  selectedId,
  onSelect,
  showStats,
  labels,
}: {
  forest: OpeningTreeForest;
  expanded: ReadonlySet<OpeningTreeNodeId>;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
  showStats: boolean;
  labels: {
    root: string;
    lines: string;
    continuations: string;
    ending: string;
    transposition: string;
    unevaluated: string;
  };
}) {
  const colors = useColors();
  const listRef = useRef<FlatList<(typeof rows)[number]>>(null);
  const rows = useMemo(
    () => collectVisibleTreeRows(forest, expanded, selectedId),
    [expanded, forest, selectedId],
  );

  useEffect(() => {
    if (!selectedId) return;
    const index = rows.findIndex((r) => r.node.id === selectedId);
    if (index < 0) return;
    try {
      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.35 });
    } catch {
      /* index may be off-screen before measure */
    }
  }, [rows, selectedId]);

  return (
    <FlatList
      ref={listRef}
      data={rows}
      keyExtractor={(item) => item.node.id}
      testID="opening-tree-vertical"
      initialNumToRender={24}
      windowSize={8}
      onScrollToIndexFailed={(info) => {
        setTimeout(() => {
          listRef.current?.scrollToIndex({
            index: info.index,
            animated: true,
            viewPosition: 0.35,
          });
        }, 80);
      }}
      renderItem={({ item }) => {
        const { node, depth, onActivePath, isActive, isContinuation, isAlternative } =
          item;
        const hasChildren = node.childIds.length > 0;
        const open = expanded.has(node.id);
        const stats = showStats
          ? buildOpeningTreeNodeStats({
              forest,
              node,
              masteryStates,
              mode,
            })
          : null;
        const label =
          node.san == null
            ? labels.root
            : `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}`;
        const border =
          isActive || onActivePath
            ? ACTIVE_ORANGE
            : isContinuation || isAlternative
              ? colors.primary
              : colors.border;
        return (
          <Pressable
            onPress={() => onSelect(node.id)}
            style={[
              styles.row,
              {
                marginLeft: depth * 14,
                borderColor: border,
                backgroundColor: isActive ? colors.card : colors.background,
                borderWidth: isActive || onActivePath ? 2 : 1,
              },
            ]}
            testID={`tree-node-${node.plyIndex}-${node.san ?? 'root'}`}
          >
            <Text style={{ color: colors.mutedForeground, width: 18 }}>
              {hasChildren ? (open ? '▾' : '▸') : node.lineKeysEnding.length ? '▮' : '·'}
            </Text>
            <View style={styles.body}>
              <Text
                style={[
                  styles.san,
                  {
                    color: isActive || onActivePath ? ACTIVE_ORANGE : colors.foreground,
                  },
                ]}
              >
                {label}
                {node.transpositionNodeIds.length ? ` · ${labels.transposition}` : ''}
              </Text>
              {showStats && stats ? (
                <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                  {labels.lines}: {stats.lineCount}
                  {' · '}
                  {labels.continuations}: {stats.continuationCount}
                  {node.lineKeysEnding.length
                    ? ` · ${labels.ending}: ${node.lineKeysEnding.length}`
                    : ''}
                  {stats.averageScore == null
                    ? ` · ${labels.unevaluated}`
                    : ` · ${stats.averageScore}%`}
                </Text>
              ) : (
                <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                  {labels.lines}: {node.lineKeysThrough.length}
                  {hasChildren
                    ? ` · ${labels.continuations}: ${node.childIds.length}`
                    : ''}
                  {node.lineKeysEnding.length ? ` · ${labels.ending}` : ''}
                </Text>
              )}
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
    minHeight: DesignTokens.minTouchTarget,
  },
  body: { flex: 1, gap: 2 },
  san: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  meta: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
