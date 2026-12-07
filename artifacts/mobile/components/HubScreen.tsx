import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useColors } from '@/hooks/useColors';
import { useIsEclipseFocusActive } from '@/contexts/EclipseFocusTheme';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { DesignTokens } from '@/constants/designTokens';

type IntroProps = {
  title: string;
  subtitle?: string;
};

/**
 * Shared category heading used by every hub and by library screens
 * that keep the same hierarchy (back, then title, then a short lead).
 */
export function HubIntro({ title, subtitle }: IntroProps) {
  const colors = useColors();
  const eclipse = useIsEclipseFocusActive();
  return (
    <View style={styles.intro}>
      <Text
        style={[
          styles.title,
          eclipse ? styles.titleEclipse : null,
          { color: colors.foreground },
        ]}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

type Props = {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  children: React.ReactNode;
  showSound?: boolean;
};

/**
 * Family A shell — navigation / mode menu screens.
 */
export function HubScreen({ title, subtitle, onBack, children, showSound = false }: Props) {
  const colors = useColors();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.root,
        { paddingTop: topPad + 12, paddingBottom: bottomPad + 20 },
      ]}
    >
      <ScreenHeader onBack={onBack} showSound={showSound} />
      <HubIntro title={title} subtitle={subtitle} />
      <View style={styles.cards}>{children}</View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: DesignTokens.spacing.xl - 2,
    gap: DesignTokens.spacing.lg,
  },
  intro: { gap: DesignTokens.spacing.sm },
  title: {
    fontSize: DesignTokens.typography.title,
    fontFamily: DesignTokens.typography.weightBold,
    lineHeight: 30,
  },
  titleEclipse: {
    fontSize: 26,
    lineHeight: 32,
  },
  subtitle: {
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightRegular,
    lineHeight: 22,
  },
  cards: { gap: DesignTokens.spacing.md },
});
