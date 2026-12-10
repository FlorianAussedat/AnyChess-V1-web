/**
 * Preview/Dev Vosk diagnostic: copyable native report, build SHA, and a
 * model-only wipe/reinstall without touching other user data.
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
import { wipeOfflineModel } from '@/lib/speech/offlineModelSession';
import { activeDictationLanguage } from '@/lib/speech/voskModels';
import { preferencesStore } from '@/lib/preferences';

const APP_CLIENT = process.env.EXPO_PUBLIC_APP_CLIENT ?? '';
const SHOW_DIAGNOSTIC =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  APP_CLIENT === 'dev' ||
  APP_CLIENT === 'preview';

function readGitSha(): string {
  const extra = Constants.expoConfig?.extra as { gitSha?: string } | undefined;
  return (
    extra?.gitSha ||
    process.env.EAS_BUILD_GIT_COMMIT_HASH ||
    process.env.EXPO_PUBLIC_GIT_SHA ||
    'unknown'
  );
}

function enrichReport(report: VoskNativeDiag): VoskNativeDiag {
  const gitSha = readGitSha();
  const extra = {
    appVersion: Constants.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'n/a',
    appBuild: Constants.nativeBuildVersion ?? 'n/a',
    expoSdk: Constants.expoConfig?.sdkVersion ?? 'n/a',
  };
  return {
    ...report,
    packageName: report.packageName || String(Constants.expoConfig?.android?.package ?? ''),
    variant: report.variant || APP_CLIENT || 'unknown',
    gitSha,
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
  const [wipeNote, setWipeNote] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setCopied(false);
    setWipeNote(null);
    try {
      const native = getVoskModule();
      if (!native?.diagnoseAll) {
        setText(
          [
            t('speech.voskDiagMissing'),
            `gitSha=${readGitSha()}`,
            `package=${Constants.expoConfig?.android?.package ?? 'n/a'}`,
            `variant=${APP_CLIENT || 'unknown'}`,
            `versionCode=${Constants.nativeBuildVersion ?? 'n/a'}`,
          ].join('\n'),
        );
        return;
      }
      const report = enrichReport(await native.diagnoseAll(true));
      setText(formatVoskDiagnostic(report));
    } catch (err) {
      setText(
        [
          `diagnoseAll failed: ${err instanceof Error ? err.message : String(err)}`,
          `gitSha=${readGitSha()}`,
        ].join('\n'),
      );
    } finally {
      setBusy(false);
    }
  };

  const wipeActiveModel = () => {
    const language = activeDictationLanguage(preferencesStore.getPreferences());
    const ok = wipeOfflineModel(language, false);
    setWipeNote(
      ok
        ? t('speech.voskDiagWipeDone', { lang: language === 'en' ? 'English' : 'français' })
        : t('speech.voskDiagWipeFailed'),
    );
    void run();
  };

  useEffect(() => {
    if (!SHOW_DIAGNOSTIC || Platform.OS !== 'android') return;
    if (startOpen) void run();
    // Intentionally once on mount when the dedicated screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startOpen]);

  if (!SHOW_DIAGNOSTIC || Platform.OS !== 'android') return null;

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
          <Text style={[styles.meta, { color: colors.mutedForeground }]}>
            {`SHA ${readGitSha()} · vc ${Constants.nativeBuildVersion ?? '?'}`}
          </Text>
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
          {wipeNote ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>{wipeNote}</Text>
          ) : null}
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
            <Pressable
              onPress={wipeActiveModel}
              disabled={busy}
              testID="parametres-vosk-diag-wipe"
              style={({ pressed }) => [
                styles.btn,
                { borderColor: colors.border, opacity: pressed || busy ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {t('speech.voskDiagWipe')}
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
  meta: {
    fontFamily: DesignTokens.typography.weightRegular,
    fontSize: 12,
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
