/**
 * Chronological green ✓ / soft-red ✕ strip for completed evaluable exercises.
 */
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type { VisualExerciseCell, VisualExerciseHistory } from '@/lib/openingPedagogy';
import { isLowSamplePerfectAttempts } from '@/lib/openingPedagogy';

type Props = {
  history: VisualExerciseHistory;
  titleKey?: 'openings.statsVisualHistoryTitle' | 'openings.lineVisualHistoryTitle';
  scopeHint?: string;
  onOpenLine?: (cell: VisualExerciseCell) => void;
  testID?: string;
};

export function VisualExerciseHistoryStrip({
  history,
  titleKey = 'openings.statsVisualHistoryTitle',
  scopeHint,
  onOpenLine,
  testID = 'stats-visual-history',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [selected, setSelected] = useState<VisualExerciseCell | null>(null);

  const perfectPct =
    history.perfectRate == null ? null : Math.round(history.perfectRate * 100);
  const lowSample = isLowSamplePerfectAttempts(history.total);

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
          <Text
            style={[styles.summary, { color: colors.foreground }]}
            testID={`${testID}-summary`}
          >
            {t('openings.statsVisualHistorySummary', {
              percent: perfectPct ?? 0,
              perfect: history.perfectCount,
              total: history.total,
            })}
          </Text>
          {lowSample ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
              {t('openings.statsLowSample')}
            </Text>
          ) : null}
          <View style={styles.grid} testID={`${testID}-grid`}>
            {history.cells.map((cell) => {
              const perfect = cell.outcome === 'perfect';
              const bg = perfect ? '#3D9A6A' : '#B86A6A';
              return (
                <Pressable
                  key={cell.attemptId ?? cell.sessionId}
                  onPress={() => setSelected(cell)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    perfect
                      ? t('openings.statsVisualCellPerfect')
                      : t('openings.statsVisualCellImperfect')
                  }
                  style={({ pressed }) => [
                    styles.cell,
                    { backgroundColor: bg, opacity: pressed ? 0.75 : 1 },
                  ]}
                  testID={`${testID}-cell-${cell.sessionId}`}
                >
                  <Ionicons
                    name={perfect ? 'checkmark' : 'close'}
                    size={14}
                    color="#FFFFFF"
                  />
                </Pressable>
              );
            })}
          </View>
        </>
      )}

      <Modal
        visible={selected != null}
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
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {selected.folderName}
                  {selected.side
                    ? ` · ${t(
                        selected.side === 'white'
                          ? 'openings.statsSide.white'
                          : 'openings.statsSide.black',
                      )}`
                    : ''}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {selected.modality === 'with-board'
                    ? t('openings.statsBoardBlindWithBoard')
                    : selected.modality === 'without-board'
                      ? t('openings.statsBoardBlindWithoutBoard')
                      : t('openings.statsBoardBlindUnclassifiedVolume')}
                </Text>
                <Text style={{ color: colors.foreground, fontSize: 14 }}>
                  {selected.outcome === 'perfect'
                    ? t('openings.statsVisualCellPerfect')
                    : t('openings.statsVisualCellImperfect')}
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
  summary: {
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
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
