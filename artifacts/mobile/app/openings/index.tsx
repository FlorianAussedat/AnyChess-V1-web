import { RevisionScoreHub } from '@/components/openings/RevisionScore';
import { useCloudAccount } from '@/hooks/useCloudAccount';
/**
 * Openings hub — Lot 13C ter: gold primary « Réviser le répertoire » + 6 secondary tiles.
 * Daily programme / Mon entraînement removed; folder/file counters removed.
 */
import React, { useEffect, useMemo, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { HubIntro } from '@/components/HubScreen';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OpeningEmptyState } from '@/components/openings/OpeningEmptyState';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { EclipseMenuTile } from '@/components/openings/eclipse';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import { markOpeningsHubPhase } from '@/lib/openings/openingsHubLoadTiming';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

type HubTile = {
  title: string;
  description: string;
  iconName: IoniconName;
  href: string;
  testID: string;
};

export default function OpeningsHub() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { ready, folders, error, refreshing } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  void useCloudAccount().user?.id;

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
  const showModeCards = !showGuestLock && !showError && !empty;

  const twoCol = width >= 320;
  const gridGap = EclipseFocusTokens.spacing.md;

  const tiles: HubTile[] = useMemo(() => {
    const base: HubTile[] = [
      {
        title: t('openings.learn'),
        description: t('openings.hubLearnDiscover'),
        iconName: 'book-outline',
        href: '/openings/learn',
        testID: 'openings-hub-learn',
      },
      {
        title: t('openings.hubProgressTitle'),
        description: t('openings.hubProgressHint'),
        iconName: 'stats-chart-outline',
        href: '/openings/stats',
        testID: 'openings-hub-stats',
      },
      {
        title: t('openings.treeTitle'),
        description: t('openings.hubTreeExplore'),
        iconName: 'git-network-outline',
        href: '/openings/tree',
        testID: 'openings-hub-tree',
      },
      {
        title: t('openings.hubMyRepertoire'),
        description: t('openings.hubMyRepertoireHint'),
        iconName: 'folder-open-outline',
        href: '/openings/manage',
        testID: 'openings-manage-pgn-btn',
      },
      {
        title: t('openings.hubAnalyzeGames'),
        description: t('openings.hubAnalyzeGamesHint'),
        iconName: 'analytics-outline',
        href: '/openings/personal-games',
        testID: 'openings-hub-personal-games',
      },
      {
        title: t('openings.lot12dCommunity'),
        description: t('openings.hubCommunityShared'),
        iconName: 'people-outline',
        href: '/openings/community',
        testID: 'openings-hub-community',
      },
    ];
    if (!access.canManage) {
      return base.filter((tile) => tile.testID !== 'openings-manage-pgn-btn');
    }
    return base;
  }, [access.canManage, t]);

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
      <HubIntro title={t('openings.hubMyOpenings')} subtitle={t('openings.hubLead')} />

      {showGuestLock ? (
        <GuestLibraryLock />
      ) : showError ? (
        <View style={styles.centered} testID="openings-hub-error">
          <Text style={[styles.emptyTitle, { color: colors.destructive }]}>{error}</Text>
        </View>
      ) : empty ? (
        <View style={{ flex: 1 }}>
          <RevisionScoreHub />
          <OpeningEmptyState onCreateFolder={() => router.push('/openings/manage' as Href)} />
        </View>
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

          <RevisionScoreHub />
          <EclipseMenuTile
            accent="primary"
            title={t('openings.hubReviewCta')}
            description={t('openings.hubReviewModes')}
            iconName="refresh"
            onPress={() => router.push('/openings/review' as Href)}
            testID="openings-hub-review"
          />

          <View style={[styles.grid, { gap: gridGap }]} testID="openings-hub-grid">
            {!twoCol
              ? tiles.map((item) => (
                  <EclipseMenuTile
                    key={item.testID}
                    title={item.title}
                    description={item.description}
                    iconName={item.iconName}
                    onPress={() => router.push(item.href as Href)}
                    testID={item.testID}
                  />
                ))
              : (() => {
                  const rows: React.ReactNode[] = [];
                  for (let index = 0; index < tiles.length; index += 2) {
                    const item = tiles[index]!;
                    const next = tiles[index + 1];
                    rows.push(
                      <View key={item.testID} style={[styles.gridRow, { gap: gridGap }]}>
                        <View style={styles.gridCell}>
                          <EclipseMenuTile
                            title={item.title}
                            description={item.description}
                            iconName={item.iconName}
                            onPress={() => router.push(item.href as Href)}
                            testID={item.testID}
                          />
                        </View>
                        {next ? (
                          <View style={styles.gridCell}>
                            <EclipseMenuTile
                              title={next.title}
                              description={next.description}
                              iconName={next.iconName}
                              onPress={() => router.push(next.href as Href)}
                              testID={next.testID}
                            />
                          </View>
                        ) : (
                          <View style={styles.gridCell} />
                        )}
                      </View>,
                    );
                  }
                  return rows;
                })()}
          </View>
        </ScrollView>
      ) : (
        <View style={styles.centered} testID="openings-hub-fallback-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.screenX,
    gap: EclipseFocusTokens.spacing.md,
  },
  list: {
    gap: EclipseFocusTokens.spacing.md,
    paddingBottom: 16,
    flexGrow: 1,
  },
  softLoad: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  grid: {
    gap: EclipseFocusTokens.spacing.md,
  },
  gridRow: {
    flexDirection: 'row',
  },
  gridCell: {
    flex: 1,
    minWidth: 0,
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
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
});
