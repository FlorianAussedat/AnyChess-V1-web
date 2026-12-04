import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useColors } from '@/hooks/useColors';
import type { PedagogicalStateCounts } from '@/lib/openingPedagogy';

/**
 * Exclusive pedagogical distribution (unworked / learning / acquired / consolidate).
 */
export function PedagogicalDistributionBar({
  counts,
  labels,
}: {
  counts: PedagogicalStateCounts;
  labels: {
    unworked: string;
    learning: string;
    acquired: string;
    consolidate: string;
  };
}) {
  const colors = useColors();
  const total = Math.max(1, counts.total);
  const segments = [
    { key: 'unworked', n: counts.unworked, color: colors.mutedForeground, label: labels.unworked },
    { key: 'learning', n: counts.learning, color: colors.primary, label: labels.learning },
    { key: 'acquired', n: counts.acquired, color: '#3D9A6A', label: labels.acquired },
    { key: 'consolidate', n: counts.consolidate, color: colors.destructive, label: labels.consolidate },
  ] as const;

  return (
    <View style={styles.root} accessibilityRole="summary" testID="pedagogy-distribution-bar">
      <View style={[styles.track, { backgroundColor: colors.border }]}>
        {segments.map((s) =>
          s.n <= 0 ? null : (
            <View
              key={s.key}
              style={{
                flex: s.n / total,
                backgroundColor: s.color,
                minWidth: s.n > 0 ? 4 : 0,
              }}
              accessibilityLabel={`${s.label}: ${s.n}`}
            />
          ),
        )}
      </View>
      <View style={styles.legend}>
        {segments.map((s) => (
          <Text key={s.key} style={[styles.item, { color: colors.foreground }]}>
            <Text style={{ color: s.color }}>● </Text>
            {s.label}: {s.n}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  track: {
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  item: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
