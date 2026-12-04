import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';

/**
 * Inline pedagogical help — « Comment sont calculées mes statistiques ? »
 */
export function StatsHelpPanel() {
  const colors = useColors();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <View style={styles.root} testID="stats-help-panel">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        testID="stats-help-toggle"
        style={({ pressed }) => [
          styles.toggle,
          { borderColor: colors.border, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <Text style={[styles.toggleText, { color: colors.primary }]}>
          {t('openings.statsHelpTitle')}
        </Text>
      </Pressable>
      {open ? (
        <View
          style={[styles.body, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="stats-help-body"
        >
          {(
            [
              'openings.statsHelpStates',
              'openings.statsHelpAcquire',
              'openings.statsHelpLose',
              'openings.statsHelpReconsolidate',
              'openings.statsHelpDueVsAcquired',
              'openings.statsHelpDiscovered',
              'openings.statsHelpPerfectRate',
              'openings.statsHelpFirstTry',
              'openings.statsHelpExerciseResults',
              'openings.statsHelpUnaidedRate',
              'openings.statsHelpVisualHistory',
              'openings.statsHelpPeriodCompare',
              'openings.statsHelpActivityCalendar',
              'openings.statsHelpLowSample',
              'openings.statsHelpFrequentErrors',
            ] as const
          ).map((key) => (
            <Text key={key} style={[styles.para, { color: colors.foreground }]}>
              {t(key)}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  toggle: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 2,
  },
  toggleText: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
    textDecorationLine: 'underline',
  },
  body: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    gap: 10,
  },
  para: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'Inter_400Regular',
  },
});
