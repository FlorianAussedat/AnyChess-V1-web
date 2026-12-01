import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import type { OpeningTreeForest, OpeningTreeNode, OpeningTreeNodeId } from '@/lib/openingTree';
import { buildOpeningTreeNodeStats } from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { DesignTokens } from '@/constants/designTokens';

type Row = {
  node: OpeningTreeNode;
  depth: number;
};

function collectVisible(
  forest: OpeningTreeForest,
  expanded: ReadonlySet<OpeningTreeNodeId>,
): Row[] {
  const out: Row[] = [];
  const walk = (id: OpeningTreeNodeId, depth: number) => {
    const node = forest.nodes.get(id);
    if (!node) return;
    out.push({ node, depth });
    if (expanded.has(id) || depth === 0) {
      for (const child of node.childIds) walk(child, depth + 1);
    }
  };
  for (const root of forest.roots) walk(root, 0);
  return out;
}

export function OpeningTreeVertical({
  forest,
  masteryStates,
  mode,
  selectedId,
  onSelect,
  labels,
}: {
  forest: OpeningTreeForest;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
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
  const [expanded, setExpanded] = useState<Set<OpeningTreeNodeId>>(
    () => new Set(forest.roots),
  );

  const rows = useMemo(() => collectVisible(forest, expanded), [expanded, forest]);

  const toggle = useCallback((id: OpeningTreeNodeId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  return (
    <FlatList
      data={rows}
      keyExtractor={(item) => item.node.id}
      testID="opening-tree-vertical"
      initialNumToRender={24}
      windowSize={8}
      renderItem={({ item }) => {
        const { node, depth } = item;
        const hasChildren = node.childIds.length > 0;
        const open = expanded.has(node.id);
        const stats = buildOpeningTreeNodeStats({
          forest,
          node,
          masteryStates,
          mode,
        });
        const selected = selectedId === node.id;
        const label =
          node.san == null
            ? labels.root
            : `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}`;
        return (
          <Pressable
            onPress={() => onSelect(node.id)}
            onLongPress={() => hasChildren && toggle(node.id)}
            style={[
              styles.row,
              {
                marginLeft: depth * 14,
                borderColor: selected ? colors.primary : colors.border,
                backgroundColor: selected ? colors.card : colors.background,
              },
            ]}
            testID={`tree-node-${node.plyIndex}-${node.san ?? 'root'}`}
          >
            <Pressable onPress={() => hasChildren && toggle(node.id)} hitSlop={8}>
              <Text style={{ color: colors.mutedForeground, width: 18 }}>
                {hasChildren ? (open ? '▾' : '▸') : '·'}
              </Text>
            </Pressable>
            <View style={styles.body}>
              <Text style={[styles.san, { color: colors.foreground }]}>{label}</Text>
              <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                {labels.lines}: {stats.lineCount}
                {' · '}
                {labels.continuations}: {stats.continuationCount}
                {node.lineKeysEnding.length
                  ? ` · ${labels.ending}: ${node.lineKeysEnding.length}`
                  : ''}
                {node.transpositionNodeIds.length ? ` · ${labels.transposition}` : ''}
                {stats.averageScore == null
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
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginBottom: 6,
    minHeight: DesignTokens.minTouchTarget,
  },
  body: { flex: 1, gap: 2 },
  san: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  meta: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
