import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useColors } from '@/hooks/useColors';
import type { OpeningTreeForest, OpeningTreeNodeId } from '@/lib/openingTree';
import { DesignTokens } from '@/constants/designTokens';

type LaidOut = {
  id: OpeningTreeNodeId;
  x: number;
  y: number;
  label: string;
  parentId: OpeningTreeNodeId | null;
  lineCount: number;
  isEnding: boolean;
  hasTranspose: boolean;
  collapsedChildren: number;
};

function layoutForest(
  forest: OpeningTreeForest,
  expanded: ReadonlySet<OpeningTreeNodeId>,
): LaidOut[] {
  const out: LaidOut[] = [];
  let leaf = 0;
  const place = (id: OpeningTreeNodeId, depth: number): number => {
    const node = forest.nodes.get(id);
    if (!node) return leaf;
    const showChildren = expanded.has(id);
    const children = showChildren ? node.childIds : [];
    let yCenter: number;
    if (children.length === 0) {
      yCenter = leaf * 56 + 28;
      leaf += 1;
    } else {
      const ys = children.map((c) => place(c, depth + 1));
      yCenter = (Math.min(...ys) + Math.max(...ys)) / 2;
    }
    out.push({
      id,
      x: depth * 110 + 40,
      y: yCenter,
      label: node.san ?? '●',
      parentId: node.parentId,
      lineCount: node.lineKeysThrough.length,
      isEnding: node.lineKeysEnding.length > 0,
      hasTranspose: node.transpositionNodeIds.length > 0,
      collapsedChildren: showChildren ? 0 : node.childIds.length,
    });
    return yCenter;
  };
  for (const root of forest.roots) place(root, 0);
  return out;
}

export function OpeningTreeGraphic({
  forest,
  selectedId,
  onSelect,
  highlightPath,
}: {
  forest: OpeningTreeForest;
  selectedId: OpeningTreeNodeId | null;
  onSelect: (id: OpeningTreeNodeId) => void;
  highlightPath: readonly OpeningTreeNodeId[];
}) {
  const colors = useColors();
  const [scale, setScale] = useState(1);
  const [expanded, setExpanded] = useState<Set<OpeningTreeNodeId>>(
    () => new Set(forest.roots),
  );
  const highlight = useMemo(() => new Set(highlightPath), [highlightPath]);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const panOriginX = useSharedValue(0);
  const panOriginY = useSharedValue(0);
  const pinchOrigin = useSharedValue(1);

  const nodes = useMemo(() => layoutForest(forest, expanded), [expanded, forest]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const width = Math.max(320, ...nodes.map((n) => n.x + 80));
  const height = Math.max(240, ...nodes.map((n) => n.y + 40));

  const applyScale = (next: number) => {
    setScale(Math.min(2.4, Math.max(0.45, next)));
  };

  const fitScreen = () => {
    translateX.value = 0;
    translateY.value = 0;
    // Fit roughly into a 360×280 viewport
    const sx = 360 / Math.max(width, 1);
    const sy = 280 / Math.max(height, 1);
    applyScale(Math.min(1.2, Math.max(0.45, Math.min(sx, sy))));
  };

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

  const toggleExpand = (id: OpeningTreeNodeId) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <View style={styles.wrap} testID="opening-tree-graphic">
      <View style={styles.toolbar}>
        <Pressable
          onPress={() => applyScale(scale + 0.15)}
          style={[styles.toolBtn, { borderColor: colors.border }]}
          testID="tree-zoom-in"
        >
          <Text style={{ color: colors.foreground }}>+</Text>
        </Pressable>
        <Pressable
          onPress={() => applyScale(scale - 0.15)}
          style={[styles.toolBtn, { borderColor: colors.border }]}
          testID="tree-zoom-out"
        >
          <Text style={{ color: colors.foreground }}>−</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            applyScale(1);
            translateX.value = 0;
            translateY.value = 0;
            setExpanded(new Set(forest.roots));
          }}
          style={[styles.toolBtn, { borderColor: colors.border }]}
          testID="tree-recenter"
        >
          <Text style={{ color: colors.foreground, fontSize: 12 }}>⟲</Text>
        </Pressable>
        <Pressable
          onPress={fitScreen}
          style={[styles.toolBtn, { borderColor: colors.border }]}
          testID="tree-fit"
        >
          <Text style={{ color: colors.foreground, fontSize: 11 }}>fit</Text>
        </Pressable>
      </View>
      <GestureDetector gesture={gestures}>
        <Animated.View style={[{ width: width * scale, height: height * scale }, animatedStyle]}>
          <Svg width={width * scale} height={height * scale}>
            {nodes.map((n) => {
              if (!n.parentId) return null;
              const p = byId.get(n.parentId);
              if (!p) return null;
              const active = highlight.has(n.id) && highlight.has(n.parentId);
              return (
                <Line
                  key={`e-${n.id}`}
                  x1={p.x * scale}
                  y1={p.y * scale}
                  x2={n.x * scale}
                  y2={n.y * scale}
                  stroke={active ? colors.primary : colors.border}
                  strokeWidth={active ? 2.5 : 1.2}
                />
              );
            })}
            {nodes.map((n) => {
              const selected = selectedId === n.id;
              const active = highlight.has(n.id);
              return (
                <React.Fragment key={n.id}>
                  <Circle
                    cx={n.x * scale}
                    cy={n.y * scale}
                    r={14 * scale}
                    fill={selected ? colors.primary : colors.card}
                    stroke={
                      n.hasTranspose
                        ? '#E67A2E'
                        : active
                          ? colors.primary
                          : colors.border
                    }
                    strokeWidth={n.isEnding ? 2.5 : 1.5}
                    onPress={() => {
                      onSelect(n.id);
                      // Expand only this node — do not expand siblings
                      setExpanded((prev) => new Set(prev).add(n.id));
                    }}
                    onLongPress={() => toggleExpand(n.id)}
                  />
                  <SvgText
                    x={n.x * scale}
                    y={n.y * scale + 4 * scale}
                    fill={selected ? colors.primaryForeground : colors.foreground}
                    fontSize={10 * scale}
                    fontWeight="600"
                    textAnchor="middle"
                    onPress={() => onSelect(n.id)}
                  >
                    {n.label}
                  </SvgText>
                  <SvgText
                    x={n.x * scale}
                    y={n.y * scale + 26 * scale}
                    fill={colors.mutedForeground}
                    fontSize={9 * scale}
                    textAnchor="middle"
                  >
                    {n.collapsedChildren > 0
                      ? `${n.lineCount}+${n.collapsedChildren}`
                      : String(n.lineCount)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, minHeight: 260, overflow: 'hidden' },
  toolbar: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  toolBtn: {
    borderWidth: 1,
    borderRadius: 8,
    width: DesignTokens.minTouchTarget,
    height: DesignTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
