/**
 * Lot 06 — exclusive pedagogical knowledge donut (Éclipse).
 * Centre = total lines; ring = unworked / learning / consolidate / acquired.
 */
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import type { PedagogicalStateCounts, PedagogicalStateId } from '@/lib/openingPedagogy';
import {
  KNOWLEDGE_STATE_COLORS,
  KNOWLEDGE_STATE_ORDER,
} from '@/lib/openingStatsDashboard/visualTokens';
import { pedagogicalStateColors } from './PedagogicalDistributionBar';

const ORDER: PedagogicalStateId[] = [...KNOWLEDGE_STATE_ORDER];

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}

function arcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startDeg: number,
  endDeg: number,
): string {
  const large = endDeg - startDeg > 180 ? 1 : 0;
  const o1 = polar(cx, cy, rOuter, startDeg);
  const o2 = polar(cx, cy, rOuter, endDeg);
  const i2 = polar(cx, cy, rInner, endDeg);
  const i1 = polar(cx, cy, rInner, startDeg);
  return [
    `M ${o1.x} ${o1.y}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${o2.x} ${o2.y}`,
    `L ${i2.x} ${i2.y}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${i1.x} ${i1.y}`,
    'Z',
  ].join(' ');
}

export function PedagogicalKnowledgeDonut({
  counts,
  labels,
  onSelectState,
  size = 168,
}: {
  counts: PedagogicalStateCounts;
  labels: Record<PedagogicalStateId, string>;
  onSelectState?: (state: PedagogicalStateId) => void;
  size?: number;
}) {
  const colors = useColors();
  const stateColors = pedagogicalStateColors(colors);
  const palette: Record<PedagogicalStateId, string> = {
    acquired: stateColors.acquired ?? KNOWLEDGE_STATE_COLORS.acquired,
    consolidate: stateColors.consolidate ?? KNOWLEDGE_STATE_COLORS.consolidate,
    learning: stateColors.learning ?? KNOWLEDGE_STATE_COLORS.learning,
    unworked: stateColors.unworked ?? KNOWLEDGE_STATE_COLORS.unworked,
  };
  const total = counts.total;
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.42;
  const rInner = size * 0.28;

  const segments = useMemo(() => {
    if (total <= 0) return [];
    let angle = 0;
    const out: {
      id: PedagogicalStateId;
      paths: string[];
      color: string;
      n: number;
      pct: number;
    }[] = [];
    for (const id of ORDER) {
      const n = counts[id];
      if (n <= 0) continue;
      const sweep = (n / total) * 360;
      const end = angle + Math.min(sweep, 359.999);
      const paths =
        n === total
          ? [
              arcPath(cx, cy, rOuter, rInner, 0, 179.999),
              arcPath(cx, cy, rOuter, rInner, 179.999, 359.999),
            ]
          : [arcPath(cx, cy, rOuter, rInner, angle, end)];
      out.push({
        id,
        paths,
        color: palette[id],
        n,
        pct: Math.round((n / total) * 100),
      });
      angle = end;
    }
    return out;
  }, [counts, cx, cy, palette, rInner, rOuter, total]);

  return (
    <View style={styles.root} testID="pedagogy-knowledge-donut">
      <View style={{ width: size, height: size, alignSelf: 'center' }}>
        <Svg width={size} height={size}>
          <G>
            {total <= 0 ? (
              <Circle
                cx={cx}
                cy={cy}
                r={(rOuter + rInner) / 2}
                stroke={colors.border}
                strokeWidth={rOuter - rInner}
                fill="none"
              />
            ) : (
              segments.flatMap((s) =>
                s.paths.map((d, i) => (
                  <Path key={`${s.id}-${i}`} d={d} fill={s.color} />
                )),
              )
            )}
          </G>
        </Svg>
        <View style={[styles.center, { width: size, height: size }]} pointerEvents="none">
          <Text style={[styles.centerValue, { color: colors.foreground }]}>{total}</Text>
          <Text style={[styles.centerLabel, { color: colors.mutedForeground }]}>
            {total === 1 ? 'ligne' : 'lignes'}
          </Text>
        </View>
      </View>

      <View style={styles.legend} testID="pedagogy-knowledge-legend">
        {ORDER.map((id) => {
          const n = counts[id];
          const pct = total > 0 ? Math.round((n / total) * 100) : 0;
          return (
            <Pressable
              key={id}
              onPress={onSelectState ? () => onSelectState(id) : undefined}
              style={styles.legendRow}
              accessibilityRole={onSelectState ? 'button' : 'text'}
              testID={`pedagogy-legend-${id}`}
            >
              <View style={[styles.dot, { backgroundColor: palette[id] }]} />
              <Text style={[styles.legendLabel, { color: colors.foreground }]}>{labels[id]}</Text>
              <Text style={[styles.legendCount, { color: colors.mutedForeground }]}>
                {n} ({pct} %)
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 14 },
  center: {
    position: 'absolute',
    left: 0,
    top: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerValue: {
    fontSize: 28,
    fontFamily: DesignTokens.typography.weightBold,
  },
  centerLabel: {
    fontSize: 12,
    marginTop: 2,
  },
  legend: { gap: 8 },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
  legendLabel: {
    flex: 1,
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  legendCount: { fontSize: 13 },
});
