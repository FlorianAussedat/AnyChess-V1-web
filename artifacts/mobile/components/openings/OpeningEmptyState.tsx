/**
 * Empty library state for « Apprends tes ouvertures ».
 * Parent owns storage; this only presents copy + create-folder CTA.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { AppButton } from '@/components/ui/AppButton';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  onCreateFolder: () => void;
  testID?: string;
};

export function OpeningEmptyState({
  onCreateFolder,
  testID = 'openings-empty-state',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  return (
    <View style={styles.wrap} testID={testID}>
      <Ionicons
        name="folder-open-outline"
        size={44}
        color={colors.mutedForeground}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.title, { color: colors.foreground }]}>
        {t('openings.emptyTitle')}
      </Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        {t('openings.emptyLead')}
      </Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        {t('openings.emptySources')}
      </Text>
      <Text style={[styles.body, { color: colors.mutedForeground }]}>
        {t('openings.emptyPurpose')}
      </Text>
      <AppButton
        label={t('openings.createFolder')}
        onPress={onCreateFolder}
        testID="openings-empty-create-btn"
        style={styles.cta}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: EclipseFocusTokens.spacing.sm,
    paddingHorizontal: EclipseFocusTokens.spacing.xxl,
    paddingVertical: EclipseFocusTokens.spacing.lg,
  },
  title: {
    fontSize: EclipseFocusTokens.typography.sectionTitle + 2,
    fontFamily: EclipseFocusTokens.typography.weightBold,
    textAlign: 'center',
    marginTop: EclipseFocusTokens.spacing.xs,
  },
  body: {
    fontSize: EclipseFocusTokens.typography.secondary,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    textAlign: 'center',
    lineHeight: 19,
  },
  cta: {
    alignSelf: 'stretch',
    marginTop: EclipseFocusTokens.spacing.md,
    maxWidth: 360,
    borderRadius: EclipseFocusTokens.radius.button,
  },
});
