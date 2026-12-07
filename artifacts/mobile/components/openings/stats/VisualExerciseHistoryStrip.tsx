/**
 * Chronological four-color strip for completed evaluable exercises.
 * Oldest → newest; never pads with empty cells.
 */
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type {
  ExerciseResultCategory,
  VisualExerciseCell,
  VisualExerciseHistory,
} from '@/lib/openingPedagogy';
import { exerciseResultColor, exerciseResultIcon } from '@/lib/openingPedagogy';
import type { AppColors } from '@/hooks/useColors';

/** Prefer Éclipse result* keys when the openings theme is active. */
function themedResultColor(outcome: ExerciseResultCategory, colors: AppColors): string {
  switch (outcome) {
    case 'perfect':
      return colors.resultPerfect ?? exerciseResultColor(outcome);
    case 'corrected':
      return colors.resultCorrected ?? exerciseResultColor(outcome);
    case 'assisted':
      return colors.resultAssisted ?? exerciseResultColor(outcome);
    case 'revealed':
      return colors.resultReveal ?? exerciseResultColor(outcome);
    default:
      return colors.masteryNeutral ?? exerciseResultColor(outcome);
  }
}

type Props = {
  history: VisualExerciseHistory;
  titleKey?: 'openings.statsVisualHistoryTitle' | 'openings.lineVisualHistoryTitle';
  scopeHint?: string;
  /** Opens the line fiche (legacy). Prefer onOpenAttempt when available. */
  onOpenLine?: (cell: VisualExerciseCell) => void;
  /** Opens the attempt detail (preferred). */
  onOpenAttempt?: (cell: VisualExerciseCell) => void;
  showDistribution?: boolean;
  filterByResult?: boolean;
  testID?: string;
};

function resultLabelKey(
  outcome: ExerciseResultCategory,
):
  | 'openings.exerciseResultPerfect'
  | 'openings.exerciseResultCorrected'
  | 'openings.exerciseResultAssisted'
  | 'openings.exerciseResultRevealed'
  | 'openings.exerciseResultInterrupted'
  | 'openings.exerciseResultInsufficient' {
  switch (outcome) {
    case 'perfect':
      return 'openings.exerciseResultPerfect';
    case 'corrected':
      return 'openings.exerciseResultCorrected';
    case 'assisted':
      return 'openings.exerciseResultAssisted';
    case 'revealed':
      return 'openings.exerciseResultRevealed';
    case 'interrupted':
      return 'openings.exerciseResultInterrupted';
    default:
      return 'openings.exerciseResultInsufficient';
  }
}

export function VisualExerciseHistoryStrip({
  history,
  titleKey = 'openings.statsVisualHistoryTitle',
  scopeHint,
  onOpenLine,
  onOpenAttempt,
  showDistribution = true,
  filterByResult = false,
  testID = 'stats-visual-history',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [selected, setSelected] = useState<VisualExerciseCell | null>(null);

  const [result, setResult] = useState<ExerciseResultCategory | null>(null);
  const dist = history.distribution;
  // Hide empty categories (esp. « Avec aide » while hints are not yet emitted).
  // Technical support for assisted remains in classification + distribution counts.
  const legend = (
    [
      ['perfect', dist.perfect, 'openings.exerciseResultPerfect'] as const,
      ['corrected', dist.corrected, 'openings.exerciseResultCorrected'] as const,
      ['assisted', dist.assisted, 'openings.exerciseResultAssisted'] as const,
      ['revealed', dist.revealed, 'openings.exerciseResultRevealed'] as const,
      ['interrupted', dist.interrupted, 'openings.exerciseResultInterrupted'] as const,
      ['insufficient-data', dist.insufficientData, 'openings.exerciseResultInsufficient'] as const,
    ] as const
  ).filter(([, count]) => count > 0);

  return (
    <View style={styles.wrap} testID={testID}>
      <Text style={[styles.title, { color: colors.mutedForeground }]}>{t(titleKey)}</Text>
      {scopeHint ? (
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>{scopeHint}</Text>
      ) : null}

      {history.total === 0 ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID={`${testID}-empty`}>
          {t('openings.statsNoDataYet')}
        </Text>
      ) : (
        <>
          <View style={styles.axisRow}>
            <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
              {t('openings.exerciseHistoryOldest')}
            </Text>
            <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
              {t('openings.exerciseHistoryNewest')}
            </Text>
          </View>
          <View style={styles.grid} testID={`${testID}-grid`}>
            {history.cells.map((cell, index) => {
              if (result && cell.outcome !== result) return null;
              const bg = themedResultColor(cell.outcome, colors);
              const icon = exerciseResultIcon(cell.outcome);
              const selectedCell = selected?.attemptId === cell.attemptId;
              return (
                <Pressable
                  key={cell.attemptId ?? cell.sessionId}
                  onPress={() => {
                    if (onOpenAttempt) {
                      onOpenAttempt(cell);
                      return;
                    }
                    setSelected(cell);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t(resultLabelKey(cell.outcome))}
                  style={({ pressed }) => [
                    styles.cell,
                    {
                      backgroundColor: bg,
                      opacity: pressed ? 0.75 : 1,
                      borderWidth: selectedCell ? 2 : 0,
                      borderColor: colors.foreground,
                    },
                  ]}
                  testID={`${testID}-cell-${index}`}
                >
                  <Ionicons name={icon} size={14} color={colors.primaryForeground} />
                </Pressable>
              );
            })}
          </View>

          {showDistribution ? (
            <View style={styles.legend} testID={`${testID}-legend`}>
              {legend.map(([key, count, labelKey]) => (
                <Pressable key={key} style={[styles.legendRow, result === key && { backgroundColor: colors.muted }]}
                  disabled={!filterByResult} accessibilityRole={filterByResult ? 'button' : undefined}
                  accessibilityState={filterByResult ? { selected: result === key } : undefined}
                  onPress={() => setResult(result === key ? null : key)}>
                  <View
                    style={[styles.legendDot, { backgroundColor: themedResultColor(key, colors) }]}
                  />
                  <Text style={{ color: colors.mutedForeground, fontSize: 13, flex: 1 }}>
                    {t(labelKey)}
                  </Text>
                  <Text
                    style={{
                      color: colors.foreground,
                      fontFamily: DesignTokens.typography.weightSemiBold,
                      fontSize: 13,
                    }}
                  >
                    {count}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </>
      )}

      <Modal
        visible={selected != null && !onOpenAttempt}
        transparent
        animationType="fade"
        onRequestClose={() => setSelected(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setSelected(null)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}
            onPress={(e) => e.stopPropagation()}
            testID={`${testID}-detail`}
          >
            {selected ? (
              <>
                <Text style={[styles.modalTitle, { color: colors.foreground }]}>
                  {selected.displayName}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {selected.atIso.slice(0, 16).replace('T', ' ')}
                </Text>
                <Text
                  style={{
                    color: themedResultColor(selected.outcome, colors),
                    fontFamily: DesignTokens.typography.weightSemiBold,
                  }}
                >
                  {t(resultLabelKey(selected.outcome))}
                </Text>
                {selected.firstTryDenominator != null && selected.firstTryCorrect != null ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsMetricFirstTry')}: {selected.firstTryCorrect}/
                    {selected.firstTryDenominator}
                  </Text>
                ) : null}
                {onOpenLine ? (
                  <Pressable
                    onPress={() => {
                      const cell = selected;
                      setSelected(null);
                      onOpenLine(cell);
                    }}
                    style={styles.openLine}
                    testID={`${testID}-open-line`}
                  >
                    <Text
                      style={{
                        color: colors.primary,
                        fontFamily: DesignTokens.typography.weightSemiBold,
                      }}
                    >
                      {t('openings.statsVisualOpenLine')}
                    </Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  title: {
    fontSize: 11,
    fontFamily: DesignTokens.typography.weightSemiBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  hint: { fontSize: 12 },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  cell: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legend: { gap: 4, marginTop: 2 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 8,
  },
  modalTitle: {
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  openLine: { paddingVertical: 8, alignSelf: 'flex-start' },
});
