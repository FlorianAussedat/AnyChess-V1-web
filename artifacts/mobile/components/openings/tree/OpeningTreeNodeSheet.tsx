import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { ChessBoard } from '@/components/ChessBoard';
import { DesignTokens } from '@/constants/designTokens';
import { boardFromFen } from '@/lib/chessCulture';
import {
  buildOpeningTreeNodeStats,
  buildOpeningTreeNodeWeakPlies,
  linesForNode,
  openingTreeSansToNode,
  type OpeningTreeForest,
  type OpeningTreeNode,
  type OpeningTreeNodeId,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type { OpeningExerciseModeId, OpeningMoveAttemptEvent } from '@/lib/openingStats';

export function OpeningTreeNodeSheet({
  forest,
  node,
  masteryStates,
  events,
  mode,
  boardFlipped,
  labels,
  onTrain,
  onStudy,
  onCreateVariant,
  onEdit,
  onGotoNode,
}: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  events: readonly OpeningMoveAttemptEvent[];
  mode: OpeningExerciseModeId;
  boardFlipped: boolean;
  labels: {
    sequence: string;
    lines: string;
    stats: string;
    continuations: string;
    transpositions: string;
    weak: string;
    study: string;
    play: string;
    recite: string;
    review: string;
    variant: string;
    edit: string;
    unevaluated: string;
    gotoPath: string;
    prev: string;
    next: string;
  };
  onTrain: (kind: 'play' | 'recite' | 'review') => void;
  onStudy: () => void;
  onCreateVariant: () => void;
  onEdit: () => void;
  onGotoNode: (id: OpeningTreeNodeId) => void;
}) {
  const colors = useColors();
  const stats = useMemo(
    () =>
      buildOpeningTreeNodeStats({
        forest,
        node,
        masteryStates,
        mode,
      }),
    [forest, masteryStates, mode, node],
  );
  const lines = useMemo(() => linesForNode(forest, node), [forest, node]);
  const sans = useMemo(() => openingTreeSansToNode(forest, node.id), [forest, node.id]);
  const weak = useMemo(
    () =>
      buildOpeningTreeNodeWeakPlies({
        forest,
        node,
        events,
        mode,
        limit: 8,
      }),
    [events, forest, mode, node],
  );
  const board = useMemo(() => {
    try {
      return boardFromFen(node.fen);
    } catch {
      return null;
    }
  }, [node.fen]);

  return (
    <ScrollView style={styles.sheet} testID="opening-tree-node-sheet">
      <View style={styles.navRow}>
        <Pressable
          disabled={!node.parentId}
          onPress={() => node.parentId && onGotoNode(node.parentId)}
          style={[styles.navBtn, { borderColor: colors.border, opacity: node.parentId ? 1 : 0.4 }]}
          testID="tree-node-prev"
        >
          <Text style={{ color: colors.foreground }}>{labels.prev}</Text>
        </Pressable>
        {node.childIds[0] ? (
          <Pressable
            onPress={() => onGotoNode(node.childIds[0]!)}
            style={[styles.navBtn, { borderColor: colors.border }]}
            testID="tree-node-next"
          >
            <Text style={{ color: colors.foreground }}>{labels.next}</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.boardWrap}>
        {board ? (
          <ChessBoard board={board} lastMove={null} isFlipped={boardFlipped} sizeMode="default" />
        ) : (
          <Text style={{ color: colors.mutedForeground }}>—</Text>
        )}
      </View>
      <Text style={[styles.title, { color: colors.foreground }]}>
        {node.san ? `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}` : '●'}
      </Text>
      <Text style={[styles.section, { color: colors.mutedForeground }]}>{labels.sequence}</Text>
      <Text style={{ color: colors.foreground, fontFamily: 'Inter_400Regular' }}>
        {sans.length ? sans.join(' ') : '—'}
      </Text>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>{labels.stats}</Text>
      <Text style={{ color: colors.foreground, fontSize: 13 }}>
        {labels.lines}: {stats.lineCount}
        {' · '}
        {labels.continuations}: {stats.continuationCount}
        {' · '}
        {stats.averageScore == null ? labels.unevaluated : `${stats.averageScore} %`}
        {' · '}
        new {stats.new} / frag {stats.fragile} / learn {stats.learning} / mast {stats.mastered}
        {' · '}
        due {stats.due}
      </Text>

      <Text style={[styles.section, { color: colors.mutedForeground }]}>{labels.continuations}</Text>
      {node.childIds.length === 0 ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>—</Text>
      ) : (
        node.childIds.map((id) => {
          const child = forest.nodes.get(id);
          if (!child?.san) return null;
          return (
            <Pressable key={id} onPress={() => onGotoNode(id)}>
              <Text style={{ color: colors.primary, fontSize: 13, fontFamily: 'Inter_600SemiBold' }}>
                {child.moveNumber}
                {child.playedBy === 'white' ? '.' : '...'}
                {child.san}
                {' · '}
                {child.lineKeysThrough.length}
              </Text>
            </Pressable>
          );
        })
      )}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>{labels.lines}</Text>
      {lines.slice(0, 12).map((l) => (
        <Text key={`${l.fileId}:${l.pathId}`} style={{ color: colors.foreground, fontSize: 13 }}>
          {l.displayName} · {l.folderName}
        </Text>
      ))}

      <Text style={[styles.section, { color: colors.mutedForeground }]}>{labels.weak}</Text>
      {weak.length === 0 ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>—</Text>
      ) : (
        weak.map((w) => (
          <Text
            key={`${w.lineKey}:${w.plyIndex}:${w.expectedSan}`}
            style={{ color: colors.foreground, fontSize: 13 }}
          >
            {w.expectedSan ?? '?'} · ply {w.plyIndex} · frag {Math.round(w.fragility * 100)}%
          </Text>
        ))
      )}

      {node.transpositionNodeIds.length > 0 ? (
        <>
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {labels.transpositions}
          </Text>
          {node.transpositionNodeIds.map((id) => {
            const other = forest.nodes.get(id);
            if (!other) return null;
            return (
              <Pressable key={id} onPress={() => onGotoNode(id)}>
                <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>
                  {labels.gotoPath}: {openingTreeSansToNode(forest, id).join(' ') || '●'}
                </Text>
              </Pressable>
            );
          })}
        </>
      ) : null}

      <View style={styles.actions}>
        <Action label={labels.study} onPress={onStudy} colors={colors} />
        <Action label={labels.play} onPress={() => onTrain('play')} colors={colors} primary />
        <Action label={labels.recite} onPress={() => onTrain('recite')} colors={colors} primary />
        <Action label={labels.review} onPress={() => onTrain('review')} colors={colors} />
        <Action label={labels.edit} onPress={onEdit} colors={colors} />
        <Action label={labels.variant} onPress={onCreateVariant} colors={colors} />
      </View>
    </ScrollView>
  );
}

function Action({
  label,
  onPress,
  colors,
  primary,
}: {
  label: string;
  onPress: () => void;
  colors: ReturnType<typeof useColors>;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.action,
        {
          backgroundColor: primary ? colors.primary : colors.card,
          borderColor: colors.border,
          borderWidth: primary ? 0 : 1,
        },
      ]}
    >
      <Text
        style={{
          color: primary ? colors.primaryForeground : colors.foreground,
          fontFamily: 'Inter_600SemiBold',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { maxHeight: 460, paddingHorizontal: 4 },
  navRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  navBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  boardWrap: { alignItems: 'center', marginBottom: 8 },
  title: { fontSize: 16, fontFamily: 'Inter_600SemiBold', marginBottom: 6 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 4,
  },
  actions: { gap: 8, marginTop: 12, marginBottom: 16 },
  action: {
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
