import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useColors } from '@/hooks/useColors';
import type { PedagogicalStateCounts } from '@/lib/openingPedagogy';
import { KNOWLEDGE_STATE_COLORS } from '@/lib/openingStatsDashboard/visualTokens';

/**
 * Shared Lot 06/07 palette. Prefer live `useColors()` mastery keys under Éclipse Focus;
 * fall back to `KNOWLEDGE_STATE_COLORS` outside the openings theme.
 */
export function pedagogicalStateColors(colors?: ReturnType<typeof useColors>) {
  if (colors?.masteryAcquired) {
    return {
      acquired: colors.masteryAcquired,
      consolidate: colors.masteryFragile ?? colors.destructive,
      learning: colors.masteryLearning ?? colors.primary,
      unworked: colors.masteryNeutral ?? colors.mutedForeground,
    } as typeof KNOWLEDGE_STATE_COLORS;
  }
  return { ...KNOWLEDGE_STATE_COLORS };
}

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
  const stateColors = pedagogicalStateColors(colors);
  const total = Math.max(1, counts.total);
  const segments = [
    { key: 'unworked', n: counts.unworked, color: stateColors.unworked, label: labels.unworked },
    { key: 'learning', n: counts.learning, color: stateColors.learning, label: labels.learning },
    { key: 'acquired', n: counts.acquired, color: stateColors.acquired, label: labels.acquired },
    { key: 'consolidate', n: counts.consolidate, color: stateColors.consolidate, label: labels.consolidate },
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
        {segments.filter((s) => s.n > 0).map((s) => (
          <Text key={s.key} style={[styles.item, { color: colors.foreground }]}>
            <Text style={{ color: s.color }}>● </Text>
            {s.n} {s.label.toLowerCase()}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  track: {
    height: 13,
    borderRadius: 5,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  item: { fontSize: 11, fontFamily: 'Inter_400Regular' },
});
