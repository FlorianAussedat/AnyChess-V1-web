import { useRouter } from 'expo-router';
import { useTranslation } from '@/hooks/useTranslation';
/**
 * Contextual panel for the active openings-tree node.
 * Board stays compact and reachable; continuations are explicit SAN buttons.
 */
import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { ChessBoard } from '@/components/ChessBoard';
import { DesignTokens } from '@/constants/designTokens';
import { boardFromFen } from '@/lib/chessCulture';
import {
  buildOpeningTreeNodeStats,
  buildOpeningTreeNodeWeakPlies,
  linesForNode,
  openingTreeSansToNode,
  openingTreePathToRoot,
  type NodeMovePerformance,
  type OpeningTreeForest,
  type OpeningTreeNode,
  type OpeningTreeNodeId,
  type TreeNodeComment,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
} from '@/lib/openingStats';
import type { PedagogicalLineState } from '@/lib/openingPedagogy';

export function OpeningTreeNodeSheet({
  forest,
  node,
  masteryStates,
  pedagogicalStates,
  events,
  mode,
  boardFlipped,
  labels,
  comments,
  movePerformance,
  onTrain,
  onStudy,
  onCreateVariant,
  onEdit,
  onOpenCommentSource,
  onGotoNode,
  onGotoRoot,
}: {
  forest: OpeningTreeForest;
  node: OpeningTreeNode;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  pedagogicalStates?: Map<string, PedagogicalLineState>;
  events: readonly OpeningMoveAttemptEvent[];
  mode: OpeningExerciseModeId;
  boardFlipped: boolean;
  comments?: readonly TreeNodeComment[];
  movePerformance?: NodeMovePerformance | null;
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
    root: string;
    details: string;
    expandBoard: string;
    position: string;
    close: string;
    shortPrev: string;
    shortRoot: string;
    pickContinuation: string;
    comments?: string;
    commentBefore?: string;
    commentAfter?: string;
    openInEditor?: string;
    moveStats?: string;
    presentations?: string;
    firstTry?: string;
  };
  onTrain: (kind: 'play' | 'recite' | 'review') => void;
  onStudy: () => void;
  onCreateVariant: () => void;
  onEdit: () => void;
  onOpenCommentSource?: (comment: TreeNodeComment) => void;
  onGotoNode: (id: OpeningTreeNodeId) => void;
  onGotoRoot: () => void;
}) {
  const colors = useColors();
  const router = useRouter();
  const { language } = useTranslation();
  const exactLine = node.lineRevisions.length === 1 ? node.lineRevisions[0] : undefined;
  const [panel, setPanel] = useState<'board' | 'details' | null>(null);
  const close = () => setPanel(null);
  const { width, height } = useWindowDimensions();
  const insets = useAppSafeInsets();
  const boardSize = Math.max(
    1,
    Math.floor(
      Math.min(
        width - insets.left - insets.right - 24,
        height - insets.top - insets.bottom - 84,
        640,
      ),
    ),
  );
  const detailsOpen = panel === 'details';
  const stats = useMemo(
    () =>
      detailsOpen
        ? buildOpeningTreeNodeStats({
            forest,
            node,
            masteryStates,
            pedagogicalStates,
            mode,
          })
        : null,
    [detailsOpen, forest, masteryStates, pedagogicalStates, mode, node],
  );
  const lines = useMemo(
    () => (detailsOpen ? linesForNode(forest, node) : []),
    [detailsOpen, forest, node],
  );
  const sans = useMemo(
    () => openingTreeSansToNode(forest, node.id),
    [forest, node.id],
  );
  const weak = useMemo(
    () =>
      detailsOpen
        ? buildOpeningTreeNodeWeakPlies({
            forest,
            node,
            events,
            mode,
            limit: 8,
          })
        : [],
    [detailsOpen, events, forest, mode, node],
  );
  const moveLabel = node.san
    ? `${node.moveNumber}${node.playedBy === 'white' ? '.' : '...'}${node.san}`
    : labels.root;

  const rootId = openingTreePathToRoot(forest, node.id)[0]?.id;

  return (
    <View style={styles.sheet} testID="opening-tree-node-sheet">
      <View style={styles.positionRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labels.expandBoard}
          onPress={() => setPanel('board')}
          testID="tree-expand-board"
        >
          <View pointerEvents="none">
            <OpeningTreeBoard
              fen={node.fen}
              flipped={boardFlipped}
              size={128}
            />
          </View>
          <Text
            pointerEvents="none"
            style={[
              styles.expandIcon,
              {
                color: colors.foreground,
                backgroundColor: colors.background,
              },
            ]}
          >
            ⤢
          </Text>
        </Pressable>
        <View style={styles.summary}>
          <Text
            style={[styles.title, { color: colors.foreground }]}
            accessibilityLabel={`${labels.currentMove}: ${moveLabel}`}
            testID="tree-current-move"
          >
            {moveLabel}
          </Text>
          <View style={styles.navRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels.prev}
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
              <Text style={{ color: colors.foreground }}>
                {labels.shortPrev}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={labels.goRoot}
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
              <Text style={{ color: colors.foreground }}>
                {labels.shortRoot}
              </Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPanel('details')}
            style={[styles.navBtn, { borderColor: colors.border }]}
            testID="tree-open-details"
          >
            <Text style={{ color: colors.foreground }}>{labels.details}</Text>
          </Pressable>
        </View>
      </View>
      <Modal
        visible={panel !== null}
        transparent
        onRequestClose={close}
        animationType="none"
      >
        {panel ? (
          <SafeAreaView
            style={[
              styles.panel,
              {
                backgroundColor: colors.background,
                paddingTop: insets.contentTop,
                paddingBottom: insets.contentBottom,
              },
            ]}
            testID={
              panel === 'board' ? 'tree-enlarged-board' : 'tree-node-details'
            }
          >
            <View style={styles.panelHeader}>
              <Text
                style={[styles.title, { color: colors.foreground, flex: 1 }]}
              >
                {panel === 'board' ? labels.position : labels.details} ·{' '}
                {moveLabel}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={close}
                style={[styles.navBtn, { borderColor: colors.border }]}
                testID="tree-close-panel"
              >
                <Text style={{ color: colors.foreground }}>{labels.close}</Text>
              </Pressable>
            </View>
            {panel === 'board' ? (
              <View style={styles.largeBoard}>
                <OpeningTreeBoard
                  fen={node.fen}
                  flipped={boardFlipped}
                  size={boardSize}
                />
              </View>
            ) : (
              <ScrollView
                style={styles.panelScroll}
                contentContainerStyle={styles.panelContent}
              >
                <Text
                  style={[styles.section, { color: colors.mutedForeground }]}
                >
                  {labels.sequence}
                </Text>
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: 'Inter_400Regular',
                  }}
                >
                  {sans.length ? sans.join(' ') : '—'}
                </Text>
                {exactLine && <Pressable accessibilityRole="button" onPress={() => {
                  close();
                  router.push({ pathname: '/openings/score-line', params: {
                    fileId: exactLine.fileId, pathId: exactLine.pathId,
                  } });
                }}>
                  <Text style={{ color: colors.primary }}>{language === 'fr' ? 'Historique du score' : 'Score history'} ›</Text>
                </Pressable>}
                {stats ? (
                  <>
                    <Text
                      style={[
                        styles.section,
                        { color: colors.mutedForeground },
                      ]}
                    >
                      {labels.stats}
                    </Text>
                    <Text
                      style={{ color: colors.foreground, fontSize: 13 }}
                      testID="tree-node-sheet-mastery"
                    >
                      {labels.lines}: {stats.lineCount}
                      {' · '}
                      {labels.continuations}: {stats.continuationCount}
                      {stats.pedagogy
                        ? ` · ${Math.round(stats.pedagogy.acquiredPercent ?? 0)}% acq ${stats.pedagogy.acquired}/${stats.lineCount} · learn ${stats.pedagogy.learning} · consol ${stats.pedagogy.consolidate} · unwork ${stats.pedagogy.unworked}`
                        : ` · ${
                            stats.averageScore == null
                              ? labels.unevaluated
                              : `${stats.averageScore} %`
                          } · new ${stats.new} / frag ${stats.fragile} / learn ${stats.learning} / mast ${stats.mastered}`}
                      {' · '}
                      due {stats.due}
                    </Text>

                    {movePerformance &&
                    (movePerformance.presentations > 0 ||
                      movePerformance.firstTryDenominator > 0) ? (
                      <>
                        <Text
                          style={[
                            styles.section,
                            { color: colors.mutedForeground },
                          ]}
                        >
                          {labels.moveStats ?? labels.stats}
                        </Text>
                        <Text
                          style={{ color: colors.foreground, fontSize: 13 }}
                          testID="tree-node-sheet-move-perf"
                        >
                          {labels.presentations ?? 'Presentations'}:{' '}
                          {movePerformance.presentations}
                          {' · '}
                          {labels.firstTry ?? 'First try'}:{' '}
                          {movePerformance.firstTryDenominator > 0
                            ? `${movePerformance.firstTryDenominator - movePerformance.firstTryCorrect}/${movePerformance.firstTryDenominator}`
                            : (labels.unevaluated ?? 'n/d')}
                          {' · '}
                          err {movePerformance.presentationsWithError}
                          {' · '}
                          assist {movePerformance.presentationsWithAssist}
                          {' · '}
                          reveal {movePerformance.presentationsWithReveal}
                          {' · '}
                          {movePerformance.band}
                        </Text>
                      </>
                    ) : null}

                    <Text
                      style={[
                        styles.section,
                        { color: colors.mutedForeground },
                      ]}
                    >
                      {labels.weak}
                    </Text>
                    {weak.length === 0 ? (
                      <Text
                        style={{ color: colors.mutedForeground, fontSize: 13 }}
                      >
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

                {comments && comments.length > 0 ? (
                  <>
                    <Text
                      style={[
                        styles.section,
                        { color: colors.mutedForeground },
                      ]}
                    >
                      {labels.comments ?? 'Comments'}
                    </Text>
                    {comments.map((c) => (
                      <Pressable
                        key={c.compositeId}
                        accessibilityRole="button"
                        onPress={() => onOpenCommentSource?.(c)}
                        style={[
                          styles.commentCard,
                          { borderColor: colors.border },
                        ]}
                        testID={`tree-node-comment-${c.slot}-${c.ply}`}
                      >
                        <Text
                          style={{
                            color: colors.mutedForeground,
                            fontSize: 11,
                            marginBottom: 2,
                          }}
                        >
                          {c.slot === 'before'
                            ? (labels.commentBefore ?? 'Before')
                            : (labels.commentAfter ?? 'After')}
                          {' · '}
                          {c.displayName}
                          {' · '}
                          ply {c.ply}
                        </Text>
                        <Text
                          style={{ color: colors.foreground, fontSize: 13 }}
                        >
                          {c.text}
                        </Text>
                        {onOpenCommentSource ? (
                          <Text
                            style={{
                              color: colors.primary,
                              fontSize: 12,
                              marginTop: 4,
                            }}
                          >
                            {labels.openInEditor ?? 'Open in editor'}
                          </Text>
                        ) : null}
                      </Pressable>
                    ))}
                  </>
                ) : null}

                <Text
                  style={[styles.section, { color: colors.mutedForeground }]}
                >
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
                    <Text
                      style={[
                        styles.section,
                        { color: colors.mutedForeground },
                      ]}
                    >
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
                          onPress={() => {
                            close();
                            onGotoNode(id);
                          }}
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
                  <Action
                    label={labels.study}
                    onPress={() => {
                      close();
                      onStudy();
                    }}
                    colors={colors}
                  />
                  <Action
                    label={labels.play}
                    onPress={() => {
                      close();
                      onTrain('play');
                    }}
                    colors={colors}
                    primary
                  />
                  <Action
                    label={labels.recite}
                    onPress={() => {
                      close();
                      onTrain('recite');
                    }}
                    colors={colors}
                    primary
                  />
                  <Action
                    label={labels.review}
                    onPress={() => {
                      close();
                      onTrain('review');
                    }}
                    colors={colors}
                  />
                  <Action
                    label={labels.edit}
                    onPress={() => {
                      close();
                      onEdit();
                    }}
                    colors={colors}
                  />
                  <Action
                    label={labels.variant}
                    onPress={() => {
                      close();
                      onCreateVariant();
                    }}
                    colors={colors}
                  />
                </View>
              </ScrollView>
            )}
          </SafeAreaView>
        ) : null}
      </Modal>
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
  positionRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  summary: { flex: 1, gap: 4 },
  navRow: { flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  expandIcon: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  panel: { flex: 1 },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 8,
  },
  panelScroll: { flex: 1 },
  panelContent: { paddingHorizontal: 12, paddingBottom: 12 },
  largeBoard: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  navBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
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
  commentCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginBottom: 6,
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
