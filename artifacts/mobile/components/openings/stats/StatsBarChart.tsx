import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect, Line } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';

export type StatsBarPoint = {
  label: string;
  /** null = empty bucket (no training) — drawn as a gap, not zero. */
  value: number | null;
};

/**
 * Lightweight horizontal-series bar chart (react-native-svg only).
 * Null values leave a blank slot so empty days ≠ 0% failure.
 */
export function StatsBarChart({
  points,
  height = 120,
  accessibilityLabel,
  valueSuffix = '',
  /** When set (e.g. 100 for percentages), bars use an absolute scale. */
  yMax,
}: {
  points: readonly StatsBarPoint[];
  height?: number;
  accessibilityLabel?: string;
  valueSuffix?: string;
  yMax?: number;
}) {
  const colors = useColors();
  const width = Math.max(280, points.length * 18);
  const pad = 8;
  const chartH = height - 28;

  const max = useMemo(() => {
    if (yMax != null && yMax > 0) return yMax;
    let m = 0;
    for (const p of points) {
      if (p.value != null && p.value > m) m = p.value;
    }
    return m > 0 ? m : 1;
  }, [points, yMax]);

  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.wrap}>
      <Svg width={width} height={height}>
        <Line
          x1={pad}
          y1={chartH}
          x2={width - pad}
          y2={chartH}
          stroke={colors.border}
          strokeWidth={1}
        />
        {points.map((p, i) => {
          if (p.value == null) return null;
          const bw = Math.max(4, (width - pad * 2) / Math.max(points.length, 1) - 4);
          const x = pad + i * ((width - pad * 2) / Math.max(points.length, 1)) + 2;
          const h = Math.max(1, (p.value / max) * (chartH - 4));
          const y = chartH - h;
          return (
            <Rect
              key={`${p.label}-${i}`}
              x={x}
              y={y}
              width={bw}
              height={h}
              rx={2}
              fill={colors.primary}
              opacity={0.85}
            />
          );
        })}
      </Svg>
      <View style={styles.legend}>
        <Text style={[styles.legendText, { color: colors.mutedForeground }]}>
          {points.filter((p) => p.value != null).length}/{points.length}
          {valueSuffix ? ` · ${valueSuffix}` : ''}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  legend: { flexDirection: 'row', justifyContent: 'flex-end' },
  legendText: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
