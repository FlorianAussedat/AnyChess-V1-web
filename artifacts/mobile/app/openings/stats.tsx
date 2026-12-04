/**
 * Openings statistics dashboard (PR07) — shared from Ouvertures hub and Records.
 *
 * Filter chrome is flex-locked (flexGrow/flexShrink 0). Only the content pane
 * flexes — otherwise horizontal chip rows steal/collapse vertical space on Pixel.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OptionChip } from '@/components/ui/OptionChip';
import { ActivityCalendarSection } from '@/components/openings/stats/ActivityCalendarSection';
import { PedagogicalDistributionBar } from '@/components/openings/stats/PedagogicalDistributionBar';
import { RecentTrainedLinesSection } from '@/components/openings/stats/RecentTrainedLinesSection';
import { StatsHelpPanel } from '@/components/openings/stats/StatsHelpPanel';
import { StatsMultiSeriesChart } from '@/components/openings/stats/StatsMultiSeriesChart';
import { VisualExerciseHistoryStrip } from '@/components/openings/stats/VisualExerciseHistoryStrip';
import {
  OpeningStatsFilterChrome,
  type StatsSectionId,
} from '@/components/openings/stats/OpeningStatsFilterChrome';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsStore } from '@/lib/openingStats';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  isLowSampleFirstTry,
  isLowSamplePerfectAttempts,
  type PedagogicalStateId,
} from '@/lib/openingPedagogy';
import {
  boardBlindAnalysisKind,
  buildOpeningStatsDashboard,
  countLinesInFolderScope,
  selectRecentTrainedLines,
  type OpeningStatsDashboardFilters,
  type OpeningStatsDashboardModel,
  type OpeningStatsLineSort,
  DEFAULT_OPENING_STATS_FILTERS,
} from '@/lib/openingStatsDashboard';

function pedagogyLabelKey(state: PedagogicalStateId):
  | 'openings.statsMetricAcquired'
  | 'openings.statsMetricConsolidate'
  | 'openings.statsMetricLearning'
  | 'openings.statsMetricUnworked' {
  switch (state) {
    case 'acquired':
      return 'openings.statsMetricAcquired';
    case 'consolidate':
      return 'openings.statsMetricConsolidate';
    case 'learning':
      return 'openings.statsMetricLearning';
    default:
      return 'openings.statsMetricUnworked';
  }
}

function formatSignedDelta(delta: number | null): { sign: string; abs: number } | null {
  if (delta == null) return null;
  return {
    sign: delta > 0 ? '+' : delta < 0 ? '−' : '',
    abs: Math.abs(delta),
  };
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function formatRate(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 100)} %`;
}

function formatRateWithCounts(
  rate: number | null,
  numerator: number,
  denominator: number,
  emptyLabel: string,
): string {
  if (rate == null || denominator <= 0) return emptyLabel;
  return `${Math.round(rate * 100)} % (${numerator}/${denominator})`;
}

function progressionHasEnoughData(
  points: OpeningStatsDashboardModel['progression'],
  pick: (p: OpeningStatsDashboardModel['progression'][number]) => number | null,
): boolean {
  // A single activity day is enough to show a readable point (not an empty card).
  for (const p of points) {
    if (pick(p) != null) return true;
  }
  return false;
}

export default function OpeningsStatsScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromRecords = (Array.isArray(params.from) ? params.from[0] : params.from) === 'records';
  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();

  const [filters, setFilters] = useState<OpeningStatsDashboardFilters>(DEFAULT_OPENING_STATS_FILTERS);
  // Prefer last activity so a just-trained line is not buried under never-evaluated rows.
  const [sort, setSort] = useState<OpeningStatsLineSort>('last-trained');
  const [search, setSearch] = useState('');
  const [model, setModel] = useState<OpeningStatsDashboardModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<StatsSectionId>('overview');
  const requestSeq = useRef(0);
  const hasModelRef = useRef(false);
  const reloadRef = useRef<() => Promise<void>>(async () => {});

  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);
  const [tagNames, setTagNames] = useState<{ id: string; name: string }[]>([]);
  const [historyLimit, setHistoryLimit] = useState(40);

  const reload = useCallback(async () => {
    const seq = ++requestSeq.current;
    if (hasModelRef.current) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
      if (seq !== requestSeq.current) return;
      setTagNames(
        openingEnrichmentStore.getTags().map((tag) => ({ id: tag.id, name: tag.name })),
      );
      const next = await buildOpeningStatsDashboard({
        folders,
        files,
        filters,
        sort,
        search,
        historyLimit,
      });
      if (seq !== requestSeq.current) return;
      hasModelRef.current = true;
      setModel(next);
    } catch (e) {
      if (seq !== requestSeq.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [files, filters, folders, historyLimit, search, sort]);

  reloadRef.current = reload;

  useEffect(() => {
    if (!ready || access.locked) return;
    void reload();
  }, [access.locked, ready, reload]);

  // Soft refresh when returning from a fiche / exercise — skip the first mount
  // (already covered by useEffect) to avoid a double dashboard build.
  // Depend only on ready/lock so filter changes do not fire a second focus reload.
  useFocusEffect(
    useCallback(() => {
      if (!ready || access.locked || !hasModelRef.current) return;
      void reloadRef.current();
    }, [access.locked, ready]),
  );

  const recentRows = useMemo(
    () => (model ? selectRecentTrainedLines(model.lineRows, 5) : []),
    [model],
  );

  const confirmReset = (scope: 'all' | 'folder', folderId?: string) => {
    const count =
      scope === 'all'
        ? model?.overview.linesRegistered ?? 0
        : folderId
          ? countLinesInFolderScope({ folders, files, folderId })
          : 0;
    confirmAction(
      t('openings.statsResetTitle'),
      t('openings.statsResetBody', { count }),
      () => {
        void (async () => {
          await openingStatsStore.reset({
            scope: scope === 'all' ? 'all' : 'folder',
            folderId,
          });
          await reload();
        })();
      },
      { destructive: true, confirmLabel: t('common.reset') },
    );
  };

  const backHref = fromRecords ? ('/records' as Href) : ('/openings' as Href);

  const renderContent = () => {
    if (loading && !model) {
      return (
        <View style={styles.contentCentered} testID="stats-content-loading">
          <ActivityIndicator color={colors.primary} />
        </View>
      );
    }
    if (error && !model) {
      return (
        <View style={styles.contentCentered} testID="stats-content-error">
          <Text style={{ color: colors.destructive, textAlign: 'center' }}>{error}</Text>
        </View>
      );
    }
    if (!model || model.overview.linesRegistered === 0) {
      return (
        <View style={styles.contentCentered} testID="stats-content-empty-repertoire">
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
            {t('openings.statsEmptyRepertoire')}
          </Text>
          <Pressable
            onPress={() => router.push('/openings/manage' as Href)}
            style={[styles.cta, { backgroundColor: colors.primary }]}
          >
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.managePgn')}
            </Text>
          </Pressable>
        </View>
      );
    }
    const filtersIdle =
      filters.period === 'all' &&
      filters.side === 'all' &&
      filters.scope.kind === 'all' &&
      !filters.favoritesOnly &&
      !(filters.tagIds?.length);
    if (
      filtersIdle &&
      model.overview.completedSessions === 0 &&
      model.overview.evaluatedMoves === 0 &&
      model.performance.completedEvaluableAttempts === 0 &&
      section === 'overview'
    ) {
      return (
        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.body}
          testID="stats-content-empty-training"
        >
          <Text style={[styles.emptyTitle, { color: colors.foreground, textAlign: 'left' }]}>
            {t('openings.statsEmptyTraining')}
          </Text>
          <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
            {t('openings.statsEmptyTrainingHint')}
          </Text>
          <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
            {t('openings.statsEmptyStatesExplain')}
          </Text>
          <Text style={[styles.heroMetric, { color: colors.foreground }]}>
            {model.pedagogy.counts.total === 0
              ? t('openings.statsNoDataYet')
              : t('openings.statsAcquiredHero', {
                  acquired: model.pedagogy.counts.acquired,
                  total: model.pedagogy.counts.total,
                })}
          </Text>
          <PedagogicalDistributionBar
            counts={model.pedagogy.counts}
            labels={{
              unworked: t('openings.statsMetricUnworked'),
              learning: t('openings.statsMetricLearning'),
              acquired: t('openings.statsMetricAcquired'),
              consolidate: t('openings.statsMetricConsolidate'),
            }}
          />
          <Pressable
            onPress={() => router.push('/openings/review' as Href)}
            style={[styles.cta, { backgroundColor: colors.primary, alignSelf: 'flex-start' }]}
            testID="stats-go-train"
          >
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.review')}
            </Text>
          </Pressable>
          <StatsHelpPanel />
        </ScrollView>
      );
    }

    return (
      <View style={styles.contentPane} testID="stats-content-pane">
        {refreshing ? (
          <View style={styles.refreshBanner} testID="stats-refreshing">
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
              {t('openings.statsRefreshing')}
            </Text>
          </View>
        ) : null}
        <ScrollView
          style={styles.contentScroll}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator={false}
          testID="openings-stats-body"
        >
          {section === 'overview' ? (
            <View style={styles.block}>
              {/* 2. Mon répertoire (état actuel) */}
              <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                {t('openings.statsMyRepertoire')}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12, marginBottom: 4 }}>
                {t('openings.statsRepertoireNowHint')}
              </Text>
              <View style={styles.grid}>
                <View
                  style={[styles.metric, { borderColor: colors.border, backgroundColor: colors.card }]}
                  testID="stats-discovered-hero"
                >
                  <Text style={[styles.metricValue, { color: colors.foreground }]}>
                    {model.discovery.discovered}/{model.discovery.total}
                  </Text>
                  <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                    {t('openings.statsMetricDiscoveredShort')}
                    {model.discovery.discoveredPercent != null
                      ? ` · ${Math.round(model.discovery.discoveredPercent)} %`
                      : ''}
                  </Text>
                </View>
                <View
                  style={[styles.metric, { borderColor: colors.border, backgroundColor: colors.card }]}
                  testID="stats-acquired-hero"
                >
                  <Text style={[styles.metricValue, { color: '#3D9A6A' }]}>
                    {model.discovery.acquired}/{model.discovery.total}
                  </Text>
                  <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                    {t('openings.statsMetricAcquired')}
                    {model.discovery.acquiredPercent != null
                      ? ` · ${Math.round(model.discovery.acquiredPercent)} %`
                      : ''}
                  </Text>
                </View>
              </View>
              <PedagogicalDistributionBar
                counts={model.pedagogy.counts}
                labels={{
                  unworked: t('openings.statsMetricUnworked'),
                  learning: t('openings.statsMetricLearning'),
                  acquired: t('openings.statsMetricAcquired'),
                  consolidate: t('openings.statsMetricConsolidate'),
                }}
              />
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {model.pedagogy.counts.unworked} {t('openings.statsMetricUnworked').toLowerCase()}
                {' · '}
                {model.pedagogy.counts.learning} {t('openings.statsMetricLearning').toLowerCase()}
                {model.pedagogy.counts.consolidate > 0
                  ? ` · ${model.pedagogy.counts.consolidate} ${t('openings.statsMetricConsolidate').toLowerCase()}`
                  : ''}
              </Text>
              {model.discovery.acquired === 0 && model.discovery.discovered > 0 ? (
                <Text
                  style={{ color: colors.mutedForeground, fontSize: 12 }}
                  testID="stats-beginner-hint"
                >
                  {t('openings.statsBeginnerAcquisitionHint')}
                </Text>
              ) : null}

              {/* 3. Mes performances (période) */}
              <Text style={[styles.blockTitle, { color: colors.mutedForeground, marginTop: 8 }]}>
                {t('openings.statsPeriodPerformance')}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12, marginBottom: 4 }}>
                {t('openings.statsPeriodScopeHint')}
                {' · '}
                {model.performance.distinctLinesWorked} {t('openings.statsMetricWorked').toLowerCase()}
                {model.performance.interruptedSessions > 0
                  ? ` · ${model.performance.interruptedSessions} ${t('openings.exerciseResultInterrupted').toLowerCase()}`
                  : ''}
              </Text>
              {(() => {
                const cmp = model.periodComparison;
                const firstDelta = formatSignedDelta(cmp.firstTryDeltaPoints);
                            const completedDelta = formatSignedDelta(cmp.completedDelta);
                const lowFirst = isLowSampleFirstTry(
                  model.performance.firstTryRate.denominator,
                );
                return (
                  <View style={styles.grid}>
                    <View
                      style={[
                        styles.metric,
                        { borderColor: colors.border, backgroundColor: colors.card },
                      ]}
                    >
                      <Text style={[styles.metricValue, { color: colors.foreground }]}>
                        {formatRateWithCounts(
                          model.performance.firstTryRate.rate,
                          model.performance.firstTryRate.numerator,
                          model.performance.firstTryRate.denominator,
                          t('openings.statsNoDataYet'),
                        )}
                      </Text>
                      {firstDelta ? (
                        <Text style={{ color: '#3D9A6A', fontSize: 12 }}>
                          {t('openings.statsDeltaPoints', {
                            sign: firstDelta.sign,
                            points: firstDelta.abs,
                          })}
                        </Text>
                      ) : null}
                      <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                        {t('openings.exerciseFirstTryRate')}
                        {lowFirst ? ` · ${t('openings.statsLowSample')}` : ''}
                      </Text>
                      <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                        {t('openings.exerciseCountsMoves', {
                          num: model.performance.firstTryRate.numerator,
                          den: model.performance.firstTryRate.denominator,
                        })}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.metric,
                        { borderColor: colors.border, backgroundColor: colors.card },
                      ]}
                    >
                      <Text style={[styles.metricValue, { color: colors.foreground }]}>
                        {formatRateWithCounts(
                          model.performance.unaidedAttemptRate.rate,
                          model.performance.unaidedAttemptRate.numerator,
                          model.performance.unaidedAttemptRate.denominator,
                          t('openings.statsNoDataYet'),
                        )}
                      </Text>
                      <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                        {t('openings.exerciseUnaidedRate')}
                        {isLowSamplePerfectAttempts(
                          model.performance.unaidedAttemptRate.denominator,
                        )
                          ? ` · ${t('openings.statsLowSample')}`
                          : ''}
                      </Text>
                      <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                        {t('openings.exerciseCountsExercises', {
                          num: model.performance.unaidedAttemptRate.numerator,
                          den: model.performance.unaidedAttemptRate.denominator,
                        })}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.metric,
                        { borderColor: colors.border, backgroundColor: colors.card },
                      ]}
                    >
                      <Text style={[styles.metricValue, { color: colors.foreground }]}>
                        {model.performance.distinctLinesWorked}
                      </Text>
                      <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                        {t('openings.statsMetricDistinctLines')}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.metric,
                        { borderColor: colors.border, backgroundColor: colors.card },
                      ]}
                    >
                      <Text style={[styles.metricValue, { color: colors.foreground }]}>
                        {model.performance.completedEvaluableAttempts}
                      </Text>
                      {completedDelta ? (
                        <Text style={{ color: '#3D9A6A', fontSize: 12 }}>
                          {t('openings.statsDeltaCount', {
                            sign: completedDelta.sign,
                            count: completedDelta.abs,
                          })}
                        </Text>
                      ) : null}
                      <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                        {t('openings.statsMetricCompletedExercises')}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.metric,
                        { borderColor: colors.border, backgroundColor: colors.card, width: '100%' },
                      ]}
                    >
                      <Text style={[styles.metricValue, { color: colors.foreground }]}>
                        {formatDuration(model.performance.activeDurationMs)}
                      </Text>
                      <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                        {t('openings.statsMetricTime')}
                      </Text>
                    </View>
                  </View>
                );
              })()}

              {/* 4. Que travailler maintenant ? */}
              <Text style={[styles.blockTitle, { color: colors.mutedForeground, marginTop: 8 }]}>
                {t('openings.statsWhatToWorkNow')}
              </Text>
              {(() => {
                const buckets: Array<{
                  id: string;
                  label: string;
                  count: number;
                  onPress: () => void;
                }> = [
                  {
                    id: 'due',
                    label: t('openings.statsMetricDue'),
                    count: model.todayWork.dueLineKeys.length,
                    onPress: () => {
                      setSort('next-due');
                      setSection('lines');
                    },
                  },
                  {
                    id: 'consolidate',
                    label: t('openings.statsMetricConsolidate'),
                    count: model.todayWork.consolidateLineKeys.length,
                    onPress: () => {
                      setSort('mastery-asc');
                      setSection('lines');
                    },
                  },
                  {
                    id: 'soon',
                    label: t('openings.statsSoonAcquiredTitle'),
                    count: model.soonAcquired.total,
                    onPress: () => {
                      setSort('mastery-asc');
                      setSection('lines');
                    },
                  },
                  {
                    id: 'frequent',
                    label: t('openings.statsFrequentErrorsCurrent'),
                    count: model.todayWork.frequentErrorKeys.length,
                    onPress: () => setSection('weak'),
                  },
                  {
                    id: 'unworked',
                    label: t('openings.statsMetricUnworked'),
                    count: model.todayWork.unworkedLineKeys.length,
                    onPress: () => {
                      // Open a concrete never-trained line in scope (respects filters).
                      const key = model.todayWork.unworkedLineKeys[0];
                      const row = key
                        ? model.lineRows.find(
                            (l) => `${l.fileId}:${l.pathId}` === key,
                          )
                        : undefined;
                      if (row) {
                        router.push(
                          `/openings/stats-line?fileId=${encodeURIComponent(row.fileId)}&pathId=${encodeURIComponent(row.pathId)}${fromRecords ? '&from=records' : ''}` as Href,
                        );
                        return;
                      }
                      setSort('name');
                      setSection('lines');
                    },
                  },
                ];
                const nonempty = buckets.filter((b) => b.count > 0);
                if (nonempty.length === 0) {
                  const hasEnoughHistory =
                    model.performance.completedEvaluableAttempts > 0 ||
                    model.discovery.discovered > 0;
                  return (
                    <Text
                      style={{ color: colors.mutedForeground, fontSize: 13 }}
                      testID="stats-what-to-work-empty"
                    >
                      {hasEnoughHistory && model.todayWork.dueLineKeys.length === 0
                        ? t('openings.statsNoRevisionScheduled')
                        : t('openings.statsBeginnerAcquisitionHint')}
                    </Text>
                  );
                }
                return (
                  <View style={{ gap: 6 }} testID="stats-what-to-work">
                    {nonempty.map((b) => (
                      <Pressable
                        key={b.id}
                        onPress={b.onPress}
                        style={[
                          styles.lineRow,
                          {
                            borderColor: colors.border,
                            backgroundColor: colors.card,
                            marginBottom: 0,
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                          },
                        ]}
                        testID={`stats-work-${b.id}`}
                      >
                        <Text style={[styles.lineName, { color: colors.foreground }]}>
                          {b.label}
                        </Text>
                        <Text
                          style={{
                            color: colors.primary,
                            fontFamily: 'Inter_700Bold',
                            fontSize: 16,
                          }}
                        >
                          {b.count}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                );
              })()}

              {/* 5. Derniers exercices */}
              <VisualExerciseHistoryStrip
                history={model.visualHistory}
                scopeHint={t('openings.statsVisualHistoryScope')}
                onOpenAttempt={(cell) =>
                  router.push(
                    `/openings/stats-attempt?sessionId=${encodeURIComponent(cell.sessionId)}&fileId=${encodeURIComponent(cell.fileId)}&pathId=${encodeURIComponent(cell.pathId)}${fromRecords ? '&from=records' : ''}` as Href,
                  )
                }
                onOpenLine={(cell) =>
                  router.push(
                    `/openings/stats-line?fileId=${encodeURIComponent(cell.fileId)}&pathId=${encodeURIComponent(cell.pathId)}${fromRecords ? '&from=records' : ''}` as Href,
                  )
                }
              />

              {/* 6. Avec ou sans échiquier (fusion) */}
              <View style={styles.block} testID="stats-board-blind">
                <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                  {t('openings.statsBoardBlindTitle')}
                </Text>
                {(() => {
                  const bb = model.boardBlind;
                  const kind = boardBlindAnalysisKind(bb.deltaPoints);
                  const withPct =
                    bb.withBoard.firstTryRate == null
                      ? null
                      : Math.round(bb.withBoard.firstTryRate * 100);
                  const withoutPct =
                    bb.withoutBoard.firstTryRate == null
                      ? null
                      : Math.round(bb.withoutBoard.firstTryRate * 100);
                  const analysisText =
                    bb.sampleState === 'empty'
                      ? t('openings.statsBoardBlindEmpty')
                      : bb.sampleState === 'review-unclassified-only'
                        ? t('openings.statsBoardBlindReviewUnclassified', {
                            count: bb.unclassifiedReviewMoves,
                          })
                        : bb.sampleState === 'one-sided'
                          ? t('openings.statsBoardBlindOneSided', {
                              min: bb.minEvaluatedRequired,
                            })
                          : kind === 'insufficient'
                            ? t('openings.statsBoardBlindInsufficient', {
                                min: bb.minEvaluatedRequired,
                              })
                            : kind === 'equal'
                              ? t('openings.statsBoardBlindEqual')
                              : kind === 'boardHigher'
                                ? t('openings.statsBoardBlindBoardHigher', {
                                    points: Math.abs(bb.deltaPoints ?? 0),
                                  })
                                : t('openings.statsBoardBlindBlindHigher', {
                                    points: Math.abs(bb.deltaPoints ?? 0),
                                  });
                  const showBars =
                    bb.sampleState !== 'empty' &&
                    bb.sampleState !== 'review-unclassified-only';
                  return (
                    <View style={{ gap: 8 }}>
                      {showBars
                        ? (
                            [
                              [
                                t('openings.statsBoardBlindWithBoard'),
                                withPct,
                                bb.withBoard.evaluatedMoves,
                                model.modalityPerformance.withBoard,
                                colors.primary,
                              ],
                              [
                                t('openings.statsBoardBlindWithoutBoard'),
                                withoutPct,
                                bb.withoutBoard.evaluatedMoves,
                                model.modalityPerformance.withoutBoard,
                                colors.mutedForeground,
                              ],
                            ] as const
                          ).map(([label, pct, moves, side, barColor]) =>
                            moves === 0 && side.completedEvaluableAttempts === 0 ? null : (
                              <View key={label} style={{ gap: 4 }}>
                                <View style={styles.boardBlindRow}>
                                  <Text
                                    style={{ color: colors.foreground, fontSize: 13, flex: 1 }}
                                  >
                                    {label}
                                  </Text>
                                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                                    {pct == null ? '—' : `${pct} %`}
                                    {' · '}
                                    {t('openings.statsBoardBlindVolume', { count: moves })}
                                    {' · '}
                                    {side.perfectAttemptRate.numerator}/
                                    {side.perfectAttemptRate.denominator}
                                  </Text>
                                </View>
                                <View
                                  style={[
                                    styles.boardBlindTrack,
                                    { backgroundColor: colors.border },
                                  ]}
                                >
                                  <View
                                    style={{
                                      width: `${pct == null ? 0 : Math.min(100, Math.max(0, pct))}%`,
                                      height: 8,
                                      borderRadius: 4,
                                      backgroundColor: barColor,
                                    }}
                                  />
                                </View>
                              </View>
                            ),
                          )
                        : null}
                      <Text
                        style={{
                          color: colors.foreground,
                          fontSize: 13,
                          fontFamily: 'Inter_400Regular',
                        }}
                        testID="stats-board-blind-analysis"
                      >
                        {analysisText}
                      </Text>
                      {bb.unclassifiedReviewMoves > 0 &&
                      bb.sampleState !== 'review-unclassified-only' ? (
                        <Text
                          style={{ color: colors.mutedForeground, fontSize: 11 }}
                          testID="stats-board-blind-unclassified"
                        >
                          {t('openings.statsBoardBlindUnclassifiedVolume', {
                            count: bb.unclassifiedReviewMoves,
                          })}
                        </Text>
                      ) : null}
                      {model.modalityPerformance.unclassifiedSessions > 0 &&
                      bb.sampleState !== 'review-unclassified-only' ? (
                        <Text
                          style={{ color: colors.mutedForeground, fontSize: 11 }}
                          testID="stats-modality-unclassified"
                        >
                          {t('openings.statsModalityUnclassifiedSessions', {
                            count: model.modalityPerformance.unclassifiedSessions,
                          })}
                        </Text>
                      ) : null}
                    </View>
                  );
                })()}
              </View>

              {/* 7. Dernières lignes travaillées */}
              <RecentTrainedLinesSection
                rows={recentRows}
                filteredOutHint={
                  recentRows.length === 0 &&
                  model.overview.completedSessions === 0 &&
                  (filters.period !== 'all' ||
                    filters.side !== 'all' ||
                    filters.scope.kind !== 'all' ||
                    Boolean(filters.favoritesOnly) ||
                    (filters.tagIds?.length ?? 0) > 0)
                }
                onOpenLine={(row) =>
                  router.push(
                    `/openings/stats-line?fileId=${encodeURIComponent(row.fileId)}&pathId=${encodeURIComponent(row.pathId)}${fromRecords ? '&from=records' : ''}` as Href,
                  )
                }
                onSeeAll={() => {
                  setSort('last-trained');
                  setSection('lines');
                }}
              />

              {/* 8. Accès stats détaillées */}
              <Pressable
                onPress={() => setSection('lines')}
                style={{ paddingVertical: 8 }}
                testID="stats-open-by-opening"
              >
                <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>
                  {t('openings.statsOpenByOpening')}
                </Text>
              </Pressable>

              <StatsHelpPanel />

              {filters.scope.kind === 'folder' ? (
                <Pressable
                  onPress={() => {
                    const folderId =
                      filters.scope.kind === 'folder' ? filters.scope.folderId : undefined;
                    confirmReset('folder', folderId);
                  }}
                  style={[styles.resetBtn, { borderColor: colors.destructive }]}
                  testID="stats-reset-folder"
                >
                  <Text style={{ color: colors.destructive, fontFamily: 'Inter_600SemiBold' }}>
                    {t('openings.statsResetFolder')}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => confirmReset('all')}
                style={{ paddingVertical: 10, alignItems: 'center' }}
                testID="stats-reset-all"
              >
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {t('openings.statsResetAll')}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {section === 'progress' ? (
            <View style={styles.block}>
              <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                {t('openings.statsSectionProgress')}
              </Text>
              <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                {t('openings.statsAcquisitionProgressHint')}
              </Text>
              {model.acquisitionProgression.points.length >= 1 ? (
                <View style={{ gap: 6 }} testID="stats-progress-acquisitions">
                  <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                    {t('openings.statsChartAcquisitions')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.statsChartAcquisitionsHint')}
                  </Text>
                  {model.discovery.acquired === 0 ? (
                    <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                      {t('openings.statsNoAcquiredYet')}
                    </Text>
                  ) : null}
                  <StatsMultiSeriesChart
                    labels={model.acquisitionProgression.points.map((p) => p.label)}
                    series={[
                      {
                        id: 'discovered',
                        label: t('openings.statsMetricDiscoveredShort'),
                        color: '#E08A3A',
                        values: model.acquisitionProgression.points.map(
                          (p) => p.total - p.unworked,
                        ),
                      },
                      {
                        id: 'acquired',
                        label: t('openings.statsMetricAcquired'),
                        color: '#3D9A6A',
                        values: model.acquisitionProgression.points.map((p) => p.acquired),
                      },
                    ]}
                    accessibilityLabel={t('openings.statsChartAcquisitions')}
                  />
                </View>
              ) : (
                <View
                  style={[
                    styles.compactEmpty,
                    { borderColor: colors.border, backgroundColor: colors.card },
                  ]}
                  testID="stats-progress-empty-acquisitions"
                >
                  <Text style={[styles.chartTitle, { color: colors.foreground, marginTop: 0 }]}>
                    {t('openings.statsChartAcquisitions')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsNoAcquiredYet')}
                  </Text>
                </View>
              )}
              {(() => {
                const title = t('openings.statsChartFirstTry');
                const enough = progressionHasEnoughData(model.progression, (p) => {
                  if (p.empty) return null;
                  return p.firstTryRate;
                });
                if (!enough) {
                  return (
                    <View
                      style={[
                        styles.compactEmpty,
                        { borderColor: colors.border, backgroundColor: colors.card },
                      ]}
                      testID="stats-progress-empty-firstTry"
                    >
                      <Text style={[styles.chartTitle, { color: colors.foreground, marginTop: 0 }]}>
                        {title}
                      </Text>
                      <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                        {t('openings.statsProgressNotEnoughData')}
                      </Text>
                    </View>
                  );
                }
                return (
                  <View style={{ gap: 6 }} testID="stats-progress-firstTry">
                    <Text style={[styles.chartTitle, { color: colors.foreground }]}>{title}</Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                      {t('openings.statsProgressAxisHintLocal')}
                    </Text>
                    <StatsMultiSeriesChart
                      labels={model.progression.map((p) => p.label)}
                      series={[
                        {
                          id: 'firstTry',
                          label: title,
                          color: colors.primary,
                          values: model.progression.map((p) =>
                            p.empty || p.firstTryRate == null ? null : p.firstTryRate * 100,
                          ),
                        },
                      ]}
                      accessibilityLabel={title}
                      valueSuffix="%"
                      yMax={100}
                      detailFormatter={(i, _id, v) => {
                        const p = model.progression[i];
                        if (!p) return `${Math.round(v)}%`;
                        return `${Math.round(v)}% (${p.firstTryNumerator}/${p.firstTryDenominator})`;
                      }}
                    />
                  </View>
                );
              })()}
              {progressionHasEnoughData(model.progression, (p) =>
                p.empty ? null : p.completedEvaluableAttempts > 0 ? p.completedEvaluableAttempts : null,
              ) ? (
                <View style={{ gap: 6 }} testID="stats-progress-quality">
                  <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                    {t('openings.statsChartExerciseQuality')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                    {t('openings.statsChartExerciseQualityHint')}
                  </Text>
                  <StatsMultiSeriesChart
                    labels={model.progression.map((p) => p.label)}
                    series={[
                      {
                        id: 'perfect',
                        label: t('openings.exerciseResultPerfect'),
                        color: '#3D9A6A',
                        values: model.progression.map((p) =>
                          p.empty ? null : p.perfectAttempts || null,
                        ),
                      },
                      {
                        id: 'corrected',
                        label: t('openings.exerciseResultCorrected'),
                        color: '#D4A017',
                        values: model.progression.map((p) =>
                          p.empty ? null : p.correctedAttempts || null,
                        ),
                      },
                      {
                        id: 'assisted',
                        label: t('openings.exerciseResultAssisted'),
                        color: '#E08A3A',
                        values: model.progression.map((p) =>
                          p.empty ? null : p.assistedAttempts || null,
                        ),
                      },
                      {
                        id: 'revealed',
                        label: t('openings.exerciseResultRevealed'),
                        color: '#C45C5C',
                        values: model.progression.map((p) =>
                          p.empty ? null : p.revealedAttempts || null,
                        ),
                      },
                    ]}
                    accessibilityLabel={t('openings.statsChartExerciseQuality')}
                  />
                </View>
              ) : null}
              <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                {t('openings.statsEmptyBucketHint')}
              </Text>

              <View style={{ gap: 8 }} testID="stats-period-compare">
                <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                  {t('openings.statsPeriodCompareTitle')}
                </Text>
                <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                  {t('openings.statsPeriodCompareHint')}
                </Text>
                {model.periodComparison.comparable ? (
                  <View style={styles.grid}>
                    {(
                      [
                        [
                          t('openings.statsMetricSessions'),
                          String(model.periodComparison.current.completedEvaluableAttempts),
                          formatSignedDelta(model.periodComparison.completedDelta),
                          'count',
                        ],
                        [
                          t('openings.statsMetricWorked'),
                          String(model.periodComparison.current.distinctLinesWorked),
                          formatSignedDelta(model.periodComparison.linesWorkedDelta),
                          'count',
                        ],
                        [
                          t('openings.statsMetricFirstTry'),
                          formatRate(
                            model.periodComparison.current.firstTryRate.rate,
                          ),
                          formatSignedDelta(model.periodComparison.firstTryDeltaPoints),
                          'points',
                        ],
                        [
                          t('openings.statsMetricPerfectAttempts'),
                          formatRate(
                            model.periodComparison.current.perfectAttemptRate.rate,
                          ),
                          formatSignedDelta(model.periodComparison.perfectDeltaPoints),
                          'points',
                        ],
                      ] as const
                    ).map(([label, value, delta, kind]) => (
                      <View
                        key={label}
                        style={[
                          styles.metric,
                          { borderColor: colors.border, backgroundColor: colors.card },
                        ]}
                      >
                        <Text style={[styles.metricValue, { color: colors.foreground }]}>
                          {value}
                        </Text>
                        {delta ? (
                          <Text style={{ color: '#3D9A6A', fontSize: 12 }}>
                            {kind === 'points'
                              ? t('openings.statsDeltaPoints', {
                                  sign: delta.sign,
                                  points: delta.abs,
                                })
                              : t('openings.statsDeltaCount', {
                                  sign: delta.sign,
                                  count: delta.abs,
                                })}
                          </Text>
                        ) : null}
                        <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsPeriodCompareNone')}
                  </Text>
                )}
              </View>

              <ActivityCalendarSection
                sessions={model.sessions}
                events={model.events}
                initialMonth={model.activityMonth}
                initialYear={model.activityYear}
                lineKeySet={new Set(model.lines.map((l) => `${l.fileId}:${l.pathId}`))}
                onOpenDayHistory={() => setSection('weak')}
              />
            </View>
          ) : null}

          {section === 'lines' ? (
            <View style={styles.block}>
              <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                {t('openings.statsSectionLines')}
              </Text>
              <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                {t('openings.statsRepertoireNowHint')}
              </Text>
              {model.folderPedagogy.length > 0 ? (
                <View style={{ gap: 10 }} testID="stats-folder-pedagogy">
                  <Text style={[styles.chartTitle, { color: colors.foreground, marginTop: 0 }]}>
                    {t('openings.statsFolderPedagogyTitle')}
                  </Text>
                  {model.folderPedagogy
                    .filter((f) => f.counts.total > 0)
                    .slice(0, 24)
                    .map((folder) => (
                      <View
                        key={folder.folderId}
                        style={styles.folderPedagogyRow}
                        testID={`stats-folder-${folder.folderId}`}
                      >
                        <View style={styles.folderPedagogyHeader}>
                          <Text
                            style={[styles.lineName, { color: colors.foreground, flex: 1 }]}
                            numberOfLines={1}
                          >
                            {folder.folderName}
                          </Text>
                          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                            {folder.counts.total} {t('openings.statsMetricLines').toLowerCase()}
                          </Text>
                        </View>
                        <PedagogicalDistributionBar
                          counts={folder.counts}
                          labels={{
                            unworked: t('openings.statsMetricUnworked'),
                            learning: t('openings.statsMetricLearning'),
                            acquired: t('openings.statsMetricAcquired'),
                            consolidate: t('openings.statsMetricConsolidate'),
                          }}
                        />
                        {folder.linesDue > 0 ? (
                          <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                            {folder.linesDue} {t('openings.statsMetricDue').toLowerCase()}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                </View>
              ) : null}
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={t('openings.statsSearchPlaceholder')}
                placeholderTextColor={colors.mutedForeground}
                style={[
                  styles.search,
                  {
                    color: colors.foreground,
                    borderColor: colors.border,
                    backgroundColor: colors.card,
                  },
                ]}
                testID="stats-search"
              />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.hScroll}
                contentContainerStyle={styles.filterRow}
              >
                {(
                  [
                    ['name', 'openings.statsSortName'],
                    ['mastery-asc', 'openings.statsSortMasteryAsc'],
                    ['mastery-desc', 'openings.statsSortMasteryDesc'],
                    ['errors', 'openings.statsSortErrors'],
                    ['last-trained', 'openings.statsSortLast'],
                    ['next-due', 'openings.statsSortDue'],
                    ['sessions', 'openings.statsSortSessions'],
                  ] as const
                ).map(([id, key]) => (
                  <OptionChip
                    key={id}
                    preventClip
                    label={t(key)}
                    active={sort === id}
                    onPress={() => setSort(id)}
                    testID={`stats-sort-${id}`}
                  />
                ))}
              </ScrollView>
              <FlatList
                data={model.lineRows}
                keyExtractor={(item) => `${item.fileId}:${item.pathId}`}
                scrollEnabled={false}
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() =>
                      router.push(
                        `/openings/stats-line?fileId=${encodeURIComponent(item.fileId)}&pathId=${encodeURIComponent(item.pathId)}&from=${fromRecords ? 'records' : 'openings'}` as Href,
                      )
                    }
                    style={[
                      styles.lineRowSoft,
                      { backgroundColor: colors.card },
                    ]}
                    testID={`stats-line-${item.fileId}`}
                  >
                    <Text style={[styles.lineName, { color: colors.foreground }]}>
                      {item.displayName}
                    </Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                      {item.folderName}
                      {' · '}
                      {t(pedagogyLabelKey(item.pedagogicalState))}
                      {item.due ? ` · ${t('openings.statsMetricDue')}` : ''}
                    </Text>
                  </Pressable>
                )}
                ListEmptyComponent={
                  <Text style={{ color: colors.mutedForeground }}>{t('openings.statsNoLines')}</Text>
                }
              />
            </View>
          ) : null}

          {section === 'weak' ? (
            <View style={styles.block}>
              <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                {t('openings.statsSectionWeak')}
              </Text>
              <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                {t('openings.statsFrequentErrorsHint')}
              </Text>
              {model.frequentErrors.length === 0 ? (
                <View
                  style={[styles.compactEmptySoft, { backgroundColor: colors.card }]}
                  testID="stats-difficulties-empty"
                >
                  <Text style={{ color: colors.foreground, fontSize: 14, fontFamily: 'Inter_600SemiBold' }}>
                    {t('openings.statsNoDifficultiesTitle')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsNoDifficultiesHint')}
                  </Text>
                </View>
              ) : (
                model.frequentErrors.slice(0, 40).map((p) => {
                  const folderName =
                    model.lines.find(
                      (l) => l.fileId === p.fileId && l.pathId === p.pathId,
                    )?.folderName ?? '';
                  const displayName =
                    model.lines.find(
                      (l) => l.fileId === p.fileId && l.pathId === p.pathId,
                    )?.displayName ?? p.pathId;
                  const moveNo = Math.floor(p.plyIndex / 2) + 1;
                  const isBlack = p.plyIndex % 2 === 1;
                  const moveLabel = p.expectedSan
                    ? `${moveNo}${isBlack ? '…' : '.'}${p.expectedSan}`
                    : `#${p.plyIndex}`;
                  const errorRate =
                    p.distinctPresentations > 0
                      ? Math.round((p.presentationsWithError / p.distinctPresentations) * 100)
                      : null;
                  return (
                  <Pressable
                    key={`${p.fileId}:${p.pathId}:${p.contentRevision}:${p.plyIndex}`}
                    onPress={() =>
                      router.push(
                        `/openings/stats-line?fileId=${encodeURIComponent(p.fileId)}&pathId=${encodeURIComponent(p.pathId)}${fromRecords ? '&from=records' : ''}` as Href,
                      )
                    }
                    style={[
                      styles.lineRowSoft,
                      { backgroundColor: colors.card },
                    ]}
                    testID={`stats-frequent-error-${p.fileId}-${p.plyIndex}`}
                  >
                    <Text style={[styles.lineName, { color: colors.foreground }]}>
                      {displayName}
                    </Text>
                    {folderName ? (
                      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                        {folderName}
                      </Text>
                    ) : null}
                    <Text style={{ color: colors.foreground, fontSize: 13 }}>
                      {moveLabel}
                    </Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                      {t('openings.statsFrequentErrorMeta', {
                        errors: p.presentationsWithError,
                        presentations: p.distinctPresentations,
                      })}
                      {errorRate != null ? ` · ${errorRate} %` : ''}
                      {' · '}
                      {p.status === 'current'
                        ? t('openings.statsFrequentErrorCurrent')
                        : p.status === 'corrected'
                          ? t('openings.statsFrequentErrorCorrected')
                          : t('openings.statsFrequentErrorStale')}
                    </Text>
                  </Pressable>
                  );
                })
              )}

              <Text style={[styles.blockTitle, { color: colors.mutedForeground, marginTop: 12 }]}>
                {t('openings.statsHistoryTitle')}
              </Text>
              {model.history.rows.map((s) => (
                <View
                  key={s.id}
                  style={[styles.lineRow, { borderColor: colors.border, backgroundColor: colors.card }]}
                >
                  <Text style={[styles.lineName, { color: colors.foreground }]}>
                    {t(`openings.statsMode.${s.exerciseMode}` as 'openings.statsMode.play')}
                    {' · '}
                    {t(`openings.statsSession.${s.status}` as 'openings.statsSession.completed')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {(s.endedAtIso || s.startedAtIso).slice(0, 16).replace('T', ' ')}
                    {' · '}
                    {formatDuration(s.activeDurationMs)}
                    {' · '}
                    {t('openings.statsHistoryMeta', {
                      wrong: s.wrongLegal,
                      hints: s.hintsUsed,
                      reveal: s.revealedCount,
                    })}
                  </Text>
                </View>
              ))}
              {model.history.rows.length < model.history.total ? (
                <Pressable
                  onPress={() => setHistoryLimit((n) => n + 40)}
                  style={[styles.resetBtn, { borderColor: colors.border }]}
                  testID="stats-history-more"
                >
                  <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>
                    {t('openings.statsHistoryMore', {
                      shown: model.history.rows.length,
                      total: model.history.total,
                    })}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </View>
    );
  };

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
      <ScreenHeader
        title={t('openings.statsTitle')}
        subtitle={t('openings.statsSubtitle')}
        onBack={() => router.replace(backHref)}
        backTestID="openings-stats-back"
      />

      {!access.ready || !ready ? (
        <View style={styles.contentCentered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <View style={styles.main} testID="openings-stats-main">
          <OpeningStatsFilterChrome
            section={section}
            onSectionChange={setSection}
            filters={filters}
            onFiltersChange={setFilters}
            folders={folders}
            tagNames={tagNames}
            labels={{
              nav: t('openings.statsNavSection'),
              overview: t('openings.statsSectionOverview'),
              progress: t('openings.statsSectionProgress'),
              lines: t('openings.statsSectionLines'),
              weak: t('openings.statsSectionWeak'),
              period: t('openings.statsPeriodSection'),
              period7: t('openings.statsPeriod.7d'),
              period30: t('openings.statsPeriod.30d'),
              period90: t('openings.statsPeriod.90d'),
              periodAll: t('openings.statsPeriod.all'),
              repertoire: t('openings.statsRepertoireSection'),
              sideAll: t('openings.statsSide.all'),
              sideWhite: t('openings.statsSide.white'),
              sideBlack: t('openings.statsSide.black'),
              favorites: t('openings.statsScopeFavorites'),
              allFolders: t('openings.statsAllFolders'),
              tags: t('openings.statsTagsLabel'),
              tagSearch: t('openings.statsTagSearch'),
              reset: t('openings.statsFiltersReset'),
            }}
          />
          {renderContent()}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 20, gap: 12 },
  main: { flex: 1, gap: 10, minHeight: 0 },
  contentPane: { flex: 1, minHeight: 0 },
  contentScroll: { flex: 1 },
  contentCentered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
    minHeight: 0,
  },
  hScroll: { flexGrow: 0, flexShrink: 0 },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
    paddingRight: 8,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
  },
  refreshBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    flexGrow: 0,
    flexShrink: 0,
  },
  body: { gap: 18, paddingBottom: 40 },
  block: { gap: 12 },
  blockTitle: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  modeHint: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  heroMetric: {
    fontSize: 18,
    fontFamily: 'Inter_600SemiBold',
    lineHeight: 24,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  metric: {
    width: '47%',
    borderWidth: 0,
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  metricValue: { fontSize: 22, fontFamily: 'Inter_700Bold' },
  metricLabel: { fontSize: 11, fontFamily: 'Inter_400Regular' },
  chartTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold', marginTop: 8 },
  search: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Inter_400Regular',
    minHeight: DesignTokens.minTouchTarget,
  },
  lineRow: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 2,
    marginBottom: 8,
  },
  lineRowSoft: {
    borderWidth: 0,
    borderRadius: 12,
    padding: 12,
    gap: 2,
    marginBottom: 8,
  },
  folderPedagogyRow: { gap: 6 },
  folderPedagogyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  lineName: { fontSize: 14, fontFamily: 'Inter_600SemiBold' },
  resetBtn: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    marginTop: 8,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  emptyTitle: { fontSize: 16, fontFamily: 'Inter_600SemiBold', textAlign: 'center' },
  cta: {
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  boardBlindRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  boardBlindTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  compactEmpty: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  compactEmptySoft: {
    borderWidth: 0,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
});
