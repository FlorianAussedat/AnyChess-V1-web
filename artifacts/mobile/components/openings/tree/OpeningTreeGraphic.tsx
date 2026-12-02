/**
 * Vertical branched SVG openings tree.
 * Expansion is controlled by the parent (active-path sync) — this view never
 * keeps a divergent local expanded set that can desync from the board.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import {
  fitScaleForVisible,
  layoutBounds,
  layoutVisibleTree,
  translateToCenterNode,
  type OpeningTreeForest,
  type OpeningTreeNodeId,
} from '@/lib/openingTree';
import { DesignTokens } from '@/constants/designTokens';

const ACTIVE_ORANGE = '#E67A2E';
const ALT_BLUE = '#5B7C99';
const CONT_BLUE = '#3D8BDB';

export function OpeningTreeGraphic({
  forest,
  expanded,
  selectedId,
  onSelect,
  labels,
}: {
  forest: OpeningTreeForest;
  expanded: ReadonlySet<OpeningTreeNodeId>;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
  labels: {
    fit: string;
    recenter: string;
    fullscreen: string;
    exitFullscreen: string;
    zoomIn: string;
    zoomOut: string;
  };
}) {
  const colors = useColors();
  const { width: winW, height: winH } = useWindowDimensions();
  const [scale, setScale] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [viewport, setViewport] = useState({ w: 360, h: 280 });

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const panOriginX = useSharedValue(0);
  const panOriginY = useSharedValue(0);
  const pinchOrigin = useSharedValue(1);

  const nodes = useMemo(
    () => layoutVisibleTree(forest, expanded, selectedId),
    [expanded, forest, selectedId],
  );
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const bounds = useMemo(() => layoutBounds(nodes), [nodes]);

  const applyScale = (next: number) => {
    setScale(Math.min(2.8, Math.max(0.45, next)));
  };

  const recenter = (nextScale = scale) => {
    const t = translateToCenterNode(
      nodes,
      selectedId,
      viewport.w,
      viewport.h,
      nextScale,
    );
    translateX.value = t.x;
    translateY.value = t.y;
  };

  const fitVisible = () => {
    const next = fitScaleForVisible(bounds, viewport.w, viewport.h);
    applyScale(next);
    const t = translateToCenterNode(nodes, selectedId, viewport.w, viewport.h, next);
    translateX.value = t.x;
    translateY.value = t.y;
  };

  // Recentre when the active node changes (navigation), without rebuilding forest.
  useEffect(() => {
    recenter(scale);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on selection / layout changes
  }, [selectedId, nodes, viewport.w, viewport.h]);

  const pan = Gesture.Pan()
    .onBegin(() => {
      panOriginX.value = translateX.value;
      panOriginY.value = translateY.value;
    })
    .onUpdate((e) => {
      translateX.value = panOriginX.value + e.translationX;
      translateY.value = panOriginY.value + e.translationY;
    });

  const pinch = Gesture.Pinch()
    .onBegin(() => {
      pinchOrigin.value = scale;
    })
    .onUpdate((e) => {
      runOnJS(applyScale)(pinchOrigin.value * e.scale);
    });

  const gestures = Gesture.Simultaneous(pan, pinch);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
    ],
  }));

  const strokeFor = (n: (typeof nodes)[number], parentOnPath: boolean) => {
    if (n.onActivePath && parentOnPath) return ACTIVE_ORANGE;
    if (n.isContinuation) return CONT_BLUE;
    if (n.isAlternative) return ALT_BLUE;
    return colors.border;
  };

  const fillFor = (n: (typeof nodes)[number]) => {
    if (n.isActive) return ACTIVE_ORANGE;
    if (n.onActivePath) return colors.card;
    return colors.card;
  };

  const strokeNode = (n: (typeof nodes)[number]) => {
    if (n.isActive || n.onActivePath) return ACTIVE_ORANGE;
    if (n.isContinuation) return CONT_BLUE;
    if (n.isAlternative) return ALT_BLUE;
    if (n.hasTranspose) return colors.mutedForeground;
    return colors.border;
  };

  const renderCanvas = (vpH: number) => (
    <View
      style={[styles.canvas, { height: vpH, backgroundColor: colors.background }]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setViewport({ w: Math.max(1, width), h: Math.max(1, height) });
      }}
      testID="opening-tree-graphic-canvas"
    >
      <GestureDetector gesture={gestures}>
        <Animated.View
          style={[
            {
              width: bounds.width * scale + 80,
              height: bounds.height * scale + 80,
            },
            animatedStyle,
          ]}
        >
          <Svg width={bounds.width * scale + 80} height={bounds.height * scale + 80}>
            {nodes.map((n) => {
              if (!n.parentId) return null;
              const p = byId.get(n.parentId);
              if (!p) return null;
              return (
                <Line
                  key={`e-${n.id}`}
                  x1={(p.x - bounds.minX) * scale}
                  y1={(p.y - bounds.minY) * scale}
                  x2={(n.x - bounds.minX) * scale}
                  y2={(n.y - bounds.minY) * scale}
                  stroke={strokeFor(n, p.onActivePath)}
                  strokeWidth={n.onActivePath && p.onActivePath ? 2.8 : 1.3}
                />
              );
            })}
            {nodes.map((n) => {
              const cx = (n.x - bounds.minX) * scale;
              const cy = (n.y - bounds.minY) * scale;
              const r = 15 * scale;
              return (
                <React.Fragment key={n.id}>
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={fillFor(n)}
                    stroke={strokeNode(n)}
                    strokeWidth={n.isEnding ? 2.8 : n.isActive ? 2.4 : 1.5}
                    strokeDasharray={n.hasTranspose ? '3 2' : undefined}
                    onPress={() => onSelect(n.id)}
                    testID={`tree-graph-node-${n.label}`}
                  />
                  <SvgText
                    x={cx}
                    y={cy + 4 * scale}
                    fill={n.isActive ? '#FFFFFF' : colors.foreground}
                    fontSize={Math.max(9, 11 * scale)}
                    fontWeight="600"
                    textAnchor="middle"
                    onPress={() => onSelect(n.id)}
                  >
                    {n.label}
                  </SvgText>
                  {n.isEnding || n.collapsedChildren > 0 ? (
                    <SvgText
                      x={cx}
                      y={cy + 22 * scale}
                      fill={colors.mutedForeground}
                      fontSize={Math.max(8, 9 * scale)}
                      textAnchor="middle"
                    >
                      {n.isEnding ? '▮' : `+${n.collapsedChildren}`}
                    </SvgText>
                  ) : null}
                </React.Fragment>
              );
            })}
          </Svg>
        </Animated.View>
      </GestureDetector>
    </View>
  );

  const toolbar = (
    <View style={styles.toolbar}>
      <Tool
        label="+"
        onPress={() => applyScale(scale + 0.15)}
        testID="tree-zoom-in"
        colors={colors}
        a11y={labels.zoomIn}
      />
      <Tool
        label="−"
        onPress={() => applyScale(scale - 0.15)}
        testID="tree-zoom-out"
        colors={colors}
        a11y={labels.zoomOut}
      />
      <Tool
        label="◎"
        onPress={() => recenter(scale)}
        testID="tree-recenter"
        colors={colors}
        a11y={labels.recenter}
      />
      <Tool
        label={labels.fit}
        onPress={fitVisible}
        testID="tree-fit"
        colors={colors}
        a11y={labels.fit}
        wide
      />
      <Tool
        label={fullscreen ? labels.exitFullscreen : labels.fullscreen}
        onPress={() => setFullscreen((v) => !v)}
        testID="tree-fullscreen"
        colors={colors}
        a11y={fullscreen ? labels.exitFullscreen : labels.fullscreen}
        wide
      />
    </View>
  );

  return (
    <View style={styles.wrap} testID="opening-tree-graphic">
      {toolbar}
      {renderCanvas(260)}
      <Modal
        visible={fullscreen}
        animationType="slide"
        onRequestClose={() => setFullscreen(false)}
      >
        <View
          style={[
            styles.fullRoot,
            {
              backgroundColor: colors.background,
              paddingTop: 48,
              width: winW,
            },
          ]}
          testID="opening-tree-graphic-fullscreen"
        >
          {toolbar}
          {renderCanvas(Math.max(320, winH - 120))}
          <Pressable
            onPress={() => setFullscreen(false)}
            style={[styles.exitFull, { borderColor: colors.border }]}
            testID="tree-fullscreen-exit"
          >
            <Text style={{ color: colors.foreground }}>{labels.exitFullscreen}</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

function Tool({
  label,
  onPress,
  testID,
  colors,
  a11y,
  wide,
}: {
  label: string;
  onPress: () => void;
  testID: string;
  colors: ReturnType<typeof useColors>;
  a11y: string;
  wide?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.toolBtn,
        wide && styles.toolWide,
        { borderColor: colors.border },
      ]}
      testID={testID}
      accessibilityLabel={a11y}
    >
      <Text style={{ color: colors.foreground, fontSize: wide ? 11 : 14 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, minHeight: 280 },
  canvas: {
    overflow: 'hidden',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  toolbar: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  toolBtn: {
    borderWidth: 1,
    borderRadius: 8,
    minWidth: DesignTokens.minTouchTarget,
    height: DesignTokens.minTouchTarget,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolWide: { paddingHorizontal: 12 },
  fullRoot: { flex: 1, paddingHorizontal: 12, gap: 8 },
  exitFull: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    alignItems: 'center',
    marginBottom: 24,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
