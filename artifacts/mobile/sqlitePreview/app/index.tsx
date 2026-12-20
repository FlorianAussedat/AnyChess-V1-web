import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { ModeCard } from '@/components/home/ModeCard';
import { BrandAssets, modeCardIllustration } from '@/constants/BrandAssets';
import { DesignTokens } from '@/constants/designTokens';
import {
  HORIZONTAL_LOGO_ART,
  HORIZONTAL_LOGO_CANVAS,
  artHeight,
  artWidth,
} from '@/constants/brandArtBounds';
import { MAIN_MODE_CARD_META } from '@/lib/app/mainModeCards';
import { formatAppVersionLabel } from '@/lib/app/version';
import type { MessageKey } from '@/lib/i18n/messages';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useGuestCopy } from '../components/useGuestCopy';

const OPEN_ROUTES: Record<string, string> = {
  classic: '/classic',
  openings: '/openings',
  parties: '/parties',
  blind: '/blind',
  puzzles: '/puzzles',
  visualisation: '/visualisation',
  'quiz-ouverture': '/quiz-ouverture',
};

export default function SqlitePreviewHome() {
  const colors = useColors();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();
  const { language, setGuestLanguage, t } = useGuestCopy();

  const logoArtW = artWidth(HORIZONTAL_LOGO_ART);
  const logoArtH = artHeight(HORIZONTAL_LOGO_ART);
  const logoVisibleWidth = Math.min(
    290,
    Math.max(120, width - DesignTokens.spacing.screenX * 2 - DesignTokens.minTouchTarget - 8),
  );
  const logoVisibleHeight = Math.round(logoVisibleWidth * (logoArtH / logoArtW));
  const logoImgWidth = Math.round(logoVisibleWidth / logoArtW);
  const logoImgHeight = Math.round(logoImgWidth * (HORIZONTAL_LOGO_CANVAS.height / HORIZONTAL_LOGO_CANVAS.width));

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.root,
        { paddingTop: topPad + DesignTokens.spacing.sm, paddingBottom: bottomPad + DesignTokens.spacing.md },
      ]}
      testID="home-scroll"
      accessibilityLabel="anychess-home"
    >
      <View style={styles.headerRow}>
        <View
          style={{ width: logoVisibleWidth, height: logoVisibleHeight, overflow: 'hidden' }}
          testID="home-horizontal-logo"
        >
          <Image
            source={BrandAssets.horizontalLogo}
            style={{
              position: 'absolute',
              left: -Math.round(HORIZONTAL_LOGO_ART.left * logoImgWidth),
              top: -Math.round(HORIZONTAL_LOGO_ART.top * logoImgHeight),
              width: logoImgWidth,
              height: logoImgHeight,
            }}
            contentFit="fill"
          />
        </View>
        <Pressable
          onPress={() => void setGuestLanguage(language === 'fr' ? 'en' : 'fr')}
          testID="sqlite-preview-language"
          accessibilityRole="button"
        >
          <Text style={{ color: colors.foreground, fontWeight: '700' }}>{language.toUpperCase()}</Text>
        </Pressable>
      </View>
      <View style={styles.cards}>
        {MAIN_MODE_CARD_META.map((mode) => (
          <ModeCard
            key={mode.id}
            modeId={mode.id}
            title={t(`modes.${mode.id}.title` as MessageKey)}
            description={t(`modes.${mode.id}.description` as MessageKey)}
            iconName={mode.iconName}
            illustration={modeCardIllustration(mode.id)}
            onPress={() => router.push(OPEN_ROUTES[mode.id] ?? '/')}
            testID={`menu-${mode.id}`}
          />
        ))}
      </View>
      <Pressable onPress={() => router.push('/records')} testID="menu-records">
        <Text style={{ color: colors.foreground, textAlign: 'center' }}>
          {language === 'fr' ? 'Progression et statistiques' : 'Progress and statistics'}
        </Text>
      </Pressable>
      <Text style={[styles.version, { color: colors.mutedForeground }]} testID="app-version-label">
        {formatAppVersionLabel('AnyChess', 'Beta', '0.0.9')}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { paddingHorizontal: DesignTokens.spacing.screenX, gap: DesignTokens.spacing.md },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  cards: { gap: DesignTokens.spacing.cardGap },
  version: { marginTop: DesignTokens.spacing.xs, textAlign: 'center', fontSize: 12 },
});
