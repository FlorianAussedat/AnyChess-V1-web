/**
 * Menu — Défends la nulle / Entraînement aux finales.
 * Hierarchy: one full-width hero card, then two equal square cards.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { ChessScreenScaffold } from '@/components/game/ChessScreenScaffold';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  getFinishedIds,
  getVarietyContext,
  isRuntimePoolEmpty,
  listDefendDrawFavorites,
  pickNewPosition,
} from '@/lib/endgameTraining';
import { getSharedStockfishRuntime } from '@/lib/engines/runtime';

export default function EndgameTrainingMenuScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const poolEmpty = isRuntimePoolEmpty();
  const [poolExhausted, setPoolExhausted] = useState(false);
  const [reviewCount, setReviewCount] = useState(0);

  useEffect(() => {
    getSharedStockfishRuntime().prewarm();
    void listDefendDrawFavorites().then((rows) => setReviewCount(rows.length));
  }, []);

  const startNew = async () => {
    if (poolEmpty) return;
    const finished = await getFinishedIds();
    const variety = await getVarietyContext();
    const pos = pickNewPosition(finished, variety.recentFamilies, variety.recentSignatures);
    if (!pos) {
      setPoolExhausted(true);
      return;
    }
    router.push(
      `/puzzles/defends-nulle-play?positionId=${encodeURIComponent(pos.id)}&source=new` as Href,
    );
  };

  // Two equal squares side by side with gap; clamp for narrow phones.
  const squareSide = Math.max(
    132,
    Math.min(180, Math.floor((width - DesignTokens.spacing.screenX * 2 - DesignTokens.spacing.md) / 2)),
  );

  return (
    <ChessScreenScaffold
      title={t('quiz.defendsNullePageTitle')}
      testID="endgame-training-menu"
    >
      <Pressable
        testID="endgame-card-new"
        onPress={() => void startNew()}
        disabled={poolEmpty}
        accessibilityRole="button"
        accessibilityState={{ disabled: poolEmpty }}
        style={({ pressed }) => [
          styles.heroCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: poolEmpty ? 0.45 : pressed ? 0.8 : 1,
          },
        ]}
      >
        <View style={[styles.heroIcon, { backgroundColor: colors.secondary }]}>
          <Text style={[styles.heroGlyph, { color: colors.primary }]} accessibilityLabel="♔">
            ♔
          </Text>
        </View>
        <View style={styles.heroText}>
          <Text style={[styles.heroTitle, { color: colors.primary }]}>
            {t('quiz.ddNewFinale')}
          </Text>
          <Text style={[styles.heroSubtitle, { color: colors.mutedForeground }]}>
            {t('quiz.ddNewFinaleSubtitle')}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={22} color={colors.mutedForeground} />
      </Pressable>

      <View style={styles.row}>
        <Pressable
          testID="endgame-card-history"
          onPress={() => router.push('/puzzles/defends-nulle-history' as Href)}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.squareCard,
            {
              width: squareSide,
              height: squareSide,
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <View style={[styles.squareIcon, { backgroundColor: colors.secondary }]}>
            <Ionicons name="time-outline" size={28} color={colors.primary} />
          </View>
          <Text style={[styles.squareTitle, { color: colors.foreground }]} numberOfLines={2}>
            {t('quiz.ddHistory')}
          </Text>
          <Text style={[styles.squareSubtitle, { color: colors.mutedForeground }]} numberOfLines={2}>
            {t('quiz.ddHistorySubtitle')}
          </Text>
        </Pressable>

        <Pressable
          testID="endgame-card-review"
          onPress={() => router.push('/puzzles/defends-nulle-favorites' as Href)}
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.squareCard,
            {
              width: squareSide,
              height: squareSide,
              backgroundColor: colors.card,
              borderColor: colors.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <View style={[styles.squareIcon, { backgroundColor: colors.secondary }]}>
            <Ionicons name="bookmark-outline" size={28} color={colors.primary} />
          </View>
          <Text style={[styles.squareTitle, { color: colors.foreground }]} numberOfLines={2}>
            {t('quiz.ddReviewFinales')}
            {reviewCount > 0 ? ` (${reviewCount})` : ''}
          </Text>
          <Text style={[styles.squareSubtitle, { color: colors.mutedForeground }]} numberOfLines={2}>
            {t('quiz.ddReviewSubtitle')}
          </Text>
        </Pressable>
      </View>

      {poolEmpty && (
        <View style={styles.emptyBox} testID="endgame-pool-preparing">
          <Text style={{ color: colors.mutedForeground, lineHeight: 20 }}>
            {t('quiz.endgamePoolPreparing')}
          </Text>
        </View>
      )}

      {poolExhausted && !poolEmpty && (
        <View style={styles.emptyBox} testID="endgame-pool-exhausted">
          <Text style={{ color: colors.mutedForeground, lineHeight: 20 }}>
            {t('quiz.endgamePoolExhausted')}
          </Text>
        </View>
      )}
    </ChessScreenScaffold>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.md,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: DesignTokens.spacing.md,
    paddingHorizontal: DesignTokens.spacing.md,
    minHeight: 108,
  },
  heroIcon: {
    width: 64,
    height: 64,
    borderRadius: DesignTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroGlyph: {
    fontSize: 34,
    lineHeight: 40,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  heroText: { flex: 1, minWidth: 0, gap: 4 },
  heroTitle: {
    fontSize: 18,
    fontFamily: DesignTokens.typography.weightSemiBold,
    lineHeight: 24,
  },
  heroSubtitle: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightRegular,
    lineHeight: 20,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: DesignTokens.spacing.md,
    marginTop: DesignTokens.spacing.sm,
  },
  squareCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: DesignTokens.spacing.sm,
  },
  squareIcon: {
    width: 52,
    height: 52,
    borderRadius: DesignTokens.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  squareTitle: {
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textAlign: 'center',
    lineHeight: 20,
  },
  squareSubtitle: {
    fontSize: 12,
    fontFamily: DesignTokens.typography.weightRegular,
    textAlign: 'center',
    lineHeight: 16,
  },
  emptyBox: {
    marginTop: DesignTokens.spacing.md,
    gap: DesignTokens.spacing.sm,
  },
});
