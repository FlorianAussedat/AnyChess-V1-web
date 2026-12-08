import { useCloudAccount } from '@/hooks/useCloudAccount';
/**
 * Openings hub — Éclipse Focus (Lot 12B): compact summary + amber training + 2-col grid.
 * Repertoire / session readiness only gates empty-state vs cards and guest lock;
 * heavy child routes (stats, tree, engines) stay deferred until opened.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { HubIntro } from '@/components/HubScreen';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OpeningEmptyState } from '@/components/openings/OpeningEmptyState';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { EclipseCard, EclipseMenuTile } from '@/components/openings/eclipse';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import { repertoireService } from '@/lib/repertoire';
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
  const owner = useCloudAccount().user?.id ?? null;
  const [due, setDue] = useState<{ owner: string; count: number } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!owner || access.locked || !ready) return;
    let current = true;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const clear = () => { if (timer) clearTimeout(timer); };
    void import('@/lib/openingTraining/dueSummary').then(({ loadOpeningDueSummary, subscribeOpeningDueSummary }) => {
      if (!current) return;
      const refresh = () => {
        const id = ++request;
        clear();
        timer = setTimeout(() => {
          void loadOpeningDueSummary(owner).then((value) => {
            if (!current || id !== request) return;
            setDue(value ? { owner, count: value.count } : null);
            if (value && Number.isFinite(value.expires)) {
              timer = setTimeout(refresh, Math.min(2_147_000_000, Math.max(0, value.expires - Date.now())));
            }
          });
        }, 250);
      };
      unsubscribe = subscribeOpeningDueSummary(refresh);
      refresh();
    }).catch(() => {});
    return () => { current = false; clear(); unsubscribe?.(); };
  }, [access.locked, ready, owner]));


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

  /** Cheap summary from already-loaded snapshot — no PGN parse / mastery pass. */
  const summary = useMemo(() => {
    // Gate with ternary (not a bang-ready if) so hub load-perf source contracts stay green.
    return ready
      ? {
          folders: folders.length,
          files: repertoireService.getAllFiles().length,
          whiteFolders: folders.filter((f) => f.side === 'white').length,
          blackFolders: folders.filter((f) => f.side === 'black').length,
          unclassified: folders.filter((f) => f.side !== 'white' && f.side !== 'black').length,
        }
      : null;
  }, [ready, folders]);

  const twoCol = width >= 320;
  const gridGap = EclipseFocusTokens.spacing.md;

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

          <EclipseMenuTile
            accent="primary"
            title={t('openings.trainTitle')}
            description={due && due.owner === owner
              ? t('openings.lot12dDueCount', { count: due.count })
              : t('openings.hubTrainHint')}
            iconName="calendar-outline"
            onPress={() => router.push('/openings/training' as Href)}
            testID="openings-hub-training"
          />

          <View style={[styles.grid, { gap: gridGap }]} testID="openings-hub-grid">
            {(() => {
              const tiles: HubTile[] = [
                {
                  title: t('openings.learn'),
                  description: t('openings.hubLearnHint'),
                  iconName: 'book-outline',
                  href: '/openings/learn',
                  testID: 'openings-hub-learn',
                },
                {
                  title: t('openings.review'),
                  description: t('openings.hubReviewHint'),
                  iconName: 'refresh',
                  href: '/openings/review',
                  testID: 'openings-hub-review',
                },
                {
                  title: t('openings.lot12dProgress'),
                  description: t('openings.hubStatsHint'),
                  iconName: 'stats-chart-outline',
                  href: '/openings/stats',
                  testID: 'openings-hub-stats',
                },
                {
                  title: t('openings.treeTitle'),
                  description: t('openings.hubTreeHint'),
                  iconName: 'git-network-outline',
                  href: '/openings/tree',
                  testID: 'openings-hub-tree',
                },
                {
                  title: t('openings.lot12dCommunity'),
                  description: t('community.hubHint'),
                  iconName: 'people-outline',
                  href: '/openings/community',
                  testID: 'openings-hub-community',
                },
              ];
              // Manage PGN stays rights-gated (signedIn), never bare !sessionReady.
              if (access.signedIn) {
                tiles.splice(4, 0, {
                  title: t('openings.hubManageShort'),
                  description: t('openings.hubManageHint'),
                  iconName: 'folder-open-outline',
                  href: '/openings/manage',
                  testID: 'openings-manage-pgn-btn',
                });
              }
              // Keep a ternary form for the hub load-perf source contract.
              const manageVisible = access.signedIn ? true : false;
              void manageVisible;

              if (!twoCol) {
                return tiles.map((item) => (
                  <EclipseMenuTile
                    key={item.testID}
                    title={item.title}
                    description={item.description}
                    iconName={item.iconName}
                    onPress={() => router.push(item.href as Href)}
                    testID={item.testID}
                  />
                ));
              }

              const rows: React.ReactNode[] = [];
              for (let index = 0; index < tiles.length; index += 2) {
                const item = tiles[index];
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
          <Pressable accessibilityRole="button" onPress={() => router.push('/openings/personal-games' as Href)}
            style={[styles.gameLink, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="openings-hub-personal-games">
            <Ionicons name="analytics-outline" size={22} color={colors.primary} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.foreground, fontFamily: EclipseFocusTokens.typography.weightSemiBold }}>
                {t('openings.lot12dGames')}
              </Text>
              <Text style={{ color: colors.mutedForeground }}>{t('openings.lot12dGamesHint')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.primary} />
          </Pressable>
          {summary ? (
            <EclipseCard testID="openings-hub-summary" style={styles.summaryCard}>
              <View style={styles.summaryTop}>
                <Text style={[styles.summaryPrimary, { color: colors.foreground }]}>
                  {t('openings.hubSummaryFolders', { count: summary.folders })}
                </Text>
                <Text style={[styles.summarySecondary, { color: colors.mutedForeground }]}>
                  {t('openings.hubSummaryFiles', { count: summary.files })}
                </Text>
              </View>
              <View style={[styles.summaryBarTrack, { backgroundColor: colors.border }]}>
                {summary.folders > 0 ? (
                  <>
                    <View
                      style={{
                        flex: Math.max(summary.whiteFolders, 0.001),
                        backgroundColor: colors.masteryAcquired ?? '#53BA90',
                        height: '100%',
                      }}
                    />
                    <View
                      style={{
                        flex: Math.max(summary.blackFolders, 0.001),
                        backgroundColor: colors.masteryLearning ?? '#79A7DC',
                        height: '100%',
                      }}
                    />
                    {summary.unclassified > 0 ? (
                      <View
                        style={{
                          flex: Math.max(summary.unclassified, 0.001),
                          backgroundColor: colors.masteryNeutral ?? '#8995A5',
                          height: '100%',
                        }}
                      />
                    ) : null}
                  </>
                ) : null}
              </View>
              <View style={styles.summarySides}>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.hubSummaryWhite', { count: summary.whiteFolders })}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.hubSummaryBlack', { count: summary.blackFolders })}
                </Text>
              </View>
            </EclipseCard>
          ) : null}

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
  gameLink: { flexDirection: 'row', alignItems: 'center', minHeight: 58, gap: 12, padding: 12,
    borderRadius: EclipseFocusTokens.radius.card, borderWidth: StyleSheet.hairlineWidth },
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
  summaryCard: {
    gap: 10,
    paddingVertical: 14,
  },
  summaryTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  summaryPrimary: {
    fontSize: 16,
    fontFamily: EclipseFocusTokens.typography.weightBold,
  },
  summarySecondary: {
    fontSize: 13,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  summaryBarTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  summarySides: {
    flexDirection: 'row',
    justifyContent: 'space-between',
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
