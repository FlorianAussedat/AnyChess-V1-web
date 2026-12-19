/**
 * Autonomous read-only storage diagnostic.
 * Independent of sync, sign-in and workspace admission.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { rawAsyncKeyValueStorage } from '@/lib/storage/AsyncKeyValueStorage';
import {
  autonomousDiagnosticText,
  runAutonomousStorageDiagnostic,
} from '@/lib/storage/autonomousDiagnostic';
import { probeNativeStorageFiles } from '@/lib/storage/physicalStorageProbe';
import { storageReportText } from '@/lib/storage/storageReportText';
import { copyToClipboard } from '@/lib/clipboard';
import { fileTransferRuntime } from '@/lib/files/chessFileTransfer';

export default function DiagnosticStockageScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [reportText, setReportText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setProgress(t('storage.progressStart'));
    try {
      const physical = await probeNativeStorageFiles();
      const report = await runAutonomousStorageDiagnostic({
        storage: rawAsyncKeyValueStorage,
        probe: {
          asyncStorage: async () => physical.asyncStorage,
          openingsDb: async () => physical.openingsDb,
        },
        onProgress: (p) => {
          setProgress(
            t('storage.progressScan', { done: p.done, total: p.total }),
          );
        },
      });
      const body = report.storage
        ? storageReportText(report.storage, t)
        : t('storage.partialUnavailable');
      setReportText(autonomousDiagnosticText(report, body));
    } catch {
      setError(t('cloud.storageDiagnosticsUnavailable'));
    } finally {
      setBusy(false);
      setProgress(null);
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
        subtitle={t('storage.autonomousSubtitle')}
        backTestID="diagnostic-stockage-back"
      />
      <Text style={{ color: colors.mutedForeground }}>
        {t('storage.autonomousNote')}
      </Text>
      <Pressable
        onPress={() => void run()}
        disabled={busy}
        style={[styles.btn, { backgroundColor: colors.primary, opacity: busy ? 0.5 : 1 }]}
        testID="diagnostic-stockage-run"
      >
        <Text style={{ color: colors.primaryForeground, textAlign: 'center' }}>
          {t('cloud.storageDiagnostics')}
        </Text>
      </Pressable>
      {busy ? (
        <View style={styles.row}>
          <ActivityIndicator color={colors.primary} />
          <Text style={{ color: colors.mutedForeground }}>
            {progress ?? t('storage.progressStart')}
          </Text>
        </View>
      ) : null}
      {error ? (
        <Text style={{ color: colors.destructive }} testID="diagnostic-stockage-error">
          {error}
        </Text>
      ) : null}
      {reportText ? (
        <View
          style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID="diagnostic-stockage-report"
        >
          <Text style={{ color: colors.foreground }}>{reportText}</Text>
          <Pressable
            onPress={() => void copyToClipboard(reportText)}
            testID="diagnostic-stockage-copy"
          >
            <Text style={{ color: colors.primary }}>{t('storage.copyReport')}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              void fileTransferRuntime().shareText(reportText);
            }}
            testID="diagnostic-stockage-share"
          >
            <Text style={{ color: colors.primary }}>{t('storage.shareReport')}</Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: DesignTokens.spacing.screenX, gap: 12 },
  btn: {
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 14,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  card: { borderWidth: 1, borderRadius: DesignTokens.radius.md, padding: 12, gap: 10 },
});
