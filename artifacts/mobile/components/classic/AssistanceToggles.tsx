import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DesignTokens } from '@/constants/designTokens';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';

type Props = {
  liveAnalysis: boolean;
  bestMoveArrow: boolean;
  onLiveAnalysisChange: (value: boolean) => void;
  onBestMoveArrowChange: (value: boolean) => void;
};

function ToggleRow({
  label,
  hint,
  value,
  onChange,
  testID,
}: {
  label: string;
  hint: string;
  value: boolean;
  onChange: (next: boolean) => void;
  testID: string;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  return (
    <Pressable
      testID={testID}
      onPress={() => onChange(!value)}
      style={[styles.row, { borderColor: colors.border, backgroundColor: colors.card }]}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
    >
      <View style={styles.copy}>
        <Text style={[styles.label, { color: colors.foreground }]}>{label}</Text>
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>{hint}</Text>
      </View>
      <View
        style={[
          styles.pill,
          {
            backgroundColor: value ? colors.primary : colors.secondary,
            borderColor: value ? colors.primary : colors.border,
          },
        ]}
      >
        <Text
          style={{
            color: value ? colors.primaryForeground : colors.mutedForeground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            fontSize: 12,
          }}
        >
          {value ? t('classic.assistOn') : t('classic.assistOff')}
        </Text>
      </View>
    </Pressable>
  );
}

export function AssistanceToggles({
  liveAnalysis,
  bestMoveArrow,
  onLiveAnalysisChange,
  onBestMoveArrowChange,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  return (
    <View style={styles.wrap} testID="classic-assistance-toggles">
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
        {t('classic.assistanceSection')}
      </Text>
      <ToggleRow
        testID="classic-assist-live-analysis"
        label={t('classic.liveAnalysis')}
        hint={t('classic.liveAnalysisHint')}
        value={liveAnalysis}
        onChange={onLiveAnalysisChange}
      />
      <ToggleRow
        testID="classic-assist-best-move"
        label={t('classic.bestMoveArrow')}
        hint={t('classic.bestMoveArrowHint')}
        value={bestMoveArrow}
        onChange={onBestMoveArrowChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: DesignTokens.spacing.sm,
  },
  sectionTitle: {
    fontFamily: DesignTokens.typography.weightSemiBold,
    fontSize: 15,
  },
  row: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  label: {
    fontFamily: DesignTokens.typography.weightSemiBold,
    fontSize: 14,
  },
  hint: {
    fontFamily: DesignTokens.typography.weightRegular,
    fontSize: 12,
    lineHeight: 16,
  },
  pill: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
});
