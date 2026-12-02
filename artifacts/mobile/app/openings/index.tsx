import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { HubIntro } from '@/components/HubScreen';
import { HubModeCard } from '@/components/HubModeCard';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OpeningEmptyState } from '@/components/openings/OpeningEmptyState';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { DesignTokens } from '@/constants/designTokens';

export default function OpeningsHub() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { ready, folders, error } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();

  const empty = folders.length === 0;

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
    >
      <ScreenHeader backTestID="openings-back" />
      <HubIntro title={t('openings.title')} subtitle={t('openings.hubLead')} />

      {!access.ready || !ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : error ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: colors.destructive }]}>{error}</Text>
        </View>
      ) : empty ? (
        <OpeningEmptyState
          onCreateFolder={() => router.push('/openings/manage' as Href)}
        />
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          <HubModeCard
            title={t('openings.review')}
            description={t('openings.hubReviewHint')}
            iconName="refresh"
            onPress={() => router.push('/openings/review' as Href)}
            testID="openings-hub-review"
          />
          <HubModeCard
            title={t('openings.learn')}
            description={t('openings.hubLearnHint')}
            iconName="book-outline"
            onPress={() => router.push('/openings/learn' as Href)}
            testID="openings-hub-learn"
          />
          <HubModeCard
            title={t('openings.statsTitle')}
            description={t('openings.hubStatsHint')}
            iconName="stats-chart-outline"
            onPress={() => router.push('/openings/stats' as Href)}
            testID="openings-hub-stats"
          />
          <HubModeCard
            title={t('openings.treeTitle')}
            description={t('openings.hubTreeHint')}
            iconName="git-network-outline"
            onPress={() => router.push('/openings/tree' as Href)}
            testID="openings-hub-tree"
          />
        </ScrollView>
      )}

      {access.signedIn ? <Pressable
        onPress={() => router.push('/openings/manage' as Href)}
        style={({ pressed }) => [
          styles.manageBtn,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: pressed ? 0.75 : 1,
          },
        ]}
        testID="openings-manage-pgn-btn"
      >
        <Ionicons name="folder-open-outline" size={18} color={colors.primary} />
        <Text style={[styles.manageLabel, { color: colors.foreground }]}>
          {t('openings.managePgn')}
        </Text>
        <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
      </Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
    gap: DesignTokens.spacing.lg,
  },
  list: { gap: DesignTokens.spacing.md, paddingBottom: 8, flexGrow: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 28,
  },
  emptyTitle: {
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
    textAlign: 'center',
  },
  manageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  manageLabel: {
    flex: 1,
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
});
