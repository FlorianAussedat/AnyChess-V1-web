import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Line, Path } from 'react-native-svg';
import {
  Gesture,
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import {
  applyActiveFlagsToLayout,
  boundedCameraOffset,
  buildOpeningTreeNodeStats,
  cameraForVisible,
  cameraForNavigation,
  fitScaleForVisible,
  layoutBounds,
  layoutVisibleTree,
  OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT,
  OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT,
  selectViewportLaidOutNodes,
  type OpeningTreeExplorationMode,
  type OpeningTreeForest,
  type OpeningTreeLaidOutNode,
  type OpeningTreeNodeId,
  type TreeKnowledgeVisual,
} from '@/lib/openingTree';
import type { OpeningAdaptiveMasteryState } from '@/lib/openingRevision';
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import { DesignTokens } from '@/constants/designTokens';
import { TreeKnowledgeSegments, TreeKnowledgeFill } from '@/components/openings/tree/TreeKnowledgeSegments';

/** Selection text on amber fill — Éclipse primaryForeground. */
const ACTIVE_TEXT = '#10141D';
const NODE_WIDTH = 104;
const NODE_HEIGHT = 64;
/** Defer sync layout off the first paint when the expanded set is large. */
const ASYNC_LAYOUT_NODE_HINT = 2500;
/**
 * Android native views / Skia often OOM or crash on multi-megapixel canvases.
 * Never mount a world container larger than this (viewport window only).
 */
const ANDROID_SAFE_WORLD_EDGE = 2048;
/** Soft overview: tiny shells, no text — structure only. */
const OVERVIEW_SCALE = 0.28;

type Props = {
  forest: OpeningTreeForest;
  expanded: ReadonlySet<OpeningTreeNodeId>;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  unevaluatedLabel: string;
  position: React.ReactNode;
  exploration?: OpeningTreeExplorationMode;
  /** Lot 07 — optional fill color per node (difficulty / uniform knowledge). */
  nodeColors?: ReadonlyMap<OpeningTreeNodeId, string>;
  /** Lot 07 — knowledge segments for mixed branches. */
  knowledgeVisuals?: ReadonlyMap<OpeningTreeNodeId, TreeKnowledgeVisual>;
  /** Lot 07 — nodes with PGN comments (discrete marker). */
  commentNodeIds?: ReadonlySet<OpeningTreeNodeId>;
  /**
   * Lot 13C bis — optional captions (e.g. first-try % in difficulty mode).
   * When set, replaces mastery averageScore labels (which mislead in difficulty).
   */
  nodeCaptions?: ReadonlyMap<OpeningTreeNodeId, string>;
  /** When true, never show mastery averageScore under nodes. */
  hideMasteryCaptions?: boolean;
  labels: {
    fit: string;
    recenter: string;
    fullscreen: string;
    exitFullscreen: string;
    zoomIn: string;
    zoomOut: string;
    position: string;
    root: string;
    folded: (count: number) => string;
    acquiredOfTotal?: (acquired: number, total: number) => string;
  };
};

export function OpeningTreeGraphic({
  forest,
  expanded,
  selectedId,
  onSelect,
  masteryStates,
  mode,
  unevaluatedLabel,
  labels,
  position,
  exploration = 'branch',
  nodeColors,
  knowledgeVisuals,
  commentNodeIds,
  nodeCaptions,
  hideMasteryCaptions = false,
}: Props) {
  const colors = useColors();
  const [fullscreen, setFullscreen] = useState(false);
  const [showPosition, setShowPosition] = useState(false);
  const [baseLayout, setBaseLayout] = useState<OpeningTreeLaidOutNode[] | null>(
    null,
  );
  const [layoutBusy, setLayoutBusy] = useState(false);
  const layoutGen = useRef(0);

  // Coordinates depend on forest + expansion only — never on selection.
  // Large global layouts run off the first paint so the JS thread stays responsive.
  useEffect(() => {
    const gen = ++layoutGen.current;
    const nodeHint = expanded.size;
    const run = () => {
      if (layoutGen.current !== gen) return;
      const next = layoutVisibleTree(forest, expanded, null);
      if (layoutGen.current !== gen) return;
      setBaseLayout(next);
      setLayoutBusy(false);
    };
    if (exploration === 'global' && nodeHint >= ASYNC_LAYOUT_NODE_HINT) {
      setLayoutBusy(true);
      setBaseLayout(null);
      const handle = setTimeout(run, 0);
      return () => {
        clearTimeout(handle);
      };
    }
    setLayoutBusy(false);
    run();
    return undefined;
  }, [exploration, expanded, forest]);

  const nodes = useMemo(
    () =>
      baseLayout
        ? applyActiveFlagsToLayout(baseLayout, forest, selectedId)
        : [],
    [baseLayout, forest, selectedId],
  );
  const bounds = useMemo(() => layoutBounds(nodes), [nodes]);
  const close = () => {
    setShowPosition(false);
    setFullscreen(false);
  };

  if (layoutBusy || !baseLayout) {
    return (
      <View
        style={[styles.wrap, styles.layoutBusy]}
        testID="opening-tree-graphic"
      >
        <ActivityIndicator color={colors.primary} testID="tree-layout-loading" />
      </View>
    );
  }

  return (
    <View style={styles.wrap} testID="opening-tree-graphic">
      <TreeCanvas
        nodes={nodes}
        bounds={bounds}
        forest={forest}
        masteryStates={masteryStates}
        mode={mode}
        unevaluatedLabel={unevaluatedLabel}
        labels={labels}
        onSelect={onSelect}
        selectedId={selectedId}
        exploration={exploration}
        nodeColors={nodeColors}
        knowledgeVisuals={knowledgeVisuals}
        commentNodeIds={commentNodeIds}
        nodeCaptions={nodeCaptions}
        hideMasteryCaptions={hideMasteryCaptions}
        controls={
          <Tool
            label={labels.fullscreen}
            testID="tree-fullscreen"
            onPress={() => setFullscreen(true)}
          />
        }
      />
      <Modal
        visible={fullscreen}
        transparent
        animationType="slide"
        onRequestClose={close}
      >
        {fullscreen ? (
          <GestureHandlerRootView
            style={[styles.wrap, { backgroundColor: colors.background }]}
          >
            <SafeAreaView
              style={[styles.fullRoot, { backgroundColor: colors.background }]}
              testID="opening-tree-graphic-fullscreen"
            >
              <TreeCanvas
                nodes={nodes}
                bounds={bounds}
                forest={forest}
                masteryStates={masteryStates}
                mode={mode}
                unevaluatedLabel={unevaluatedLabel}
                labels={labels}
                onSelect={onSelect}
                selectedId={selectedId}
                exploration={exploration}
                nodeColors={nodeColors}
                knowledgeVisuals={knowledgeVisuals}
                commentNodeIds={commentNodeIds}
                controls={
                  <>
                    <Tool
                      label={labels.position}
                      testID="tree-fullscreen-position"
                      onPress={() => setShowPosition(!showPosition)}
                    />
                    <Tool
                      label={labels.exitFullscreen}
                      testID="tree-fullscreen-exit"
                      onPress={close}
                    />
                  </>
                }
              />
              {showPosition ? (
                <View style={styles.position}>{position}</View>
              ) : null}
            </SafeAreaView>
          </GestureHandlerRootView>
        ) : null}
      </Modal>
    </View>
  );
}

function TreeCanvas({
  nodes,
  bounds,
  forest,
  masteryStates,
  mode,
  unevaluatedLabel,
  labels,
  onSelect,
  selectedId,
  exploration,
  nodeColors,
  knowledgeVisuals,
  commentNodeIds,
  nodeCaptions,
  hideMasteryCaptions,
  controls,
}: {
  nodes: OpeningTreeLaidOutNode[];
  bounds: ReturnType<typeof layoutBounds>;
  forest: OpeningTreeForest;
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  mode: OpeningExerciseModeId;
  unevaluatedLabel: string;
  labels: Props['labels'];
  onSelect: Props['onSelect'];
  selectedId: OpeningTreeNodeId | null;
  exploration: OpeningTreeExplorationMode;
  nodeColors?: ReadonlyMap<OpeningTreeNodeId, string>;
  nodeCaptions?: ReadonlyMap<OpeningTreeNodeId, string>;
  hideMasteryCaptions?: boolean;
  knowledgeVisuals?: ReadonlyMap<OpeningTreeNodeId, TreeKnowledgeVisual>;
  commentNodeIds?: ReadonlySet<OpeningTreeNodeId>;
  controls: React.ReactNode;
}) {
  const colors = useColors();
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const [camSnap, setCamSnap] = useState({ x: 0, y: 0, scale: 1 });
  const scale = useSharedValue(1);
  const readingScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const camPublishTick = useSharedValue(0);
  /** World-window origin so the Animated.View never spans the full forest. */
  const winLeft = useSharedValue(0);
  const winTop = useSharedValue(0);
  const { w, h } = viewport;
  const { width, height, minX, minY } = bounds;
  const fitFloor = fitScaleForVisible(bounds, w, h);
  const minimum =
    exploration === 'global'
      ? Math.min(0.12, fitFloor)
      : Math.min(0.55, fitFloor);
  const active = nodes.find((node) => node.isActive);
  const publishCam = useCallback((nx: number, ny: number, ns: number) => {
    setCamSnap((prev) =>
      prev.x === nx && prev.y === ny && prev.scale === ns
        ? prev
        : { x: nx, y: ny, scale: ns },
    );
  }, []);
  const applyCamera = (next: ReturnType<typeof cameraForVisible>) => {
    scale.value = withTiming(next.scale, { duration: 140 });
    x.value = withTiming(next.x, { duration: 140 });
    y.value = withTiming(next.y, { duration: 140 });
    publishCam(next.x, next.y, next.scale);
  };
  const recenter = () =>
    applyCamera(cameraForVisible(bounds, viewport, active, scale.value));
  const zoom = (factor: number) => {
    const next = Math.max(minimum, Math.min(3, scale.value * factor));
    readingScale.value = next;
    applyCamera(cameraForVisible(bounds, viewport, active, next));
  };

  useEffect(() => {
    if (!w || !h) return;
    applyCamera(
      cameraForNavigation(
        bounds,
        viewport,
        active,
        nodes.filter((node) => node.isContinuation || node.isAlternative),
        readingScale.value,
        { width: NODE_WIDTH, height: NODE_HEIGHT },
      ),
    );
    // Reposition only on selection, layout or viewport changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, bounds.width, bounds.height, w, h, exploration]);

  const pan = Gesture.Pan()
    .maxPointers(1)
    .minDistance(8)
    .onChange((event) => {
      x.value = boundedCameraOffset(
        x.value + event.changeX,
        w,
        width * scale.value,
      );
      y.value = boundedCameraOffset(
        y.value + event.changeY,
        h,
        height * scale.value,
      );
      // Throttle cull updates during pan to avoid empty zones without flooding JS.
      camPublishTick.value += 1;
      if (camPublishTick.value % 4 === 0) {
        runOnJS(publishCam)(x.value, y.value, scale.value);
      }
    })
    .onEnd(() => {
      runOnJS(publishCam)(x.value, y.value, scale.value);
    });
  const pinch = Gesture.Pinch()
    .onStart((event) => {
      startScale.value = scale.value;
      focalX.value = (event.focalX - x.value) / scale.value;
      focalY.value = (event.focalY - y.value) / scale.value;
    })
    .onUpdate((event) => {
      if (!w || !h) return;
      const next = Math.max(
        minimum,
        Math.min(3, startScale.value * event.scale),
      );
      x.value = boundedCameraOffset(
        event.focalX - focalX.value * next,
        w,
        width * next,
      );
      y.value = boundedCameraOffset(
        event.focalY - focalY.value * next,
        h,
        height * next,
      );
      scale.value = next;
      readingScale.value = next;
      camPublishTick.value += 1;
      if (camPublishTick.value % 3 === 0) {
        runOnJS(publishCam)(x.value, y.value, next);
      }
    })
    .onEnd(() => {
      runOnJS(publishCam)(x.value, y.value, scale.value);
    });
  // Compensate window origin so screen positions stay camera-correct:
  // (local + win) * scale + cam = world * scale + cam  ⇒  translate += win * scale
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: x.value + winLeft.value * scale.value,
      },
      {
        translateY: y.value + winTop.value * scale.value,
      },
      { scale: scale.value },
    ],
  }));

  const overviewMode =
    exploration === 'global' && (camSnap.scale || 1) < OVERVIEW_SCALE;
  const softLimit = overviewMode
    ? OPENING_TREE_GLOBAL_OVERVIEW_SOFT_NODE_LIMIT
    : OPENING_TREE_GLOBAL_SOFT_NODE_LIMIT;

  const visibleNodes = useMemo(() => {
    // Branch mode with a modest tree: keep all shells.
    if (exploration !== 'global' && nodes.length <= softLimit) {
      return nodes;
    }
    return selectViewportLaidOutNodes(nodes, {
      cameraX: camSnap.x,
      cameraY: camSnap.y,
      scale: camSnap.scale || 1,
      viewportW: w || 360,
      viewportH: h || 640,
      minX,
      minY,
      selectedId,
      softLimit,
      // Wider margin while panning so shells stay ahead of the camera.
      margin: overviewMode ? 420 : 280,
    });
  }, [
    camSnap.scale,
    camSnap.x,
    camSnap.y,
    exploration,
    h,
    minX,
    minY,
    nodes,
    overviewMode,
    selectedId,
    softLimit,
    w,
  ]);

  const byId = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );

  const simplifyChrome =
    exploration === 'global' && (camSnap.scale < 0.35 || overviewMode);

  // Skip mastery aggregation while zoomed out — it was O(visible) on every cam tick.
  // Difficulty mode must not show mastery averageScore (misleading vs color bands).
  const masteryByNode = useMemo(() => {
    const map = new Map<OpeningTreeNodeId, string>();
    if (hideMasteryCaptions || nodeCaptions) {
      return map;
    }
    if (
      simplifyChrome ||
      (exploration === 'global' && visibleNodes.length > 200)
    ) {
      return map;
    }
    for (const layout of visibleNodes) {
      const node = forest.nodes.get(layout.id);
      if (!node) continue;
      const stats = buildOpeningTreeNodeStats({
        forest,
        node,
        masteryStates,
        mode,
      });
      map.set(
        layout.id,
        stats.averageScore == null
          ? unevaluatedLabel
          : `${stats.averageScore}%`,
      );
    }
    return map;
  }, [
    exploration,
    forest,
    hideMasteryCaptions,
    masteryStates,
    mode,
    nodeCaptions,
    simplifyChrome,
    unevaluatedLabel,
    visibleNodes,
  ]);

  /**
   * Viewport-local world window. Never allocate an Animated.View the size of
   * the full forest — that OOM/crashes Android even when children are culled.
   */
  const worldWindow = useMemo(() => {
    const scale = Math.max(0.001, camSnap.scale || 1);
    const vw = w || 360;
    const vh = h || 640;
    const margin = overviewMode ? 480 : 320;
    const left = (-camSnap.x) / scale - margin;
    const top = (-camSnap.y) / scale - margin;
    const right = left + vw / scale + margin * 2;
    const bottom = top + vh / scale + margin * 2;
    const clippedLeft = Math.max(0, Math.min(width, left));
    const clippedTop = Math.max(0, Math.min(height, top));
    const clippedRight = Math.max(clippedLeft, Math.min(width, right));
    const clippedBottom = Math.max(clippedTop, Math.min(height, bottom));
    const rawW = Math.max(1, clippedRight - clippedLeft);
    const rawH = Math.max(1, clippedBottom - clippedTop);
    // Cap native surface; prefer keeping the camera center when clipping.
    const wCap = Math.min(ANDROID_SAFE_WORLD_EDGE, rawW);
    const hCap = Math.min(ANDROID_SAFE_WORLD_EDGE, rawH);
    const centerX = (clippedLeft + clippedRight) / 2;
    const centerY = (clippedTop + clippedBottom) / 2;
    return {
      left: Math.max(0, centerX - wCap / 2),
      top: Math.max(0, centerY - hCap / 2),
      w: wCap,
      h: hCap,
    };
  }, [
    camSnap.scale,
    camSnap.x,
    camSnap.y,
    height,
    overviewMode,
    w,
    width,
    h,
  ]);

  useEffect(() => {
    winLeft.value = worldWindow.left;
    winTop.value = worldWindow.top;
  }, [winLeft, winTop, worldWindow.left, worldWindow.top]);

  return (
    <>
      <View style={styles.toolbar}>
        <Tool
          label="−"
          accessibilityLabel={labels.zoomOut}
          testID="tree-zoom-out"
          onPress={() => zoom(1 / 1.2)}
        />
        <Tool
          label="+"
          accessibilityLabel={labels.zoomIn}
          testID="tree-zoom-in"
          onPress={() => zoom(1.2)}
        />
        <Tool
          label="◎"
          accessibilityLabel={labels.recenter}
          testID="tree-recenter"
          onPress={recenter}
        />
        <Tool
          label={labels.fit}
          testID="tree-fit"
          onPress={() => applyCamera(cameraForVisible(bounds, viewport))}
        />
        {controls}
      </View>
      <GestureDetector gesture={Gesture.Simultaneous(pan, pinch)}>
        <View
          collapsable={false}
          style={[styles.canvas, { backgroundColor: colors.background }]}
          onLayout={({ nativeEvent: { layout } }) =>
            setViewport((prev) =>
              prev.w === layout.width && prev.h === layout.height
                ? prev
                : { w: layout.width, h: layout.height },
            )
          }
          testID="opening-tree-graphic-canvas"
        >
          <Animated.View
            style={[
              styles.world,
              {
                width: worldWindow.w,
                height: worldWindow.h,
                transformOrigin: 'top left',
              },
              animatedStyle,
            ]}
          >
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Svg width={worldWindow.w} height={worldWindow.h}>
                {visibleNodes.map((node) => {
                  const parent = node.parentId
                    ? byId.get(node.parentId)
                    : undefined;
                  if (!parent) return null;
                  const x1 = parent.x - minX - worldWindow.left;
                  const y1 = parent.y - minY - worldWindow.top;
                  const x2 = node.x - minX - worldWindow.left;
                  const y2 = node.y - minY - worldWindow.top;
                  if (
                    (x1 < 0 && x2 < 0) ||
                    (y1 < 0 && y2 < 0) ||
                    (x1 > worldWindow.w && x2 > worldWindow.w) ||
                    (y1 > worldWindow.h && y2 > worldWindow.h)
                  ) {
                    return null;
                  }
                  const onPath = node.onActivePath && parent.onActivePath;
                  return (
                    <Line
                      key={node.id}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={
                        onPath
                          ? colors.primary
                          : node.isContinuation
                            ? colors.primary
                            : colors.mutedForeground
                      }
                      opacity={onPath || node.isContinuation ? 1 : 0.62}
                      strokeWidth={
                        overviewMode ? 1 : simplifyChrome ? 1 : onPath ? 4 : 2
                      }
                    />
                  );
                })}
              </Svg>
            </View>
            {visibleNodes.map((node) => {
              const label = node.movePrefix
                ? `${node.movePrefix} ${node.label}`
                : labels.root;
              const mastery =
                nodeCaptions?.get(node.id) ?? masteryByNode.get(node.id);
              const knowledge = knowledgeVisuals?.get(node.id);
              const tint =
                knowledge && !knowledge.mixed && !knowledge.unavailable
                  ? knowledge.color
                  : nodeColors?.get(node.id);
              const hasComment = commentNodeIds?.has(node.id) === true;
              const acquiredCaption =
                knowledge &&
                !knowledge.unavailable &&
                labels.acquiredOfTotal
                  ? labels.acquiredOfTotal(
                      knowledge.acquiredLabel.acquired,
                      knowledge.acquiredLabel.total,
                    )
                  : undefined;
              const localLeft =
                node.x - minX - worldWindow.left - (overviewMode ? 6 : NODE_WIDTH / 2);
              const localTop =
                node.y - minY - worldWindow.top - (overviewMode ? 6 : NODE_HEIGHT / 2);
              if (overviewMode) {
                return (
                  <Pressable
                    key={node.id}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    onPress={() => onSelect(node.id)}
                    testID={`tree-graph-node-${node.label}`}
                    style={[
                      styles.nodeOverview,
                      {
                        left: localLeft,
                        top: localTop,
                        backgroundColor: tint
                          ? tint
                          : node.isActive || node.onActivePath
                            ? colors.primary
                            : colors.mutedForeground,
                      },
                    ]}
                  />
                );
              }
              return (
                <Pressable
                  key={node.id}
                  accessibilityRole="button"
                  accessibilityLabel={
                    node.collapsedChildren
                      ? `${label}. ${labels.folded(node.collapsedChildren)}`
                      : label
                  }
                  accessibilityState={{ selected: node.isActive }}
                  onPress={() => onSelect(node.id)}
                  testID={`tree-graph-node-${node.label}`}
                  style={[
                    styles.node,
                    simplifyChrome ? styles.nodeLod : null,
                    {
                      left: localLeft,
                      top: localTop,
                      backgroundColor: tint
                        ? tint
                        : node.isActive
                          ? colors.primary
                          : knowledge
                            ? (colors.surfaceElevated ?? colors.secondary)
                            : colors.card,
                      borderColor: node.isActive
                        ? colors.primary
                        : node.onActivePath
                          ? colors.primary
                          : tint
                            ? tint
                            : node.isContinuation
                              ? colors.primary
                              : colors.border,
                      // Selection uses border only — never replace fill colors.
                      borderWidth: node.isActive || node.onActivePath ? 3 : 1,
                    },
                  ]}
                >
                  {!simplifyChrome ? <TreeKnowledgeFill visual={knowledge} /> : null}
                  {hasComment && !simplifyChrome ? (
                    <View
                      style={styles.commentDot}
                      pointerEvents="none"
                      testID={`tree-graph-comment-${node.label}`}
                    />
                  ) : null}
                  {node.collapsedChildren > 0 && !simplifyChrome ? (
                    <View
                      style={styles.foldedIcon}
                      pointerEvents="none"
                      accessible={false}
                    >
                      <Svg width={14} height={14} viewBox="0 0 14 14">
                        <Path
                          d="M7 2v4m-4 5V8l4-2 4 2v3"
                          fill="none"
                          stroke={colors.mutedForeground}
                          strokeWidth={1.5}
                          strokeLinecap="round"
                        />
                      </Svg>
                    </View>
                  ) : null}
                  {!simplifyChrome && node.movePrefix ? (
                    <Text
                      style={[
                        styles.moveNumber,
                        {
                          color:
                            node.isActive || tint || knowledge?.mixed
                              ? ACTIVE_TEXT
                              : colors.foreground,
                        },
                      ]}
                    >
                      {node.movePrefix}
                      {node.hasTranspose ? ' ↔' : ''}
                      {node.isEnding ? ' ▮' : ''}
                    </Text>
                  ) : null}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={[
                      styles.san,
                      simplifyChrome ? styles.sanLod : null,
                      {
                        color:
                          node.isActive || tint || knowledge?.mixed
                            ? ACTIVE_TEXT
                            : colors.foreground,
                      },
                    ]}
                  >
                    {node.movePrefix ? node.label : labels.root}
                  </Text>
                  {!simplifyChrome && knowledge ? (
                    <View style={styles.segmentSlot}>
                      <TreeKnowledgeSegments
                        visual={knowledge}
                        compact
                        caption={
                          node.isActive ? undefined : acquiredCaption
                        }
                      />
                    </View>
                  ) : !simplifyChrome && mastery ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.mastery,
                        {
                          color: node.isActive || tint
                            ? ACTIVE_TEXT
                            : colors.mutedForeground,
                        },
                      ]}
                      testID={`tree-graph-mastery-${node.label}`}
                    >
                      {mastery}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </Animated.View>
        </View>
      </GestureDetector>
    </>
  );
}

function Tool({
  label,
  accessibilityLabel,
  testID,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  testID: string;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={[styles.tool, { borderColor: colors.border }]}
      testID={testID}
      onPress={onPress}
    >
      <Text style={{ color: colors.foreground, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, minHeight: 0, gap: 6 },
  layoutBusy: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 180,
  },
  fullRoot: { flex: 1, paddingHorizontal: 12, gap: 8 },
  position: { alignItems: 'center', paddingBottom: 8 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tool: {
    minWidth: DesignTokens.minTouchTarget,
    minHeight: DesignTokens.minTouchTarget,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  canvas: { flex: 1, minHeight: 0, overflow: 'hidden', borderRadius: 8 },
  world: { position: 'absolute', left: 0, top: 0 },
  node: {
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    paddingHorizontal: 4,
  },
  nodeLod: {
    width: 56,
    height: 28,
    borderRadius: 6,
    paddingHorizontal: 2,
  },
  nodeOverview: {
    width: 12,
    height: 12,
    borderRadius: 6,
    position: 'absolute',
  },
  segmentSlot: { width: '92%', marginTop: 1 },
  foldedIcon: { position: 'absolute', top: 4, right: 5 },
  commentDot: {
    position: 'absolute',
    top: 5,
    left: 6,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#79A7DC', // masteryLearning comment marker
  },
  san: { fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  sanLod: { fontSize: 10 },
  moveNumber: { fontSize: 11, fontFamily: 'Inter_400Regular' },
  mastery: { fontSize: 10, fontFamily: 'Inter_500Medium', marginTop: 1 },
});
