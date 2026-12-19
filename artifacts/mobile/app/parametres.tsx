import { GeneralMenu } from '@/components/navigation/GeneralMenu';
/**
 * Paramètres — app preferences (language, notation, voice, coords, dictation pace).
 */
import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { navigateMainTab } from '@/lib/navigation/routes';
import { useRouter, usePathname } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useAudioSettings } from '@/hooks/useAudioSettings';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { useCloudAccount } from '@/hooks/useCloudAccount';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ProfilNavRow } from '@/components/profil/ProfilNavRow';
import { BooleanSettingRow } from '@/components/ui/BooleanSettingRow';
import { OptionChip } from '@/components/ui/OptionChip';
import { PuzzleRatingBandSlider } from '@/components/puzzles/PuzzleRatingBandSlider';
import { PuzzleFilterChip } from '@/components/puzzles/PuzzleFilterChip';
import {
  APP_LANGUAGE_OPTIONS,
  DICTATION_PACES,
  type DictationPace,
} from '@/lib/preferences';
import { setAuthReturn } from '@/lib/cloud/authReturn';
import { formatAppVersionLabel } from '@/lib/app/version';
import { getPuzzleRatingBand } from '@/lib/puzzles';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { StrengthBandSlider } from '@/components/ui/StrengthBandSlider';
import {
  PgnTranslationSettingsSection,
  PgnTranslationTechnicalDiagnostic,
} from '@/components/pgn/PgnTranslationSettingsSection';
import { VoskTechnicalDiagnostic } from '@/components/speech/VoskTechnicalDiagnostic';
import { PreviewSqliteActivationSection } from '@/components/settings/PreviewSqliteActivationSection';
import type { MessageKey } from '@/lib/i18n/messages';

type EditorKind =
  null | 'visualDifficulty' | 'blindDifficulty' | 'stockfishStrength';

const PACE_LABEL_KEYS: Record<DictationPace, MessageKey> = {
  slow: 'settings.paceSlow',
  quiteSlow: 'settings.paceQuiteSlow',
  medium: 'settings.paceMedium',
  quiteFast: 'settings.paceQuiteFast',
  fast: 'settings.paceFast',
};

export default function ParametresScreen() {
  const colors = useColors();
  const pathname = usePathname();
  const router = useRouter();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();
  const { voiceEnabled, toggleVoice } = useAudioSettings();
  const { showCoordinates, toggleCoordinates } = useBoardCoordinates();
  const {
    language,
    chessNotation,
    dictationPace,
    visualProblemDifficulty,
    blindProblemDifficulty,
    stockfishStrengthBandId,
    updatePreferences,
    resetPreferences,
  } = usePreferences();
  const { t } = useTranslation();
  const cloud = useCloudAccount();

  const [editor, setEditor] = useState<EditorKind>(null);
  const [voiceTestLabel, setVoiceTestLabel] = useState<string | null>(null);
  const [voiceTestBusy, setVoiceTestBusy] = useState(false);

  const notationLabel =
    chessNotation === 'en' ? t('profil.notationEn') : t('profil.notationFr');
  const strengthLabel = getStrengthBand(stockfishStrengthBandId).label;

  const resetPrefs = () => {
    confirmAction(
      t('profil.resetPrefsTitle'),
      t('profil.resetPrefsBody'),
      () => {
        void resetPreferences();
      },
      { destructive: true, confirmLabel: t('profil.reset') },
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.page,
        {
          paddingTop: topPad + DesignTokens.spacing.xl,
          paddingBottom: bottomPad + DesignTokens.spacing.xl,
        },
      ]}
      testID="parametres-screen"
      keyboardShouldPersistTaps="handled"
    >
      <ScreenHeader
        trailing={<GeneralMenu />}
        title={t('settings.title')}
        backTestID="parametres-back"
      />

      {cloud.sessionReady && !cloud.user ? (
        <View
          style={[
            styles.notice,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
          testID="parametres-guest-notice"
        >
          <Text style={[styles.noticeText, { color: colors.mutedForeground }]}>
            {t('guest.settingsNotice')}
          </Text>
          <Pressable
            testID="parametres-sign-in"
            onPress={() => {
              setAuthReturn('/parametres');
              navigateMainTab(router, pathname, '/utilisateur');
            }}
            style={({ pressed }) => [
              styles.noticeBtn,
              { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Text
              style={{
                color: colors.primary,
                fontFamily: DesignTokens.typography.weightSemiBold,
              }}
            >
              {t('cloud.signIn')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.languageNotation')}
      </Text>
      <View style={styles.section}>
        <View
          testID="profil-row-language"
          style={[
            styles.languageCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.languageTitle, { color: colors.foreground }]}>
            {t('profil.language')}
          </Text>
          <View style={styles.chipWrap}>
            {APP_LANGUAGE_OPTIONS.map((opt) => (
              <OptionChip
                key={opt.id}
                label={opt.nativeName}
                active={language === opt.id}
                onPress={() => {
                  void updatePreferences({ language: opt.id });
                }}
                testID={`profil-lang-${opt.id}`}
                accessibilityLabel={opt.nativeName}
              />
            ))}
          </View>
        </View>
        <Text
          testID="profil-row-notation"
          style={{ color: colors.mutedForeground }}
        >
          {notationLabel}
        </Text>
        <Text style={{ color: colors.mutedForeground }}>
          {t('settings.languageUnifiedHint')}
        </Text>
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.boardDisplay')}
      </Text>
      <BooleanSettingRow
        label={t('profil.coordinates')}
        value={showCoordinates}
        onToggle={() => {
          void toggleCoordinates();
        }}
        testID="profil-pref-coordinates"
      />

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.voiceDictation')}
      </Text>
      <View style={styles.section}>
        <BooleanSettingRow
          label={t('profil.voice')}
          value={voiceEnabled}
          onToggle={() => {
            void toggleVoice();
          }}
          activeIcon="volume-high"
          inactiveIcon="volume-mute"
          testID="profil-pref-voice"
        />
        <Pressable
          testID="parametres-test-voice"
          disabled={voiceTestBusy || !voiceEnabled}
          onPress={() => {
            setVoiceTestBusy(true);
            setVoiceTestLabel(null);
            void import('@/services/SpeechService')
              .then(({ speechService }) =>
                speechService.testVoice(t('settings.testVoicePhrase')),
              )
              .then(() => setVoiceTestLabel(t('settings.testVoiceOk')))
              .catch((err) => {
                const msg = err instanceof Error ? err.message : String(err);
                if (msg === 'cancelled') return;
                setVoiceTestLabel(t('settings.testVoiceFail'));
              })
              .finally(() => setVoiceTestBusy(false));
          }}
          style={({ pressed }) => [
            styles.testVoiceBtn,
            {
              borderColor: colors.border,
              backgroundColor: colors.secondary,
              opacity: !voiceEnabled || voiceTestBusy ? 0.45 : pressed ? 0.75 : 1,
            },
          ]}
        >
          <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
            {t('settings.testVoice')}
          </Text>
        </Pressable>
        {voiceTestLabel ? (
          <Text
            testID="parametres-test-voice-status"
            style={{ color: colors.mutedForeground, fontSize: 13 }}
          >
            {voiceTestLabel}
          </Text>
        ) : null}
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.dictationPace')}
      </Text>
      <Text
        style={{
          color: colors.mutedForeground,
          fontSize: 12,
          fontFamily: DesignTokens.typography.weightRegular,
        }}
      >
        {t('settings.dictationPaceDesc')}
      </Text>
      <View style={styles.chipWrap} testID="parametres-pace-section">
        {DICTATION_PACES.map((pace) => (
          <OptionChip
            key={pace}
            label={t(PACE_LABEL_KEYS[pace])}
            active={dictationPace === pace}
            onPress={() => {
              void updatePreferences({ dictationPace: pace });
            }}
            testID={`parametres-pace-${pace}`}
            accessibilityLabel={t(PACE_LABEL_KEYS[pace])}
          />
        ))}
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.defaultDifficulties')}
      </Text>
      <Text style={{ color: colors.mutedForeground }}>
        {t('settings.sessionDifficultyHint')}
      </Text>
      <View style={styles.section}>
        <ProfilNavRow
          label={t('settings.visualProblemDifficulty')}
          value={
            visualProblemDifficulty === 'all'
              ? t('puzzle.bandRandomAll')
              : getPuzzleRatingBand(visualProblemDifficulty).label
          }
          onPress={() => setEditor('visualDifficulty')}
          testID="profil-row-visual-difficulty"
        />
        <ProfilNavRow
          label={t('settings.blindProblemDifficulty')}
          value={
            blindProblemDifficulty === 'all'
              ? t('puzzle.bandRandomAll')
              : getPuzzleRatingBand(blindProblemDifficulty).label
          }
          onPress={() => setEditor('blindDifficulty')}
          testID="profil-row-blind-difficulty"
        />
      </View>

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.engineStrength')}
      </Text>
      <View style={styles.section}>
        <ProfilNavRow
          label={t('settings.stockfishStrength')}
          value={strengthLabel}
          onPress={() => setEditor('stockfishStrength')}
          testID="profil-row-stockfish-strength"
        />
      </View>

      <PgnTranslationSettingsSection />

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.backupSection')}
      </Text>
      <View style={styles.section}>
        <ProfilNavRow
          label={t('mesData.subtitle')}
          onPress={() => router.push('/mes-donnees')}
          testID="parametres-mes-donnees"
        />
        <ProfilNavRow
          label={t('backup.subtitle')}
          onPress={() => router.push('/sauvegardes')}
          testID="parametres-sauvegardes"
        />
        <ProfilNavRow
          label={t('storage.title')}
          onPress={() => router.push('/diagnostic-stockage')}
          testID="parametres-diagnostic-stockage"
        />
      </View>

      <PreviewSqliteActivationSection />

      <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
        {t('settings.resetSection')}
      </Text>
      <View style={styles.dangerZone}>
        <Pressable
          onPress={resetPrefs}
          testID="profil-reset-prefs"
          style={({ pressed }) => [
            styles.dangerBtn,
            { borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text
            style={{
              color: colors.mutedForeground,
              fontFamily: DesignTokens.typography.weightSemiBold,
            }}
          >
            {t('profil.resetPrefs')}
          </Text>
        </Pressable>
      </View>

      {typeof __DEV__ !== 'undefined' && __DEV__ ? (
        <PgnTranslationTechnicalDiagnostic />
      ) : null}
      <VoskTechnicalDiagnostic />

      <Modal
        visible={editor === 'visualDifficulty' || editor === 'blindDifficulty'}
        transparent
        animationType="fade"
        onRequestClose={() => setEditor(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <ScrollView contentContainerStyle={styles.modalContent}>
              <PuzzleRatingBandSlider
                bandId={
                  editor === 'blindDifficulty'
                    ? blindProblemDifficulty
                    : visualProblemDifficulty
                }
                onBandIdChange={(bandId) => {
                  void updatePreferences(
                    editor === 'blindDifficulty'
                      ? { blindProblemDifficulty: bandId }
                      : { visualProblemDifficulty: bandId },
                  );
                }}
                label={
                  editor === 'blindDifficulty'
                    ? t('settings.blindProblemDifficulty')
                    : t('settings.visualProblemDifficulty')
                }
                testID={
                  editor === 'blindDifficulty'
                    ? 'profil-blind-difficulty-slider'
                    : 'profil-visual-difficulty-slider'
                }
              />
              <View style={styles.chipWrap}>
                <PuzzleFilterChip
                  label={t('puzzle.randomAll')}
                  active={
                    (editor === 'blindDifficulty'
                      ? blindProblemDifficulty
                      : visualProblemDifficulty) === 'all'
                  }
                  onPress={() => {
                    void updatePreferences(
                      editor === 'blindDifficulty'
                        ? { blindProblemDifficulty: 'all' }
                        : { visualProblemDifficulty: 'all' },
                    );
                  }}
                />
              </View>
              <Pressable
                onPress={() => setEditor(null)}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.primary, alignSelf: 'stretch' },
                ]}
                testID="profil-difficulty-done"
              >
                <Text
                  style={{
                    color: colors.primaryForeground,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                    textAlign: 'center',
                  }}
                >
                  {t('common.close')}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Modal
        visible={editor === 'stockfishStrength'}
        transparent
        animationType="fade"
        onRequestClose={() => setEditor(null)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <ScrollView contentContainerStyle={styles.modalContent}>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>
                {t('settings.stockfishStrength')}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {t('settings.stockfishStrengthHint')}
              </Text>
              <StrengthBandSlider
                bandId={stockfishStrengthBandId}
                onBandIdChange={(bandId) => {
                  void updatePreferences({ stockfishStrengthBandId: bandId });
                }}
                testID="profil-stockfish-strength-slider"
              />
              <Pressable
                onPress={() => setEditor(null)}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.primary, alignSelf: 'stretch' },
                ]}
                testID="profil-stockfish-strength-done"
              >
                <Text
                  style={{
                    color: colors.primaryForeground,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                    textAlign: 'center',
                  }}
                >
                  {t('common.close')}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
      <Text
        style={[styles.version, { color: colors.mutedForeground }]}
        testID="parametres-app-version"
        accessibilityLabel={formatAppVersionLabel()}
      >
        {formatAppVersionLabel()}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: DesignTokens.spacing.md,
  },
  sectionLabel: {
    marginTop: DesignTokens.spacing.sm,
    fontSize: 11,
    letterSpacing: 0.6,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  section: { gap: 8 },
  testVoiceBtn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  notice: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    gap: 8,
  },
  noticeText: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  noticeBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  languageCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    gap: 10,
  },
  languageTitle: {
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  dangerZone: { gap: 8, marginTop: DesignTokens.spacing.sm },
  version: {
    marginTop: DesignTokens.spacing.lg,
    textAlign: 'center',
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  dangerBtn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.lg,
    maxHeight: '90%',
  },
  modalContent: {
    padding: DesignTokens.spacing.lg,
    gap: DesignTokens.spacing.md,
  },
  modalTitle: {
    fontSize: 17,
    fontFamily: DesignTokens.typography.weightBold,
  },
  modalBtn: {
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
