/**
 * Shared read-only physical storage diagnostic.
 * Independent of sync, sign-in and workspace admission.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PhysicalDiagnosticPanel } from '@/components/storage/PhysicalDiagnosticPanel';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';

export default function DiagnosticStockageScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.page,
        {
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom + 24,
        },
      ]}
      testID="diagnostic-stockage-screen"
    >
      <ScreenHeader
        title={t('storage.title')}
        subtitle={t('storage.physicalSubtitle')}
        backTestID="diagnostic-stockage-back"
      />
      <Text style={{ color: colors.mutedForeground }}>{t('storage.physicalNote')}</Text>
      <PhysicalDiagnosticPanel
        runLabel={t('storage.runDiagnostic')}
        copyLabel={t('storage.copyReport')}
        copiedLabel={t('storage.copyConfirmed')}
        exportLabel={t('storage.exportReport')}
        textColor={colors.foreground}
        accentColor={colors.primary}
        mutedColor={colors.mutedForeground}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: DesignTokens.spacing.screenX, gap: 12 },
});
