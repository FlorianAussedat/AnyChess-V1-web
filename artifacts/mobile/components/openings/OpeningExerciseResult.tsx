import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { DesignTokens } from '@/constants/designTokens';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import {
  exerciseResultColor,
  exerciseResultIcon,
  type ExerciseResultCategory,
} from '@/lib/openingPedagogy';
import type { MessageKey } from '@/lib/i18n/messages';

const labels: Record<ExerciseResultCategory, MessageKey> = {
  perfect: 'openings.exerciseResultPerfect',
  corrected: 'openings.exerciseResultCorrected',
  assisted: 'openings.exerciseResultAssisted',
  revealed: 'openings.exerciseResultRevealed',
  interrupted: 'openings.exerciseResultInsufficient',
  'insufficient-data': 'openings.exerciseResultInsufficient',
};

export function OpeningExerciseResult({
  category,
  testID,
}: {
  category: ExerciseResultCategory | null;
  testID?: string;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  const result = category ?? 'insufficient-data';
  const accent =
    result === 'perfect'
      ? colors.resultPerfect ?? exerciseResultColor(result)
      : result === 'corrected'
        ? colors.resultCorrected ?? exerciseResultColor(result)
        : result === 'assisted'
          ? colors.resultAssisted ?? exerciseResultColor(result)
          : result === 'revealed'
            ? colors.resultReveal ?? exerciseResultColor(result)
            : colors.masteryNeutral ?? exerciseResultColor(result);

  return (
    <View
      style={[
        styles.result,
        { backgroundColor: colors.secondary, borderStartColor: accent },
      ]}
    >
      <Ionicons
        name={exerciseResultIcon(result)}
        size={18}
        color={colors.foreground}
      />
      <Text
        testID={testID}
        style={[styles.label, { color: colors.foreground }]}
      >
        {t(labels[result])}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  result: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.sm,
    paddingHorizontal: DesignTokens.spacing.md,
    paddingVertical: DesignTokens.spacing.sm,
    borderStartWidth: 4,
    borderRadius: DesignTokens.radius.sm,
  },
  label: { flexShrink: 1, fontFamily: DesignTokens.typography.weightSemiBold },
});
