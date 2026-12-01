/**
 * Openings statistics dashboard (PR07) — shared from Ouvertures hub and Records.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OptionChip } from '@/components/ui/OptionChip';
import { MasteryDistributionBar } from '@/components/openings/stats/MasteryDistributionBar';
import { StatsBarChart } from '@/components/openings/stats/StatsBarChart';
import { StatsMultiSeriesChart } from '@/components/openings/stats/StatsMultiSeriesChart';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsStore } from '@/lib/openingStats';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  buildOpeningStatsDashboard,
  countLinesInFolderScope,
  MODE_COMPARE_COLORS,
  resetOpeningStatsFilters,
  toggleDashboardTag,
  type OpeningStatsDashboardFilters,
  type OpeningStatsDashboardModel,
  type OpeningStatsLineSort,
  type OpeningStatsModeFilter,
  type OpeningStatsPeriodPreset,
  type OpeningStatsSideFilter,
  DEFAULT_OPENING_STATS_FILTERS,
} from '@/lib/openingStatsDashboard';
import type { OpeningExerciseModeId } from '@/lib/openingStats';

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
  const [sort, setSort] = useState<OpeningStatsLineSort>('mastery-asc');
  const [search, setSearch] = useState('');
  const [model, setModel] = useState<OpeningStatsDashboardModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<'overview' | 'progress' | 'lines' | 'weak'>('overview');

  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);
  const rootFolders = useMemo(
    () => folders.filter((f) => f.parentId == null || f.parentId === undefined),
    [folders],
  );
  const [showAllTags, setShowAllTags] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [tagNames, setTagNames] = useState<{ id: string; name: string }[]>([]);
  const [historyLimit, setHistoryLimit] = useState(40);
  const [compareModes, setCompareModes] = useState<OpeningExerciseModeId[]>([
    'play',
    'recite-line',
  ]);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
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
      setModel(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [files, filters, folders, historyLimit, search, sort]);

  useEffect(() => {
    if (!ready || access.locked) return;
    void reload();
  }, [access.locked, ready, reload]);

  const setPeriod = (period: OpeningStatsPeriodPreset) =>
    setFilters((f) => ({ ...f, period }));
  const setSide = (side: OpeningStatsSideFilter) => setFilters((f) => ({ ...f, side }));
  const setMode = (mode: OpeningStatsModeFilter) => setFilters((f) => ({ ...f, mode }));

  const toggleCompareMode = (mode: OpeningExerciseModeId) => {
    setCompareModes((prev) => {
      if (prev.includes(mode)) {
        if (prev.length <= 1) return prev;
        return prev.filter((m) => m !== mode);
      }
      return [...prev, mode].slice(0, 3);
    });
  };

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
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {(['7d', '30d', '90d', 'all'] as OpeningStatsPeriodPreset[]).map((p) => (
              <OptionChip
                key={p}
                label={t(`openings.statsPeriod.${p}` as 'openings.statsPeriod.7d')}
                active={filters.period === p}
                onPress={() => setPeriod(p)}
                testID={`stats-period-${p}`}
              />
            ))}
          </ScrollView>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {(['all', 'white', 'black'] as OpeningStatsSideFilter[]).map((s) => (
              <OptionChip
                key={s}
                label={t(`openings.statsSide.${s}` as 'openings.statsSide.all')}
                active={filters.side === s}
                onPress={() => setSide(s)}
                testID={`stats-side-${s}`}
              />
            ))}
            {(['all', 'play', 'recite-line', 'review'] as OpeningStatsModeFilter[]).map((m) => (
              <OptionChip
                key={m}
                label={t(`openings.statsMode.${m}` as 'openings.statsMode.all')}
                active={filters.mode === m}
                onPress={() => setMode(m)}
                testID={`stats-mode-${m}`}
              />
            ))}
            <OptionChip
              label={t('openings.statsScopeFavorites')}
              active={!!filters.favoritesOnly}
              onPress={() =>
                setFilters((f) => ({
                  ...f,
                  favoritesOnly: !f.favoritesOnly,
                }))
              }
              testID="stats-scope-favorites"
            />
            {rootFolders.map((folder) => (
              <OptionChip
                key={folder.id}
                label={folder.name}
                active={filters.scope.kind === 'folder' && filters.scope.folderId === folder.id}
                onPress={() =>
                  setFilters((f) => ({
                    ...f,
                    scope:
                      f.scope.kind === 'folder' && f.scope.folderId === folder.id
                        ? { kind: 'all' }
                        : { kind: 'folder', folderId: folder.id },
                  }))
                }
                testID={`stats-scope-folder-${folder.id}`}
              />
            ))}
            {tagNames.slice(0, 8).map((tag) => (
              <OptionChip
                key={tag.id}
                label={tag.name}
                active={filters.tagIds?.includes(tag.id) ?? false}
                onPress={() => setFilters((f) => ({ ...f, tagIds: toggleDashboardTag(f.tagIds ?? [], tag.id) }))}
                testID={`stats-scope-tag-${tag.id}`}
              />
            ))}
            <OptionChip
              label={`${t('openings.statsAllTags')} (${filters.tagIds?.length ?? 0})`}
              active={showAllTags}
              onPress={() => setShowAllTags((v) => !v)}
            />
            <OptionChip
              label={t('openings.statsFiltersReset')}
              active={false}
              onPress={() => setFilters(resetOpeningStatsFilters())}
              testID="stats-filters-reset"
            />
          </ScrollView>

          {(filters.tagIds?.length ?? 0) > 0 && (
            <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={styles.filterRow}>
              {tagNames.filter((tag) => filters.tagIds?.includes(tag.id)).map((tag) => (
                <OptionChip key={tag.id} label={`${tag.name} ×`} active
                  onPress={() => setFilters((f) => ({ ...f, tagIds: toggleDashboardTag(f.tagIds ?? [], tag.id) }))} />
              ))}
            </ScrollView>
          )}
          {showAllTags && (
            <View style={{ maxHeight: 220, paddingHorizontal: 12 }}>
              <TextInput value={tagSearch} onChangeText={setTagSearch}
                placeholder={t('openings.statsTagSearch')} placeholderTextColor={colors.mutedForeground}
                style={{ color: colors.foreground, padding: 8 }} />
              <FlatList
                keyboardShouldPersistTaps="handled"
                data={tagNames.filter((tag) => tag.name.toLocaleLowerCase().includes(tagSearch.toLocaleLowerCase()))}
                keyExtractor={(tag) => tag.id}
                renderItem={({ item: tag }) => (
                  <OptionChip label={tag.name} active={filters.tagIds?.includes(tag.id) ?? false}
                    onPress={() => setFilters((f) => ({ ...f, tagIds: toggleDashboardTag(f.tagIds ?? [], tag.id) }))} />
                )}
              />
            </View>
          )}

          <View style={styles.sectionTabs}>
            {(
              [
                ['overview', 'openings.statsSectionOverview'],
                ['progress', 'openings.statsSectionProgress'],
                ['lines', 'openings.statsSectionLines'],
                ['weak', 'openings.statsSectionWeak'],
              ] as const
            ).map(([id, key]) => (
              <OptionChip
                key={id}
                label={t(key)}
                active={section === id}
                onPress={() => setSection(id)}
                testID={`stats-section-${id}`}
              />
            ))}
          </View>

          {loading && !model ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : error ? (
            <Text style={{ color: colors.destructive, padding: 16 }}>{error}</Text>
          ) : !model || model.overview.linesRegistered === 0 ? (
            <View style={styles.centered}>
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
          ) : model.overview.completedSessions === 0 &&
            model.overview.evaluatedMoves === 0 &&
            section !== 'lines' ? (
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
                {t('openings.statsEmptyTraining')}
              </Text>
              <Pressable
                onPress={() => router.push('/openings/review' as Href)}
                style={[styles.cta, { backgroundColor: colors.primary }]}
                testID="stats-go-train"
              >
                <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                  {t('openings.review')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
              testID="openings-stats-body"
            >
              {section === 'overview' ? (
                <View style={styles.block}>
                  <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                    {t('openings.statsSectionOverview')}
                  </Text>
                  <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                    {t('openings.statsPeriodPerfHint')}
                  </Text>
                  <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                    {t('openings.statsCurrentMasteryHint', {
                      mode: t(`openings.statsMode.${filters.mode}` as 'openings.statsMode.all'),
                    })}
                  </Text>
                  <View style={styles.grid}>
                    {[
                      [t('openings.statsMetricLines'), String(model.overview.linesRegistered)],
                      [t('openings.statsMetricWorked'), String(model.overview.linesWorked)],
                      [t('openings.statsMetricNew'), String(model.overview.linesNeverEvaluated)],
                      [t('openings.statsMetricMastered'), String(model.overview.mastery.mastered)],
                      [t('openings.statsMetricLearning'), String(model.overview.mastery.learning)],
                      [t('openings.statsMetricFragile'), String(model.overview.mastery.fragile)],
                      [t('openings.statsMetricDue'), String(model.overview.linesDue)],
                      [t('openings.statsMetricSessions'), String(model.overview.completedSessions)],
                      [t('openings.statsMetricMoves'), String(model.overview.evaluatedMoves)],
                      [
                        t('openings.statsMetricTime'),
                        formatDuration(model.overview.activeDurationMs),
                      ],
                      [t('openings.statsMetricFirstTry'), formatRate(model.overview.firstTryRate)],
                      [
                        t('openings.statsMetricAutonomous'),
                        formatRate(model.overview.autonomousRate),
                      ],
                    ].map(([label, value]) => (
                      <View
                        key={label}
                        style={[styles.metric, { borderColor: colors.border, backgroundColor: colors.card }]}
                      >
                        <Text style={[styles.metricValue, { color: colors.foreground }]}>{value}</Text>
                        <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>
                  <MasteryDistributionBar
                    counts={model.overview.mastery}
                    dueCount={model.overview.linesDue}
                    labels={{
                      new: t('openings.masteryStatusNew'),
                      fragile: t('openings.masteryStatusFragile'),
                      learning: t('openings.masteryStatusLearning'),
                      mastered: t('openings.masteryStatusMastered'),
                      due: t('openings.masteryStatusDue'),
                    }}
                  />
                  {filters.mode === 'all' && model.modeComparison.length > 1 ? (
                    <View style={styles.block}>
                      <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                        {t('openings.statsModeCompareTitle')}
                      </Text>
                      {model.modeComparison.map((row) => (
                        <View
                          key={row.exerciseMode}
                          style={[
                            styles.lineRow,
                            { borderColor: colors.border, backgroundColor: colors.card },
                          ]}
                        >
                          <Text style={[styles.lineName, { color: colors.foreground }]}>
                            {t(`openings.statsMode.${row.exerciseMode}` as 'openings.statsMode.play')}
                          </Text>
                          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                            {t('openings.statsModeCompareMeta', {
                              firstTry: formatRate(row.firstTryRate),
                              autonomous: formatRate(row.autonomousRate),
                              sessions: row.completedSessions,
                              moves: row.evaluatedMoves,
                            })}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {filters.scope.kind === 'folder' ? (
                    <Pressable
                      onPress={() => {
                        const folderId = filters.scope.kind === 'folder' ? filters.scope.folderId : undefined;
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
                    style={[styles.resetBtn, { borderColor: colors.destructive }]}
                    testID="stats-reset-all"
                  >
                    <Text style={{ color: colors.destructive, fontFamily: 'Inter_600SemiBold' }}>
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
                    {t('openings.statsHistoryMasteryHint')}
                  </Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
                    {(['play', 'recite-line', 'review'] as OpeningExerciseModeId[]).map((mode) => (
                      <OptionChip
                        key={mode}
                        label={t(`openings.statsMode.${mode}` as 'openings.statsMode.play')}
                        active={compareModes.includes(mode)}
                        onPress={() => toggleCompareMode(mode)}
                        testID={`stats-compare-${mode}`}
                      />
                    ))}
                  </ScrollView>
                  {(['firstTry', 'autonomous', 'mastery'] as const).map((metric) => {
                    const title =
                      metric === 'firstTry'
                        ? t('openings.statsChartFirstTry')
                        : metric === 'autonomous'
                          ? t('openings.statsChartAutonomous')
                          : t('openings.statsChartMastery');
                    const labels =
                      model.modeProgression[0]?.points.map((p) => p.label) ??
                      model.progression.map((p) => p.label);
                    const series = compareModes.map((mode) => {
                      const row = model.modeProgression.find((s) => s.exerciseMode === mode);
                      const color =
                        MODE_COMPARE_COLORS[mode as keyof typeof MODE_COMPARE_COLORS] ??
                        colors.primary;
                      return {
                        id: mode,
                        label: row?.available
                          ? t(`openings.statsMode.${mode}` as 'openings.statsMode.play')
                          : `${t(`openings.statsMode.${mode}` as 'openings.statsMode.play')} (${t('openings.statsModeUnavailable')})`,
                        color,
                        values: (row?.points ?? model.progression).map((p) => {
                          if (!row?.available) return null;
                          if (metric === 'mastery') return p.masteryAverage;
                          if (p.empty) return null;
                          const rate = metric === 'firstTry' ? p.firstTryRate : p.autonomousRate;
                          return rate == null ? null : rate * 100;
                        }),
                      };
                    });
                    return (
                      <View key={metric} style={{ gap: 6 }}>
                        <Text style={[styles.chartTitle, { color: colors.foreground }]}>{title}</Text>
                        <StatsMultiSeriesChart
                          labels={labels}
                          series={series}
                          accessibilityLabel={title}
                          valueSuffix="%"
                        />
                      </View>
                    );
                  })}
                  <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                    {t('openings.statsChartSessions')}
                  </Text>
                  <StatsBarChart
                    points={model.progression.map((p) => ({
                      label: p.label,
                      value: p.empty && p.completedSessions === 0 ? null : p.completedSessions,
                    }))}
                    accessibilityLabel={t('openings.statsChartSessions')}
                  />
                  <Text style={[styles.chartTitle, { color: colors.foreground }]}>
                    {t('openings.statsChartTime')}
                  </Text>
                  <StatsBarChart
                    points={model.progression.map((p) => ({
                      label: p.label,
                      value:
                        p.empty && p.activeDurationMs === 0
                          ? null
                          : Math.round(p.activeDurationMs / 60_000),
                    }))}
                    accessibilityLabel={t('openings.statsChartTime')}
                    valueSuffix="m"
                  />
                  <Text style={[styles.modeHint, { color: colors.mutedForeground }]}>
                    {t('openings.statsEmptyBucketHint')}
                  </Text>
                </View>
              ) : null}

              {section === 'lines' ? (
                <View style={styles.block}>
                  <Text style={[styles.blockTitle, { color: colors.mutedForeground }]}>
                    {t('openings.statsSectionLines')}
                  </Text>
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
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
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
                        style={[styles.lineRow, { borderColor: colors.border, backgroundColor: colors.card }]}
                        testID={`stats-line-${item.fileId}`}
                      >
                        <Text style={[styles.lineName, { color: colors.foreground }]}>
                          {item.displayName}
                        </Text>
                        <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                          {item.folderName}
                          {' · '}
                          {item.scorePercent == null
                            ? t('openings.masteryStatusNew')
                            : `${item.scorePercent} % · ${t(
                                `openings.masteryStatus${item.status === 'due' ? 'Due' : item.status === 'fragile' ? 'Fragile' : item.status === 'learning' ? 'Learning' : item.status === 'mastered' ? 'Mastered' : 'New'}` as 'openings.masteryStatusNew',
                              )}`}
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
                  {model.weakPlies.length === 0 ? (
                    <Text style={{ color: colors.mutedForeground }}>{t('openings.statsNoWeakPlies')}</Text>
                  ) : (
                    model.weakPlies.map((p) => (
                      <View
                        key={`${p.lineKey}:${p.plyIndex}:${p.exerciseMode}`}
                        style={[styles.lineRow, { borderColor: colors.border, backgroundColor: colors.card }]}
                      >
                        <Text style={[styles.lineName, { color: colors.foreground }]}>
                          #{p.plyIndex + 1} {p.expectedSan ?? '—'}
                        </Text>
                        <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                          {t('openings.statsWeakMeta', {
                            asked: p.timesAsked,
                            wrong: p.wrongLegal,
                            reveal: p.revealedCount,
                            fragility: Math.round(p.fragility * 100),
                          })}
                          {p.lowSample ? ` · ${t('openings.statsLowSample')}` : ''}
                        </Text>
                        {p.fenBefore ? (
                          <Text
                            style={{ color: colors.mutedForeground, fontSize: 11, fontFamily: 'Inter_400Regular' }}
                            numberOfLines={1}
                          >
                            {t('openings.statsFenBefore', { fen: p.fenBefore.split(' ').slice(0, 4).join(' ') })}
                          </Text>
                        ) : (
                          <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                            {t('openings.statsFenUnavailable')}
                          </Text>
                        )}
                        <Pressable
                          onPress={() =>
                            router.push(
                              `/openings/stats-line?fileId=${encodeURIComponent(p.fileId)}&pathId=${encodeURIComponent(p.pathId)}&from=${fromRecords ? 'records' : 'openings'}` as Href,
                            )
                          }
                        >
                          <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold', marginTop: 4 }}>
                            {t('openings.statsTrainLine')}
                          </Text>
                        </Pressable>
                      </View>
                    ))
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

              {model ? (
                <Text style={[styles.perf, { color: colors.mutedForeground }]}>
                  {t('openings.statsBuiltIn', { ms: model.durationMs })}
                </Text>
              ) : null}
            </ScrollView>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 14, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  filterRow: { gap: 8, paddingVertical: 4, paddingRight: 8 },
  sectionTabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  body: { gap: 16, paddingBottom: 24 },
  block: { gap: 10 },
  blockTitle: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  modeHint: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: {
    width: '47%',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  metricValue: { fontSize: 18, fontFamily: 'Inter_600SemiBold' },
  metricLabel: { fontSize: 11, fontFamily: 'Inter_400Regular' },
  chartTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold', marginTop: 8 },
  search: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Inter_400Regular',
    minHeight: DesignTokens.minTouchTarget,
  },
  lineRow: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 2,
    marginBottom: 8,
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
  perf: { fontSize: 11, fontFamily: 'Inter_400Regular', textAlign: 'center' },
});
