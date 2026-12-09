import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useColors } from '@/hooks/useColors';
import type { OpeningMasteryStatusCounts } from '@/lib/openingRevision';

/**
 * Exclusive mastery distribution (new/fragile/learning/mastered).
 * Due is shown separately — a mastered line can also be due.
 */
export function MasteryDistributionBar({
  counts,
  dueCount,
  labels,
}: {
  counts: OpeningMasteryStatusCounts;
  dueCount: number;
  labels: {
    new: string;
    fragile: string;
    learning: string;
    mastered: string;
    due: string;
  };
}) {
  const colors = useColors();
  const total = Math.max(1, counts.new + counts.fragile + counts.learning + counts.mastered);
  const segments = [
    {
      key: 'new',
      n: counts.new,
      color: colors.masteryNeutral ?? colors.mutedForeground,
      label: labels.new,
    },
    {
      key: 'fragile',
      n: counts.fragile,
      color: colors.masteryFragile ?? colors.destructive,
      label: labels.fragile,
    },
    {
      key: 'learning',
      n: counts.learning,
      color: colors.masteryLearning ?? colors.primary,
      label: labels.learning,
    },
    {
      key: 'mastered',
      n: counts.mastered,
      color: colors.masteryAcquired ?? '#53BA90',
      label: labels.mastered,
    },
  ] as const;

  return (
    <View style={styles.root} accessibilityRole="summary">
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
        <Text style={[styles.item, { color: colors.mutedForeground }]}>
          {labels.due}: {dueCount}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  track: {
    height: 12,
    borderRadius: 6,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  item: { fontSize: 12, fontFamily: 'Inter_400Regular' },
});
