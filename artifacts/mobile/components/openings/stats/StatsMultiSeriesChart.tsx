import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect, Line } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';

export type StatsSeries = {
  id: string;
  label: string;
  color: string;
  /** Parallel to shared labels; null = unavailable / empty bucket. */
  values: readonly (number | null)[];
};

/**
 * Grouped bar chart for comparing up to three modes on the same axis.
 * Null values leave a gap (never drawn as 0%).
 */
export function StatsMultiSeriesChart({
  labels,
  series,
  height = 140,
  accessibilityLabel,
  valueSuffix = '',
  yMax,
}: {
  labels: readonly string[];
  series: readonly StatsSeries[];
  height?: number;
  accessibilityLabel?: string;
  valueSuffix?: string;
  /** Fixed upper axis bound (e.g. 100 for percentages). */
  yMax?: number;
}) {
  const colors = useColors();
  const active = series.filter((s) => s.values.some((v) => v != null));
  const width = Math.max(280, labels.length * Math.max(22, active.length * 10));
  const pad = 8;
  const chartH = height - 36;

  const max = useMemo(() => {
    if (yMax != null && yMax > 0) return yMax;
    let m = 0;
    for (const s of active) {
      for (const v of s.values) {
        if (v != null && v > m) m = v;
      }
    }
    return m > 0 ? m : 1;
  }, [active, yMax]);

  const slot = (width - pad * 2) / Math.max(labels.length, 1);
  const barW = Math.max(3, (slot - 4) / Math.max(active.length, 1) - 1);

  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.wrap}>
      <Svg width={width} height={height - 20}>
        <Line
          x1={pad}
          y1={chartH}
          x2={width - pad}
          y2={chartH}
          stroke={colors.border}
          strokeWidth={1}
        />
        {labels.map((_, i) =>
          active.map((s, si) => {
            const v = s.values[i];
            if (v == null) return null;
            const x = pad + i * slot + 2 + si * (barW + 1);
            const h = Math.max(1, (v / max) * (chartH - 4));
            const y = chartH - h;
            return (
              <Rect
                key={`${s.id}-${i}`}
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={2}
                fill={s.color}
                opacity={0.9}
              />
            );
          }),
        )}
      </Svg>
      <View style={styles.legend}>
        {series.map((s) => {
          const hasData = s.values.some((v) => v != null);
          return (
            <Text
              key={s.id}
              style={[
                styles.legendText,
                { color: hasData ? colors.foreground : colors.mutedForeground },
              ]}
            >
              <Text style={{ color: s.color }}>● </Text>
              {s.label}
              {hasData ? '' : ' —'}
              {valueSuffix && hasData ? ` (${valueSuffix})` : ''}
            </Text>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendText: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
