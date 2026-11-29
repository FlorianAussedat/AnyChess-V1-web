/**
 * Dev-only Vosk diagnostic: runs native diagnoseAll(probeLoad=true) and lets
 * the person copy the report without ADB.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { copyToClipboard } from '@/lib/clipboard';
import { getVoskModule } from '@/lib/speech/androidDictation';
import { formatVoskDiagnostic, type VoskNativeDiag } from '@/lib/speech/voskDiagnostic';

const IS_DEV_BUILD =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  process.env.EXPO_PUBLIC_APP_CLIENT === 'dev';

function enrichReport(report: VoskNativeDiag): VoskNativeDiag {
  const extra = {
    appVersion: Constants.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'n/a',
    appBuild: Constants.nativeBuildVersion ?? 'n/a',
    expoSdk: Constants.expoConfig?.sdkVersion ?? 'n/a',
  };
  return {
    ...report,
    // Keep the typed payload; formatter ignores unknown keys via explicit fields.
    packageName: report.packageName || String(Constants.expoConfig?.android?.package ?? ''),
    variant: report.variant || String(process.env.EXPO_PUBLIC_APP_CLIENT ?? 'unknown'),
    // Stash build metadata into device line when native omitted it.
    device: report.device
      ? `${report.device} | app=${extra.appVersion}(${extra.appBuild}) sdk=${extra.expoSdk}`
      : `app=${extra.appVersion}(${extra.appBuild}) sdk=${extra.expoSdk}`,
  };
}

export function VoskTechnicalDiagnostic({ startOpen = false }: { startOpen?: boolean }) {
  const colors = useColors();
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setBusy(true);
    setCopied(false);
    try {
      const native = getVoskModule();
      if (!native?.diagnoseAll) {
        setText(t('speech.voskDiagMissing'));
        return;
      }
      const report = enrichReport(await native.diagnoseAll(true));
      setText(formatVoskDiagnostic(report));
    } catch (err) {
      setText(`diagnoseAll failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!IS_DEV_BUILD || Platform.OS !== 'android') return;
    if (startOpen) void run();
    // Intentionally once on mount when the dedicated Dev screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startOpen]);

  if (!IS_DEV_BUILD || Platform.OS !== 'android') return null;

  return (
    <View style={styles.wrap} testID="parametres-vosk-diagnostic">
      <Pressable
        onPress={() => {
          setOpen((value) => !value);
          if (!open && !text) void run();
        }}
        testID="parametres-vosk-diagnostic-link"
        accessibilityRole="button"
      >
        <Text style={[styles.link, { color: colors.mutedForeground }]}>
          {t('speech.voskDiagTitle')}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.details}>
          {busy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={{ color: colors.mutedForeground }}>{t('speech.voskDiagBusy')}</Text>
            </View>
          ) : (
            <Text
              selectable
              style={[styles.mono, { color: colors.foreground, backgroundColor: colors.card }]}
              testID="parametres-vosk-diag-text"
            >
              {text || t('speech.voskDiagMissing')}
            </Text>
          )}
          <View style={styles.row}>
            <Pressable
              onPress={() => void run()}
              disabled={busy}
              testID="parametres-vosk-diag-run"
              style={({ pressed }) => [
                styles.btn,
                { borderColor: colors.border, opacity: pressed || busy ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {t('speech.voskDiagRun')}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (!text) return;
                void copyToClipboard(text).then((ok) => {
                  if (ok) {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }
                });
              }}
              disabled={busy || !text}
              testID="parametres-vosk-diag-copy"
              style={({ pressed }) => [
                styles.btn,
                { borderColor: colors.border, opacity: pressed || busy || !text ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {copied ? t('speech.voskDiagCopied') : t('speech.voskDiagCopy')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: DesignTokens.spacing.md,
    gap: 8,
  },
  link: {
    fontFamily: DesignTokens.typography.weightSemiBold,
    fontSize: 14,
  },
  details: {
    gap: 10,
  },
  busyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  mono: {
    fontFamily: 'Inter_400Regular',
    fontSize: 11,
    lineHeight: 16,
    padding: 10,
    borderRadius: DesignTokens.radius.sm,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  btn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
