/**
 * Lot 07 — Standard / Connaissances / Difficultés selector + legend.
 * Independent from Liste / Graphique representation.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import {
  TREE_DIFFICULTY_COLORS,
  TREE_DIFFICULTY_ORDER,
  TREE_KNOWLEDGE_COLORS,
  TREE_KNOWLEDGE_ORDER,
  type OpeningTreeReadingMode,
  type TreeDifficultyBand,
} from '@/lib/openingTree';
import type { PedagogicalStateId } from '@/lib/openingPedagogy';

type Props = {
  mode: OpeningTreeReadingMode;
  onChange: (mode: OpeningTreeReadingMode) => void;
  labels: {
    standard: string;
    knowledge: string;
    difficulty: string;
    knowledgeLegend: Record<PedagogicalStateId, string>;
    difficultyLegend: Record<TreeDifficultyBand, string>;
  };
};

export function OpeningTreeReadingModeBar({ mode, onChange, labels }: Props) {
  const colors = useColors();
  const modes: { id: OpeningTreeReadingMode; label: string }[] = [
    { id: 'standard', label: labels.standard },
    { id: 'knowledge', label: labels.knowledge },
    { id: 'difficulty', label: labels.difficulty },
  ];

  return (
    <View style={styles.root} testID="tree-reading-mode-bar">
      <View style={styles.row}>
        {modes.map((m) => {
          const active = mode === m.id;
          return (
            <Pressable
              key={m.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(m.id)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? colors.primary : colors.card,
                  borderColor: active ? colors.primary : colors.border,
                },
              ]}
              testID={`tree-reading-${m.id}`}
            >
              <Text
                style={{
                  color: active ? colors.primaryForeground : colors.foreground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                  fontSize: 13,
                }}
              >
                {m.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {mode === 'knowledge' ? (
        <View style={styles.legend} testID="tree-legend-knowledge">
          {TREE_KNOWLEDGE_ORDER.map((state) => (
            <View key={state} style={styles.legendItem}>
              <View
                style={[styles.swatch, { backgroundColor: TREE_KNOWLEDGE_COLORS[state] }]}
              />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                {labels.knowledgeLegend[state]}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {mode === 'difficulty' ? (
        <View style={styles.legend} testID="tree-legend-difficulty">
          {TREE_DIFFICULTY_ORDER.map((band) => (
            <View key={band} style={styles.legendItem}>
              <View
                style={[styles.swatch, { backgroundColor: TREE_DIFFICULTY_COLORS[band] }]}
              />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                {labels.difficultyLegend[band]}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
});
