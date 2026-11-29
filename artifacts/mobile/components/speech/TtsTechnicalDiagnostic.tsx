/**
 * Copyable TTS diagnostic in Settings (Dev / Preview / __DEV__).
 */
import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { copyToClipboard } from '@/lib/clipboard';
import { getVoskModule } from '@/lib/speech/androidDictation';
import {
  buildTtsSnapshot,
  formatTtsDiagnostic,
} from '@/lib/speech/ttsDiagnostic';
import { speechLocaleForLanguage } from '@/lib/i18n';
import { preferencesStore } from '@/lib/preferences';
import { audioSettings } from '@/services/AudioSettings';
import { speechService } from '@/services/SpeechService';

const APP_CLIENT = process.env.EXPO_PUBLIC_APP_CLIENT ?? '';
const SHOW =
  (typeof __DEV__ !== 'undefined' && __DEV__) ||
  APP_CLIENT === 'dev' ||
  APP_CLIENT === 'preview';

export function TtsTechnicalDiagnostic() {
  const colors = useColors();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);

  if (!SHOW) return null;

  const run = async () => {
    setBusy(true);
    setCopied(false);
    try {
      await speechService.refreshVoices();
      const prefs = preferencesStore.getPreferences();
      const locale = speechLocaleForLanguage(prefs.language);
      let voskHint = Platform.OS === 'android' ? 'module-check' : 'n/a';
      try {
        const native = getVoskModule();
        if (!native) voskHint = 'vosk-module-absent';
        else if (native.isModelBusy?.()) voskHint = 'modelBusy=true';
        else if (native.isModelReady?.()) voskHint = 'engineReady=true';
        else voskHint = 'engineReady=false';
      } catch {
        voskHint = 'vosk-probe-failed';
      }
      const snapshot = buildTtsSnapshot({
        voiceEnabled: audioSettings.isVoiceEnabled(),
        appLanguage: prefs.language,
        speechLocale: locale,
        voskListeningHint: voskHint,
      });
      setText(formatTtsDiagnostic(snapshot));
    } catch (err) {
      setText(`tts-diagnostic-failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap} testID="parametres-tts-diagnostic">
      <Pressable
        onPress={() => {
          setOpen((value) => !value);
          if (!open && !text) void run();
        }}
        testID="parametres-tts-diagnostic-link"
        accessibilityRole="button"
      >
        <Text style={[styles.link, { color: colors.mutedForeground }]}>
          {t('speech.ttsDiagTitle')}
        </Text>
      </Pressable>
      {open ? (
        <View style={styles.details}>
          {busy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color={colors.primary} />
              <Text style={{ color: colors.mutedForeground }}>{t('speech.ttsDiagBusy')}</Text>
            </View>
          ) : (
            <Text
              selectable
              style={[styles.mono, { color: colors.foreground, backgroundColor: colors.card }]}
              testID="parametres-tts-diag-text"
            >
              {text || '—'}
            </Text>
          )}
          <View style={styles.row}>
            <Pressable
              onPress={() => void run()}
              disabled={busy}
              testID="parametres-tts-diag-run"
              style={({ pressed }) => [
                styles.btn,
                { borderColor: colors.border, opacity: pressed || busy ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {t('speech.ttsDiagRun')}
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
              testID="parametres-tts-diag-copy"
              style={({ pressed }) => [
                styles.btn,
                { borderColor: colors.border, opacity: pressed || busy || !text ? 0.6 : 1 },
              ]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {copied ? t('speech.ttsDiagCopied') : t('speech.voskDiagCopy')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 8 },
  link: { fontSize: 14, textDecorationLine: 'underline' },
  details: { marginTop: 8, gap: 8 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mono: {
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    fontSize: 11,
    lineHeight: 15,
    padding: 10,
    borderRadius: 8,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  btn: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
});
