/**
 * SQLite storage diagnostic for Preview and Dev.
 * Shows measured values and names anything that could not be read.
 */
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  formatSqliteProductDiagnostic,
  readLiveSqliteProductDiagnostic,
} from '@/lib/sqlitePreview/productDiagnostic';

export default function SqliteDiagnosticStockageScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [report, setReport] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await readLiveSqliteProductDiagnostic();
      setReport(formatSqliteProductDiagnostic(next));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'diagnostic_unavailable');
    } finally {
      setBusy(false);
    }
  };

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
      <Pressable
        onPress={() => void run()}
        disabled={busy}
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: colors.primary, opacity: busy ? 0.5 : pressed ? 0.85 : 1 },
        ]}
        testID="diagnostic-stockage-run"
      >
        <Text style={{ color: colors.primaryForeground, textAlign: 'center' }}>{t('storage.runDiagnostic')}</Text>
      </Pressable>
      {error ? <Text style={{ color: colors.destructive }}>{error}</Text> : null}
      {report ? (
        <View style={[styles.report, { borderColor: colors.border, backgroundColor: colors.card }]} testID="diagnostic-stockage-report">
          <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 20 }}>{report}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: DesignTokens.spacing.screenX, gap: 12 },
  button: {
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 14,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  report: { borderWidth: 1, borderRadius: DesignTokens.radius.md, padding: 12 },
});
