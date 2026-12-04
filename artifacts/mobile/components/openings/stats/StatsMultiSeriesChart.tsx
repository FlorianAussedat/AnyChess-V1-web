import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import Svg, { Rect, Line } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';

export type StatsSeries = {
  id: string;
  label: string;
  color: string;
  /** Parallel to shared labels; null = unavailable / empty bucket. */
  values: readonly (number | null)[];
};

/**
 * Grouped bar chart with visible axes. Null values leave a gap (never drawn as 0%).
 */
export function StatsMultiSeriesChart({
  labels,
  series,
  height = 160,
  accessibilityLabel,
  valueSuffix = '',
  yMax,
  yTickCount = 3,
  detailFormatter,
}: {
  labels: readonly string[];
  series: readonly StatsSeries[];
  height?: number;
  accessibilityLabel?: string;
  valueSuffix?: string;
  /** Fixed upper axis bound (e.g. 100 for percentages). */
  yMax?: number;
  yTickCount?: number;
  detailFormatter?: (index: number, seriesId: string, value: number) => string;
}) {
  const colors = useColors();
  const [selected, setSelected] = useState<number | null>(null);
  const active = series.filter((s) => s.values.some((v) => v != null));
  const width = Math.max(280, labels.length * Math.max(28, active.length * 12));
  const leftPad = 34;
  const rightPad = 8;
  const topPad = 8;
  const bottomPad = 22;
  const chartH = height - topPad - bottomPad;
  const chartW = width - leftPad - rightPad;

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

  const slot = chartW / Math.max(labels.length, 1);
  const barW = Math.max(3, (slot - 4) / Math.max(active.length, 1) - 1);
  const labelStep = Math.max(1, Math.ceil(labels.length / 5));

  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    for (let i = 0; i <= yTickCount; i += 1) {
      ticks.push((max * i) / yTickCount);
    }
    return ticks;
  }, [max, yTickCount]);

  const selectedDetail =
    selected != null
      ? active
          .map((s) => {
            const v = s.values[selected];
            if (v == null) return null;
            return detailFormatter
              ? detailFormatter(selected, s.id, v)
              : `${s.label}: ${Math.round(v)}${valueSuffix}`;
          })
          .filter(Boolean)
          .join(' · ')
      : null;

  return (
    <View accessibilityLabel={accessibilityLabel} style={styles.wrap} testID="stats-multi-chart">
      <Svg width={width} height={height}>
        {yTicks.map((tick) => {
          const y = topPad + chartH - (tick / max) * chartH;
          return (
            <React.Fragment key={`yt-${tick}`}>
              <Line
                x1={leftPad}
                y1={y}
                x2={width - rightPad}
                y2={y}
                stroke={colors.border}
                strokeWidth={1}
                opacity={0.55}
              />
            </React.Fragment>
          );
        })}
        <Line
          x1={leftPad}
          y1={topPad + chartH}
          x2={width - rightPad}
          y2={topPad + chartH}
          stroke={colors.border}
          strokeWidth={1.5}
        />
        {labels.map((_, i) =>
          active.map((s, si) => {
            const v = s.values[i];
            if (v == null) return null;
            const x = leftPad + i * slot + 2 + si * (barW + 1);
            const h = Math.max(1, (v / max) * (chartH - 4));
            const y = topPad + chartH - h;
            return (
              <Rect
                key={`${s.id}-${i}`}
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={2}
                fill={s.color}
                opacity={selected == null || selected === i ? 0.95 : 0.35}
              />
            );
          }),
        )}
      </Svg>
      {/* Y tick labels */}
      <View style={[styles.yLabels, { height: chartH, top: topPad }]} pointerEvents="none">
        {yTicks.map((tick) => (
          <Text
            key={`yl-${tick}`}
            style={[
              styles.axisText,
              {
                color: colors.mutedForeground,
                bottom: (tick / max) * chartH - 6,
              },
            ]}
          >
            {Math.round(tick)}
            {valueSuffix}
          </Text>
        ))}
      </View>
      {/* X labels + touch targets */}
      <View style={[styles.xRow, { paddingLeft: leftPad, paddingRight: rightPad }]}>
        {labels.map((lab, i) => (
          <Pressable
            key={`x-${i}`}
            onPress={() => setSelected((cur) => (cur === i ? null : i))}
            style={[styles.xHit, { width: slot }]}
            testID={`stats-chart-bucket-${i}`}
          >
            {(i % labelStep === 0 || i === labels.length - 1) && (
              <Text
                numberOfLines={1}
                style={[styles.axisText, { color: colors.mutedForeground, textAlign: 'center' }]}
              >
                {lab.length > 6 ? lab.slice(5) : lab}
              </Text>
            )}
          </Pressable>
        ))}
      </View>
      {selectedDetail ? (
        <Text style={[styles.detail, { color: colors.foreground }]} testID="stats-chart-detail">
          {labels[selected!]} · {selectedDetail}
        </Text>
      ) : null}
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
            </Text>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, position: 'relative' },
  yLabels: { position: 'absolute', left: 0, width: 32 },
  axisText: { fontSize: 10, fontFamily: DesignTokens.typography.weightRegular, position: 'absolute' },
  xRow: { flexDirection: 'row', minHeight: 16 },
  xHit: { alignItems: 'center', justifyContent: 'center', minHeight: 28 },
  detail: { fontSize: 12, fontFamily: DesignTokens.typography.weightSemiBold },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 2 },
  legendText: { fontSize: 11, fontFamily: DesignTokens.typography.weightRegular },
});
