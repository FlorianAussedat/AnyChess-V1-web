import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';
import { useColors } from '@/hooks/useColors';

export type StatsSeries = {
  id: string;
  label: string;
  color: string;
  values: readonly (number | null)[];
};

export function StatsMultiSeriesChart({
  labels,
  series,
  height = 97,
  accessibilityLabel,
  valueSuffix = '',
  yMax,
  variant = 'line',
  detailFormatter,
}: {
  labels: readonly string[];
  series: readonly StatsSeries[];
  height?: number;
  accessibilityLabel?: string;
  valueSuffix?: string;
  yMax?: number;
  variant?: 'line' | 'stacked';
  detailFormatter?: (index: number, seriesId: string, value: number) => string;
}) {
  const colors = useColors();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [selection, setSelection] = useState<{ index: number; label: string } | null>(null);
  const active = series.filter((item) => item.values.some((value) => value != null));
  const selected = selection && labels[selection.index] === selection.label ? selection.index : null;
  const values = labels.map((_, index) => active.map((item) => item.values[index]));
  const rawMax = Math.max(1, ...values.map((row) => variant === 'stacked'
    ? row.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : Math.max(0, ...row.map((value) => value ?? 0))));
  const step = yMax ? yMax / 4 : Math.max(1, Math.ceil(rawMax / 4));
  const max = yMax ?? Math.ceil(rawMax / step) * step;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const axisWidth = (String(max).length + valueSuffix.length) * 8 * fontScale + 10;
  const top = 9 * fontScale;
  const bottom = top + height * fontScale;
  const plotWidth = Math.max(0, width - axisWidth - 8);
  const slot = plotWidth / Math.max(1, labels.length);
  const barWidth = Math.min(28, slot * 0.72);
  const x = (index: number) => axisWidth + (index + 0.5) * slot;
  const y = (value: number) => bottom - (value / max) * (bottom - top);
  const labelWidth = Math.min(width, 68 * fontScale);
  const labelStep = Math.max(1, Math.ceil(labelWidth / Math.max(1, slot)));
  const detail = (index: number) => [
    labels[index],
    ...active.flatMap((item) => {
      const value = item.values[index];
      return value == null ? [] : [
        detailFormatter?.(index, item.id, value) ?? `${item.label} · ${Math.round(value)}${valueSuffix}`,
      ];
    }),
  ].join(' · ');

  return (
    <View style={styles.wrap} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      accessibilityLabel={accessibilityLabel} testID="stats-multi-chart">
      {plotWidth > 0 && (
        <>
          <View style={{ height: bottom + top }}>
            <Svg width={width} height={bottom + top}>
              {ticks.map((tick) => (
                <Line key={tick} x1={axisWidth} x2={width - 8} y1={y(tick)} y2={y(tick)}
                  stroke={colors.border} />
              ))}
              {variant === 'line' ? active.map((item) => (
                <React.Fragment key={item.id}>
                  {item.values.map((value, index) => {
                    const previous = item.values[index - 1];
                    if (value == null) return null;
                    return (
                      <React.Fragment key={index}>
                        {previous != null && (
                          <Line x1={x(index - 1)} y1={y(previous)} x2={x(index)} y2={y(value)}
                            stroke={item.color} strokeWidth={2} />
                        )}
                        <Circle cx={x(index)} cy={y(value)} r={selected === index ? 5 : 3} fill={item.color} />
                      </React.Fragment>
                    );
                  })}
                </React.Fragment>
              )) : values.map((row, index) => {
                let total = 0;
                return row.map((value, seriesIndex) => {
                  if (!value) return null;
                  const base = total;
                  total += value;
                  return (
                    <Rect key={`${index}-${seriesIndex}`} x={x(index) - barWidth / 2} y={y(total)}
                      width={barWidth} height={y(base) - y(total)} fill={active[seriesIndex].color} />
                  );
                });
              })}
            </Svg>
            {ticks.map((tick) => (
              <Text key={tick} style={[styles.axis, {
                color: colors.mutedForeground, width: axisWidth - 7, top: y(tick) - 7 * fontScale,
                textAlign: 'right',
              }]}>{tick}{valueSuffix}</Text>
            ))}
            {values.map((row, index) => row.some((value) => value != null) && (
              <Pressable key={index} accessibilityRole="button" accessibilityLabel={detail(index)}
                accessibilityState={{ selected: selected === index }}
                testID={`stats-chart-bucket-${index}`}
                onPress={() => setSelection(selected === index ? null : { index, label: labels[index] })}
                style={{ position: 'absolute', left: x(index) - slot / 2, width: slot, top: 0, bottom: 0 }} />
            ))}
          </View>
          <View style={{ height: 18 * fontScale }}>
            {labels.map((label, index) => (
              (labels.length - 1 - index) % labelStep === 0 && (
                <Text key={index} numberOfLines={1} style={[styles.axis, {
                  color: colors.mutedForeground, width: labelWidth, textAlign: 'center',
                  left: Math.min(width - labelWidth, Math.max(0, x(index) - labelWidth / 2)),
                }]}>{label}</Text>
              )
            ))}
          </View>
        </>
      )}
      {selected != null && (
        <Text style={{ color: colors.foreground, fontSize: 12 }} testID="stats-chart-detail">
          {detail(selected)}
        </Text>
      )}
      {series.length > 1 && (
        <View style={styles.legend}>
          {series.map((item) => (
            <Text key={item.id} style={{ color: colors.mutedForeground, fontSize: 11 }}>
              <Text style={{ color: item.color }}>● </Text>{item.label}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, alignSelf: 'stretch' },
  axis: { position: 'absolute', fontSize: 10 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
});
