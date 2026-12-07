/**
 * Openings hub — navigation shell paints immediately.
 * Repertoire / session readiness only gates empty-state vs cards and guest lock;
 * heavy child routes (stats, tree, engines) stay deferred until opened.
 */
import React, { useEffect } from 'react';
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
import { markOpeningsHubPhase } from '@/lib/openings/openingsHubLoadTiming';

export default function OpeningsHub() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { ready, folders, error, refreshing } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();

  useEffect(() => {
    markOpeningsHubPhase('shell');
  }, []);

  useEffect(() => {
    if (ready) markOpeningsHubPhase('local_repertoire');
  }, [ready]);

  useEffect(() => {
    if (access.ready) markOpeningsHubPhase('session_ready');
  }, [access.ready]);

  const empty = ready && folders.length === 0;
  const showGuestLock = access.ready && access.locked;
  const showError = ready && Boolean(error) && !showGuestLock;
  // Mode cards are static navigation — never wait on cloud sync or full PGN parse.
  const showModeCards = !showGuestLock && !showError && !empty;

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
      testID="openings-hub-root"
    >
      <ScreenHeader backTestID="openings-back" />
      <HubIntro title={t('openings.title')} subtitle={t('openings.hubLead')} />

      {showGuestLock ? (
        <GuestLibraryLock />
      ) : showError ? (
        <View style={styles.centered} testID="openings-hub-error">
          <Text style={[styles.emptyTitle, { color: colors.destructive }]}>{error}</Text>
        </View>
      ) : empty ? (
        <OpeningEmptyState
          onCreateFolder={() => router.push('/openings/manage' as Href)}
        />
      ) : showModeCards ? (
        <ScrollView
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          testID="openings-hub-mode-list"
        >
          {!ready || refreshing ? (
            <View style={styles.softLoad} testID="openings-hub-soft-loading">
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {t('openings.hubLibraryLoading')}
              </Text>
            </View>
          ) : null}
          <HubModeCard
            title={t('openings.trainTitle')}
            description={t('openings.hubTrainHint')}
            iconName="fitness-outline"
            onPress={() => router.push('/openings/training' as Href)}
            testID="openings-hub-training"
          />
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
          <HubModeCard
            title={t('community.title')}
            description={t('community.hubHint')}
            iconName="people-outline"
            onPress={() => router.push('/openings/community' as Href)}
            testID="openings-hub-community"
          />
        </ScrollView>
      ) : (
        <View style={styles.centered} testID="openings-hub-fallback-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      )}

      {/* signedIn is set during hydrate before sessionReady, so manage appears
          for accounts without waiting on remote sync. Guests never see it. */}
      {access.signedIn ? (
        <Pressable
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
        </Pressable>
      ) : null}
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
  softLoad: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    flexGrow: 0,
    flexShrink: 0,
  },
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
