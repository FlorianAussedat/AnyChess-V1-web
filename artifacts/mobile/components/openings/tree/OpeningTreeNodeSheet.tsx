/**
 * Contextual panel for the active openings-tree node.
 * Board stays compact and reachable; continuations are explicit SAN buttons.
 */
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
  openingTreePathToRoot,
  type OpeningTreeForest,
  type OpeningTreeNode,
  type OpeningTreeNodeId,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
} from '@/lib/openingStats';

export function OpeningTreeNodeSheet({
  forest,
  node,
  masteryStates,
  events,
  mode,
  boardFlipped,
  showStats,
  labels,
  onTrain,
  onStudy,
  onCreateVariant,
  onEdit,
  onGotoNode,
  onGotoRoot,
}: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  events: readonly OpeningMoveAttemptEvent[];
  mode: OpeningExerciseModeId;
  boardFlipped: boolean;
  showStats: boolean;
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
    goRoot: string;
    currentMove: string;
    pickContinuation: string;
  };
  onTrain: (kind: 'play' | 'recite' | 'review') => void;
  onStudy: () => void;
  onCreateVariant: () => void;
  onEdit: () => void;
  onGotoNode: (id: OpeningTreeNodeId) => void;
  onGotoRoot: () => void;
}) {
  const colors = useColors();
  const stats = useMemo(
    () =>
      showStats
        ? buildOpeningTreeNodeStats({
            forest,
            node,
            masteryStates,
            mode,
          })
        : null,
    [forest, masteryStates, mode, node, showStats],
  );
  const lines = useMemo(() => linesForNode(forest, node), [forest, node]);
  const sans = useMemo(
    () => openingTreeSansToNode(forest, node.id),
    [forest, node.id],
  );
  const weak = useMemo(
    () =>
      showStats
        ? buildOpeningTreeNodeWeakPlies({
            forest,
            node,
            events,
            mode,
            limit: 8,
          })
        : [],
    [events, forest, mode, node, showStats],
  );
  const moveLabel = node.san
    ? `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}`
    : '●';

  const rootId = openingTreePathToRoot(forest, node.id)[0]?.id;

  return (
    <View style={styles.sheet} testID="opening-tree-node-sheet">
      <View style={styles.positionRow}>
        <OpeningTreeBoard fen={node.fen} flipped={boardFlipped} size={144} />
        <ScrollView style={styles.details} nestedScrollEnabled>
          <View style={styles.navRow}>
            <Pressable
              disabled={!node.parentId}
              onPress={() => node.parentId && onGotoNode(node.parentId)}
              style={[
                styles.navBtn,
                {
                  borderColor: colors.border,
                  opacity: node.parentId ? 1 : 0.4,
                },
              ]}
              testID="tree-node-prev"
            >
              <Text style={{ color: colors.foreground }}>{labels.prev}</Text>
            </Pressable>
            <Pressable
              disabled={!rootId || node.id === rootId}
              onPress={onGotoRoot}
              style={[
                styles.navBtn,
                {
                  borderColor: colors.border,
                  opacity: rootId && node.id !== rootId ? 1 : 0.4,
                },
              ]}
              testID="tree-node-root"
            >
              <Text style={{ color: colors.foreground }}>{labels.goRoot}</Text>
            </Pressable>
          </View>

          <Text
            style={[styles.title, { color: colors.foreground }]}
            accessibilityLabel={labels.currentMove}
          >
            {moveLabel}
          </Text>
          <Text
            style={{ color: colors.foreground, fontFamily: 'Inter_400Regular' }}
          >
            {sans.length ? sans.join(' ') : '—'}
          </Text>
          {showStats && stats ? (
            <>
              <Text style={[styles.section, { color: colors.mutedForeground }]}>
                {labels.stats}
              </Text>
              <Text style={{ color: colors.foreground, fontSize: 13 }}>
                {labels.lines}: {stats.lineCount}
                {' · '}
                {labels.continuations}: {stats.continuationCount}
                {' · '}
                {stats.averageScore == null
                  ? labels.unevaluated
                  : `${stats.averageScore} %`}
                {' · '}
                new {stats.new} / frag {stats.fragile} / learn {stats.learning}{' '}
                / mast {stats.mastered}
                {' · '}
                due {stats.due}
              </Text>

              <Text style={[styles.section, { color: colors.mutedForeground }]}>
                {labels.weak}
              </Text>
              {weak.length === 0 ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  —
                </Text>
              ) : (
                weak.map((w) => (
                  <Text
                    key={`${w.lineKey}:${w.plyIndex}:${w.expectedSan}`}
                    style={{ color: colors.foreground, fontSize: 13 }}
                  >
                    {w.expectedSan ?? '?'} · ply {w.plyIndex} · frag{' '}
                    {Math.round(w.fragility * 100)}%
                  </Text>
                ))
              )}
            </>
          ) : null}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {labels.lines}
          </Text>
          {lines.slice(0, 12).map((l) => (
            <Text
              key={`${l.fileId}:${l.pathId}`}
              style={{ color: colors.foreground, fontSize: 13 }}
            >
              {l.displayName} · {l.folderName}
            </Text>
          ))}

          {node.transpositionNodeIds.length > 0 ? (
            <>
              <Text style={[styles.section, { color: colors.mutedForeground }]}>
                {labels.transpositions}
              </Text>
              {node.transpositionNodeIds.map((id) => {
                const other = forest.nodes.get(id);
                if (!other) return null;
                return (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    style={styles.navBtn}
                    onPress={() => onGotoNode(id)}
                    testID={`tree-transpose-${id}`}
                  >
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontFamily: 'Inter_500Medium',
                      }}
                    >
                      {labels.gotoPath}:{' '}
                      {openingTreeSansToNode(forest, id).join(' ') || '●'}
                    </Text>
                  </Pressable>
                );
              })}
            </>
          ) : null}

          <View style={styles.actions}>
            <Action label={labels.study} onPress={onStudy} colors={colors} />
            <Action
              label={labels.play}
              onPress={() => onTrain('play')}
              colors={colors}
              primary
            />
            <Action
              label={labels.recite}
              onPress={() => onTrain('recite')}
              colors={colors}
              primary
            />
            <Action
              label={labels.review}
              onPress={() => onTrain('review')}
              colors={colors}
            />
            <Action label={labels.edit} onPress={onEdit} colors={colors} />
            <Action
              label={labels.variant}
              onPress={onCreateVariant}
              colors={colors}
            />
          </View>
        </ScrollView>
      </View>
      <Text style={[styles.section, { color: colors.mutedForeground }]}>
        {labels.continuations}
      </Text>
      {node.childIds.length === 0 ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>—</Text>
      ) : (
        <>
          {node.childIds.length > 1 ? (
            <Text
              style={{
                color: colors.mutedForeground,
                fontSize: 12,
                marginBottom: 6,
              }}
              testID="tree-multi-continuation-hint"
            >
              {labels.pickContinuation}
            </Text>
          ) : null}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator
            contentContainerStyle={styles.contRow}
          >
            {node.childIds.map((id) => {
              const child = forest.nodes.get(id);
              if (!child?.san) return null;
              const sanLabel = `${child.moveNumber}${child.playedBy === 'white' ? '.' : '...'}${child.san}`;
              return (
                <Pressable
                  key={id}
                  onPress={() => onGotoNode(id)}
                  style={[
                    styles.contBtn,
                    {
                      borderColor: colors.primary,
                      backgroundColor: colors.card,
                    },
                  ]}
                  testID={`tree-cont-${child.san}`}
                >
                  <Text
                    style={{
                      color: colors.primary,
                      fontFamily: 'Inter_600SemiBold',
                    }}
                  >
                    {sanLabel}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      )}
    </View>
  );
}

export function OpeningTreeBoard({
  fen,
  flipped,
  size,
}: {
  fen: string;
  flipped: boolean;
  size: number;
}) {
  const board = useMemo(() => {
    try {
      return boardFromFen(fen);
    } catch {
      return null;
    }
  }, [fen]);
  return board ? (
    <ChessBoard board={board} lastMove={null} isFlipped={flipped} size={size} />
  ) : null;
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
  sheet: { paddingHorizontal: 4, flexShrink: 0 },
  positionRow: { height: 144, flexDirection: 'row', gap: 8 },
  details: { flex: 1 },
  navRow: { flexDirection: 'row', gap: 8, marginBottom: 8, flexWrap: 'wrap' },
  navBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  title: { fontSize: 16, fontFamily: 'Inter_600SemiBold', marginBottom: 6 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginTop: 10,
    marginBottom: 4,
  },
  contRow: { flexDirection: 'row', gap: 8 },
  contBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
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
