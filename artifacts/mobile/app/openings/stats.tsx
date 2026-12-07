import { isLowSampleFirstTry, isLowSamplePerfectAttempts } from '@/lib/openingPedagogy/uxThresholds';
/**
 * Openings statistics dashboard (PR07) — shared from Ouvertures hub and Records.
 *
 * Filter chrome is flex-locked (flexGrow/flexShrink 0). Only the content pane
 * flexes — otherwise horizontal chip rows steal/collapse vertical space on Pixel.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { OptionChip } from '@/components/ui/OptionChip';
import { ActivityCalendarSection } from '@/components/openings/stats/ActivityCalendarSection';
import { PedagogicalDistributionBar, pedagogicalStateColors } from '@/components/openings/stats/PedagogicalDistributionBar';
import { PedagogicalKnowledgeDonut } from '@/components/openings/stats/PedagogicalKnowledgeDonut';
import { StatsHelpPanel } from '@/components/openings/stats/StatsHelpPanel';
import { StatsMultiSeriesChart } from '@/components/openings/stats/StatsMultiSeriesChart';
import { VisualExerciseHistoryStrip } from '@/components/openings/stats/VisualExerciseHistoryStrip';
import {
  OpeningStatsFilterChrome,
  type StatsSectionId,
} from '@/components/openings/stats/OpeningStatsFilterChrome';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { filterEventsByPeriod } from '@/lib/openingStats/aggregate';
import { openingStatsStore } from '@/lib/openingStats';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  type PedagogicalStateId,
} from '@/lib/openingPedagogy';
import {
  buildOpeningStatsDashboard,
  periodPresetToStatsPeriod,
  UNIFIED_RATE_MODES,
  countLinesInFolderScope,
  type OpeningStatsDashboardFilters,
  type OpeningStatsDashboardModel,
  type OpeningStatsLineSort,
  DEFAULT_OPENING_STATS_FILTERS,
} from '@/lib/openingStatsDashboard';

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

function formatRate(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 100)} %`;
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
  const { t, language } = useTranslation();
  const dateLabel = (iso: string, monthly = false) => new Intl.DateTimeFormat(language,
    monthly ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' },
  ).format(new Date(iso));
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromRecords = (Array.isArray(params.from) ? params.from[0] : params.from) === 'records';
  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();

  const [filters, setFilters] = useState<OpeningStatsDashboardFilters>(DEFAULT_OPENING_STATS_FILTERS);
  // Prefer last activity so a just-trained line is not buried under never-evaluated rows.
  const [sortOpen, setSortOpen] = useState(false);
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
  const [stateFilter, setStateFilter] = useState<PedagogicalStateId | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [searchCollapsed, setSearchCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [difficultyLimit, setDifficultyLimit] = useState(20);
  const [folderLimits, setFolderLimits] = useState<Record<string, number>>({});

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
  }, [files, filters, folders, search, sort]);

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

  const lineHref = (fileId: string, pathId: string, ply?: number) => {
    const query = new URLSearchParams({ fileId, pathId, from: fromRecords ? 'records' : 'openings' });
    if (ply != null) query.set('ply', String(ply));
    if (model) { query.set('period', model.filters.period); query.set('asOf', model.builtAtIso); }
    return `/openings/stats-line?${query}` as Href;
  };
  const openAttempt = ({ sessionId, fileId, pathId }: { sessionId: string; fileId: string; pathId: string }, ply?: number) => {
    const query = new URLSearchParams({ sessionId, fileId, pathId, from: fromRecords ? 'records' : 'openings' });
    if (ply != null) query.set('ply', String(ply));
    router.push(`/openings/stats-attempt?${query}` as Href);
  };
  const labels = {
    unworked: t('openings.statsMetricUnworked'),
    learning: t('openings.statsMetricLearning'),
    acquired: t('openings.statsMetricAcquired'),
    consolidate: t('openings.statsMetricConsolidate'),
  };
  const card = [
    styles.card,
    { backgroundColor: colors.card, borderColor: colors.border },
  ];
  const title = [styles.chartTitle, { color: colors.foreground }];
  const muted = [styles.modeHint, { color: colors.mutedForeground }];
  const sectionSep = [styles.sectionSep, { backgroundColor: colors.border }];
  const cardTitle = (icon: keyof typeof Ionicons.glyphMap, label: string) => (
    <View style={styles.heading}>
      <Ionicons name={icon} color={colors.primary} size={17} />
      <Text style={title}>{label}</Text>
    </View>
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
    const { performance, discovery, todayWork } = model;
    const linesByKey = new Map(model.lines.map((line) => [`${line.fileId}:${line.pathId}`, line]));
    const openWork = (key: string | undefined) => {
      const line = key ? linesByKey.get(key) : undefined;
      if (line) router.push(lineHref(line.fileId, line.pathId));
    };
    const learning = [...model.pedagogy.states].find(([, state]) => state.state === 'learning');
    const difficultPosition = model.frequentErrors.find((position) => position.status === 'current');
    const work = [
      { id: 'due', key: todayWork.dueLineKeys[0], label: t('openings.statsWorkDue', { count: todayWork.dueLineKeys.length }) },
      { id: 'consolidate', key: todayWork.consolidateLineKeys[0], label: t('openings.statsWorkConsolidate', { count: todayWork.consolidateLineKeys.length }) },
      { id: 'frequent', key: difficultPosition && `${difficultPosition.fileId}:${difficultPosition.pathId}`, label: t('openings.statsWorkDifficulty') },
      { id: 'learn', key: todayWork.dueLineKeys.length || todayWork.consolidateLineKeys.length ? undefined : learning?.[0], label: t('openings.statsWorkLearn') },
      { id: 'unworked', key: todayWork.unworkedLineKeys[0], label: t('openings.statsWorkDiscover') },
    ].filter((item) => item.key);
    const rowsByFolder = new Map<string, typeof model.lineRows>();
    if (section === 'lines') {
      for (const row of model.lineRows) {
        if (stateFilter && row.pedagogicalState !== stateFilter) continue;
        const rows = rowsByFolder.get(row.folderId);
        if (rows) rows.push(row);
        else rowsByFolder.set(row.folderId, [row]);
      }
    }
    const folderById = new Map(model.folderPedagogy.map((folder) => [folder.folderId, folder]));
    const matchingFolders = new Set(rowsByFolder.keys());
    for (const id of rowsByFolder.keys()) {
      let ancestor = folderById.get(id)?.parentId;
      while (ancestor && !matchingFolders.has(ancestor)) {
        matchingFolders.add(ancestor);
        ancestor = folderById.get(ancestor)?.parentId;
      }
    }
    const folderIsOpen = (id: string) => search.trim() ? !searchCollapsed.has(id) : expanded.has(id);
    const orderedFolders: { folder: OpeningStatsDashboardModel['folderPedagogy'][number]; depth: number }[] = [];
    const addFolder = (id: string, depth: number) => {
      const folder = folderById.get(id);
      if (!folder || !matchingFolders.has(id)) return;
      orderedFolders.push({ folder, depth });
      if (folderIsOpen(id)) {
        for (const child of folder.childFolderIds) addFolder(child, depth + 1);
      }
    };
    for (const folder of model.folderPedagogy) {
      if (!folder.parentId || !matchingFolders.has(folder.parentId)) addFolder(folder.folderId, 0);
    }
    const sidesByFolder = new Map(folders.map((folder) => [folder.id, folder.side]));
    const variantOrder = new Map<string, number>();
    const variantCounts = new Map<string, number>();
    for (const line of model.lines) {
      const group = JSON.stringify([line.folderId, line.displayName]);
      const ordinal = (variantCounts.get(group) ?? 0) + 1;
      variantCounts.set(group, ordinal);
      variantOrder.set(`${line.fileId}:${line.pathId}`, ordinal);
    }
    const firstBucket = model.progression.findIndex((point) => !point.empty);
    let lastBucket = model.progression.length;
    while (lastBucket > firstBucket && model.progression[lastBucket - 1]?.empty) lastBucket -= 1;
    const timeline = firstBucket < 0 ? [] : model.progression.slice(firstBucket, lastBucket);
    const lastAcquisition = model.acquisitionProgression.points.at(-1);
    const firstTry = performance.firstTryRate;
    const lowFirstTrySample = isLowSampleFirstTry(firstTry.denominator);
    const unaided = performance.unaidedAttemptRate;
    const perfect = performance.perfectAttemptRate;
    const boardBlind = model.modalityPerformance;
    const unknownMoves = boardBlind.unclassifiedMoves;
    const recentErrors = new Map<string, typeof model.events[number]>();
    if (section === 'weak') {
      const period = periodPresetToStatsPeriod(model.filters.period, Date.parse(model.builtAtIso));
      const sessionIds = new Set(model.sessions.map((session) => session.id));
      const errors = filterEventsByPeriod(model.events, period).filter((event) =>
        (event.outcome === 'wrong-legal' ||
          (event.wrongCountOnPly > 0 && event.proposedSan != null && event.proposedSan !== event.expectedSan)) &&
        sessionIds.has(event.sessionId) && UNIFIED_RATE_MODES.includes(event.exerciseMode) &&
        linesByKey.has(`${event.line.fileId}:${event.line.pathId}`),
      ).sort((a, b) => b.atMs - a.atMs);
      for (const event of errors) {
        const key = `${event.sessionId}:${event.line.fileId}:${event.line.pathId}:${event.plyIndex}`;
        if (!recentErrors.has(key)) recentErrors.set(key, event);
        if (recentErrors.size === 5) break;
      }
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
              <View style={card} testID="stats-knowledge-overview">
                {cardTitle('pie-chart-outline', t('openings.statsKnowledgeTitle'))}
                <Text style={muted}>{t('openings.statsKnowledgeHint')}</Text>
                <PedagogicalKnowledgeDonut
                  counts={model.pedagogy.counts}
                  labels={labels}
                  onSelectState={(state) => {
                    setStateFilter(state);
                    setSection('lines');
                  }}
                />
                <View style={{ marginTop: 12 }} testID="stats-activation-separate">
                  <View style={styles.heading}>
                    <Text style={[title, { flex: 1 }]}>{t('openings.statsActivatedReview')}</Text>
                    <Text
                      style={{ color: colors.primary, fontFamily: 'Inter_700Bold' }}
                      testID="stats-activation-count"
                    >
                      {model.reviewActivation.available
                        ? `${model.reviewActivation.activatedLines} / ${model.reviewActivation.totalLines}`
                        : '—'}
                    </Text>
                  </View>
                  {model.reviewActivation.available ? (
                    <View style={[styles.activationTrack, { backgroundColor: colors.border }]}>
                      <View
                        style={{
                          width: `${Math.min(
                            100,
                            model.reviewActivation.totalLines > 0
                              ? (model.reviewActivation.activatedLines /
                                  model.reviewActivation.totalLines) *
                                100
                              : 0,
                          )}%`,
                          backgroundColor: colors.primary,
                          height: 8,
                          borderRadius: 4,
                        }}
                      />
                    </View>
                  ) : (
                    <Text style={muted} testID="stats-activation-unavailable">
                      {t('openings.statsActivationUnavailable')}
                    </Text>
                  )}
                  <Text style={muted}>{t('openings.statsActivationVsKnowledge')}</Text>
                </View>
                {discovery.acquired === 0 && discovery.discovered > 0 ? (
                  <Text style={muted} testID="stats-beginner-hint">{t('openings.statsBeginnerAcquisitionHint')}</Text>
                ) : null}
              </View>

              <View style={card} testID="stats-by-opening">
                {cardTitle('folder-outline', t('openings.statsByOpening'))}
                <Text style={muted}>{t('openings.statsByOpeningHint')}</Text>
                {(() => {
                  const openOpeningFolder = (folderId: string) => {
                    setStateFilter(null);
                    setFilters((prev) => ({
                      ...prev,
                      scope: { kind: 'folder', folderId },
                    }));
                    setSection('lines');
                  };
                  const toggleOpeningExpand = (folderId: string) => {
                    setExpanded((prev) => {
                      const next = new Set(prev);
                      if (next.has(folderId)) next.delete(folderId);
                      else next.add(folderId);
                      return next;
                    });
                  };
                  const renderOpeningFolder = (folderId: string, depth: number): React.ReactNode => {
                    const folder = folderById.get(folderId);
                    if (!folder || folder.counts.total <= 0) return null;
                    const childIds = folder.childFolderIds.filter((id) => {
                      const child = folderById.get(id);
                      return child != null && child.counts.total > 0;
                    });
                    const isOpen = expanded.has(folder.folderId);
                    const acquiredPct =
                      folder.counts.total > 0
                        ? Math.round((folder.counts.acquired / folder.counts.total) * 100)
                        : 0;
                    const activatedLabel = model.reviewActivation.available
                      ? t('openings.statsOpeningActivated', {
                          count: folder.activatedLines,
                          total: folder.counts.total,
                        })
                      : t('openings.statsActivationUnavailableShort');
                    return (
                      <View key={folder.folderId}>
                        <View
                          style={[styles.openingRow, { paddingLeft: Math.min(24, depth * 12) }]}
                          testID={`stats-opening-${folder.folderId}`}
                        >
                          {childIds.length > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => toggleOpeningExpand(folder.folderId)}
                              hitSlop={8}
                              testID={`stats-opening-expand-${folder.folderId}`}
                              style={{ paddingRight: 4, justifyContent: 'center' }}
                            >
                              <Ionicons
                                name={isOpen ? 'chevron-down' : 'chevron-forward'}
                                size={16}
                                color={colors.mutedForeground}
                              />
                            </Pressable>
                          ) : (
                            <View style={{ width: 20 }} />
                          )}
                          <Pressable
                            style={{ flex: 1, gap: 6 }}
                            onPress={() => openOpeningFolder(folder.folderId)}
                          >
                            <View style={styles.heading}>
                              <Text style={[title, { flex: 1 }]} numberOfLines={1}>
                                {folder.folderName}
                              </Text>
                              <Text style={muted}>
                                {t('openings.statsOpeningLineCount', {
                                  count: folder.counts.total,
                                })}
                              </Text>
                              <Ionicons
                                name="chevron-forward"
                                size={16}
                                color={colors.mutedForeground}
                              />
                            </View>
                            <PedagogicalDistributionBar counts={folder.counts} labels={labels} />
                            <Text style={muted}>
                              {t('openings.statsOpeningAcquired', {
                                count: folder.counts.acquired,
                                percent: acquiredPct,
                              })}
                              {' · '}
                              {activatedLabel}
                            </Text>
                          </Pressable>
                        </View>
                        {isOpen
                          ? childIds.map((childId) => renderOpeningFolder(childId, depth + 1))
                          : null}
                      </View>
                    );
                  };
                  const roots = model.folderPedagogy.filter(
                    (folder) =>
                      folder.counts.total > 0 &&
                      (!folder.parentId || !folderById.has(folder.parentId)),
                  );
                  return (
                    <>
                      {roots.map((folder) => renderOpeningFolder(folder.folderId, 0))}
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          setStateFilter(null);
                          setFilters((prev) => ({
                            ...prev,
                            scope: { kind: 'all' },
                          }));
                          setSection('lines');
                        }}
                        style={styles.openingRow}
                        testID="stats-by-opening-see-all"
                      >
                        <Text style={[title, { flex: 1, color: colors.primary }]}>
                          {t('openings.statsByOpeningSeeAll')}
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                      </Pressable>
                    </>
                  );
                })()}
              </View>

              <Pressable
                onPress={() => router.push('/openings/training' as Href)}
                style={[styles.workButton, { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }]}
                testID="stats-link-training"
              >
                <Text style={[title, { color: colors.foreground, flex: 1 }]}>
                  {t('openings.statsLinkTraining')}
                </Text>
                <Ionicons name="chevron-forward" size={16} color={colors.primary} />
              </Pressable>

              {work.length > 0 && (
                <View style={card} testID="stats-what-to-work">
                  {cardTitle('flash-outline', t('openings.statsWhatToWorkNow'))}
                  <Text style={muted}>{t('openings.statsWhatToWorkHint')}</Text>
                  {work.map((item, index) => (
                    <Pressable key={item.id} accessibilityRole="button" testID={`stats-work-${item.id}`}
                      style={[styles.workButton, { backgroundColor: index === 0 ? colors.primary : colors.background }]}
                      onPress={() => openWork(item.key)}>
                      <Text style={[title, { color: index === 0 ? colors.primaryForeground : colors.foreground }]}>
                        {item.label}
                      </Text>
                      <Ionicons name="chevron-forward" size={16}
                        color={index === 0 ? colors.primaryForeground : colors.primary} />
                    </Pressable>
                  ))}
                </View>
              )}

              <View style={sectionSep} />
              {/* Focus B: open key metrics — no card chrome around the KPI strip */}
              <View testID="stats-period-performance" style={styles.openSection}>
                {cardTitle('stats-chart-outline', t('openings.statsPerformancesTitle'))}
                <Text style={muted}>{t('openings.statsPerformancesHint')}</Text>
                <View style={styles.grid}>
                  <View style={styles.metric} testID="stats-kpi-first-try">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {firstTry.denominator > 0
                        ? lowFirstTrySample
                          ? `${firstTry.numerator}/${firstTry.denominator}`
                          : formatRate(firstTry.rate)
                        : '—'}
                    </Text>
                    <Text style={title}>{t('openings.statsMetricFirstTry')}</Text>
                    <Text style={muted}>
                      {firstTry.denominator > 0
                        ? t('openings.exerciseCountsMoves', {
                            num: firstTry.numerator,
                            den: firstTry.denominator,
                          })
                        : t('openings.statsNoDataYet')}
                    </Text>
                  </View>
                  <View style={styles.metric} testID="stats-kpi-unaided">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {unaided.denominator > 0 ? formatRate(unaided.rate) : '—'}
                    </Text>
                    <Text style={title}>{t('openings.exerciseUnaidedRate')}</Text>
                    <Text style={muted}>
                      {unaided.denominator > 0
                        ? t('openings.exerciseCountsExercises', {
                            num: unaided.numerator,
                            den: unaided.denominator,
                          })
                        : t('openings.statsNoDataYet')}
                    </Text>
                  </View>
                  <View style={styles.metric} testID="stats-kpi-perfect">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {perfect.denominator > 0 ? formatRate(perfect.rate) : '—'}
                    </Text>
                    <Text style={title}>{t('openings.exerciseResultPerfect')}</Text>
                    <Text style={muted}>
                      {perfect.denominator > 0
                        ? t('openings.exerciseCountsExercises', {
                            num: perfect.numerator,
                            den: perfect.denominator,
                          })
                        : t('openings.statsNoDataYet')}
                    </Text>
                  </View>
                </View>
                {(lowFirstTrySample || isLowSamplePerfectAttempts(unaided.denominator)) && (
                  <Text style={muted}>{t('openings.statsLowSample')}</Text>
                )}
                <View style={[styles.grid, { marginTop: 4 }]} testID="stats-activity-metrics">
                  <View style={styles.metric} testID="stats-kpi-time">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {performance.activeDurationMs > 0
                        ? formatDuration(performance.activeDurationMs)
                        : '—'}
                    </Text>
                    <Text style={title}>{t('openings.statsMetricTime')}</Text>
                  </View>
                  <View style={styles.metric} testID="stats-kpi-distinct-lines">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {performance.distinctLinesWorked > 0
                        ? String(performance.distinctLinesWorked)
                        : '—'}
                    </Text>
                    <Text style={title}>{t('openings.statsMetricDistinctLines')}</Text>
                  </View>
                  <View style={styles.metric} testID="stats-kpi-completed">
                    <Text style={[styles.metricValue, { color: colors.foreground }]}>
                      {performance.completedEvaluableAttempts > 0
                        ? String(performance.completedEvaluableAttempts)
                        : '—'}
                    </Text>
                    <Text style={title}>{t('openings.statsMetricCompletedExercises')}</Text>
                  </View>
                </View>
                {(() => {
                  let lastAt: string | null = null;
                  for (const folder of model.folderPedagogy) {
                    if (
                      folder.lastActivityAtIso &&
                      (!lastAt || folder.lastActivityAtIso > lastAt)
                    ) {
                      lastAt = folder.lastActivityAtIso;
                    }
                  }
                  if (!lastAt) return null;
                  return (
                    <Text style={muted} testID="stats-last-activity">
                      {t('openings.statsLastActivity', {
                        when: new Date(lastAt).toLocaleString(language, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }),
                      })}
                    </Text>
                  );
                })()}
              </View>

              {model.modeComparison.some((row) => row.evaluatedMoves > 0) ? (
                <View style={card} testID="stats-mode-comparison">
                  {cardTitle('swap-horizontal-outline', t('openings.statsModeComparison'))}
                  <Text style={muted}>{t('openings.statsModeComparisonHint')}</Text>
                  {model.modeComparison
                    .filter((row) => row.exerciseMode === 'play' || row.exerciseMode === 'recite-line')
                    .map((row) => (
                      <View key={row.exerciseMode} style={styles.heading}>
                        <Text style={[title, { flex: 1 }]}>
                          {row.exerciseMode === 'play'
                            ? t('openings.trainModePlay')
                            : t('openings.trainModeRecite')}
                        </Text>
                        <Text style={muted}>
                          {row.evaluatedMoves > 0 ? formatRate(row.firstTryRate) : '—'}
                          {row.evaluatedMoves > 0
                            ? ` · ${t('openings.statsBoardBlindVolume', { count: row.evaluatedMoves })}`
                            : ''}
                        </Text>
                      </View>
                    ))}
                </View>
              ) : null}

              <View style={card}>
                <VisualExerciseHistoryStrip history={model.visualHistory} onOpenAttempt={openAttempt} />
              </View>
              {firstTry.denominator > 0 && (
                <View style={card} testID="stats-board-blind">
                  {cardTitle('grid-outline', t('openings.statsBoardBlindTitle'))}
                  {([
                    [t('openings.statsBoardBlindWithBoard'), boardBlind.withBoard],
                    [t('openings.statsBoardBlindWithoutBoard'), boardBlind.withoutBoard],
                  ] as const).map(([label, value]) => value.firstTryRate.denominator > 0 && (
                    <View key={label} style={styles.heading}>
                      <Text style={[title, { flex: 1 }]}>{label}</Text>
                      <Text style={muted}>{formatRate(value.firstTryRate.rate)} · {t('openings.statsBoardBlindVolume', { count: value.firstTryRate.denominator })}</Text>
                    </View>
                  ))}
                  {unknownMoves > 0 && (
                    <Text style={muted} testID="stats-board-blind-unclassified">
                      {t('openings.statsHistoricalMoves', { count: unknownMoves })}
                    </Text>
                  )}
                </View>
              )}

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

          {section === 'progress' && (
            <View style={styles.block}>
              <View style={card} testID="stats-progress-acquisitions">
                {cardTitle('trending-up-outline', t('openings.statsChartAcquisitions'))}
                <Text style={title}>
                  {discovery.discovered} {t('openings.statsMetricDiscoveredShort').toLowerCase()} · {discovery.acquired} {labels.acquired.toLowerCase()}
                </Text>
                {lastAcquisition && (lastAcquisition.total - lastAcquisition.unworked !== discovery.discovered ||
                  lastAcquisition.acquired !== discovery.acquired) && (
                  <Text style={muted}>{t('openings.statsLastDatedPoint', {
                    discovered: lastAcquisition.total - lastAcquisition.unworked,
                    acquired: lastAcquisition.acquired,
                  })}</Text>
                )}
                {model.acquisitionProgression.points.length > 0 && (
                  <StatsMultiSeriesChart
                    labels={model.acquisitionProgression.points.map((point) => dateLabel(point.atIso, filters.period === 'all'))}
                    series={[
                      { id: 'discovered', label: t('openings.statsMetricDiscoveredShort'), color: colors.primary,
                        values: model.acquisitionProgression.points.map((point) => point.total - point.unworked) },
                      { id: 'acquired', label: labels.acquired, color: colors.masteryAcquired ?? '#53BA90',
                        values: model.acquisitionProgression.points.map((point) => point.acquired) },
                    ]}
                  />
                )}
                {discovery.acquired === 0 && <Text style={muted}>{t('openings.statsBeginnerAcquisitionHint')}</Text>}
              </View>
              <View style={card} testID="stats-progress-firstTry">
                {cardTitle('locate-outline', t('openings.statsChartFirstTry'))}
                {progressionHasEnoughData(timeline, (point) => point.firstTryRate) ? (
                  <StatsMultiSeriesChart
                    labels={timeline.map((point) => dateLabel(point.bucketStartIso, point.kind === 'month'))}
                    series={[{ id: 'firstTry', label: t('openings.statsChartFirstTry'), color: colors.primary,
                      values: timeline.map((point) => point.firstTryRate == null ? null : 100 * point.firstTryRate) }]}
                    valueSuffix="%" yMax={100}
                    detailFormatter={(i, _id, value) => {
                      const point = timeline[i];
                      return `${Math.round(value)} % · ${point.firstTryNumerator}/${point.firstTryDenominator}`;
                    }}
                  />
                ) : <Text style={muted}>{t('openings.statsProgressNotEnoughData')}</Text>}
              </View>
              <View style={card} testID="stats-progress-quality">
                {cardTitle('layers-outline', t('openings.statsChartExerciseQuality'))}
                {performance.completedEvaluableAttempts > 0 ? (
                  <StatsMultiSeriesChart variant="stacked"
                    labels={timeline.map((point) => dateLabel(point.bucketStartIso, point.kind === 'month'))}
                    series={([
                      ['perfect', 'perfectAttempts', 'openings.exerciseResultPerfect', colors.masteryAcquired ?? '#53BA90'],
                      ['corrected', 'correctedAttempts', 'openings.exerciseResultCorrected', colors.resultCorrected ?? colors.primary],
                      ['assisted', 'assistedAttempts', 'openings.exerciseResultAssisted', colors.masteryLearning ?? colors.primary],
                      ['revealed', 'revealedAttempts', 'openings.exerciseResultRevealed', colors.masteryFragile ?? colors.destructive],
                    ] as const).map(([id, field, key, color]) => ({
                      id, label: t(key), color, values: timeline.map((point) => point[field] || null),
                    }))}
                  />
                ) : <Text style={muted}>{t('openings.statsProgressNotEnoughData')}</Text>}
              </View>
              <View style={card}>
                <ActivityCalendarSection sessions={model.sessions} events={model.events}
                  initialMonth={model.activityMonth} initialYear={model.activityYear}
                  lineKeySet={new Set(linesByKey.keys())} onOpenAttempt={openAttempt}
                  modes={['play', 'recite-line', 'review']} />
              </View>
            </View>
          )}

          {section === 'lines' && (
            <View style={styles.block}>
              <TextInput
                value={search}
                onChangeText={(text) => { setSearch(text); setSearchCollapsed(new Set()); }}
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
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: sortOpen }}
                onPress={() => setSortOpen(!sortOpen)} style={[styles.workButton, { backgroundColor: colors.card }]}>
                <Text style={title}>{t('openings.statsSortMenu')}</Text>
                <Ionicons name={sortOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primary} />
              </Pressable>
              {sortOpen && <View style={[card, styles.grid]}>
                {([
                    ['name', 'openings.statsSortName'],
                    ['mastery-asc', 'openings.statsSortMasteryAsc'],
                    ['mastery-desc', 'openings.statsSortMasteryDesc'],
                    ['errors', 'openings.statsSortErrors'],
                    ['last-trained', 'openings.statsSortLast'],
                    ['next-due', 'openings.statsSortDue'],
                    ['sessions', 'openings.statsSortSessions'],
                ] as const).map(([id, key]) => (
                  <OptionChip key={id} label={t(key)} active={sort === id}
                    onPress={() => { setSort(id); setSortOpen(false); }} testID={`stats-sort-${id}`} />
                ))}
              </View>}
              <View style={styles.grid}>
                <OptionChip label={t('openings.statsAllStates')} active={!stateFilter} onPress={() => setStateFilter(null)} />
                {(Object.keys(labels) as PedagogicalStateId[]).map((state) => (
                  <OptionChip key={state} label={labels[state]} active={stateFilter === state}
                    onPress={() => setStateFilter(stateFilter === state ? null : state)} />
                ))}
              </View>
              {orderedFolders.map(({ folder, depth }) => {
                const rows = rowsByFolder.get(folder.folderId) ?? [];
                const isOpen = folderIsOpen(folder.folderId);
                const limit = folderLimits[folder.folderId] ?? 24;
                const side = sidesByFolder.get(folder.folderId);
                return (
                  <View key={folder.folderId} style={[card, { marginLeft: Math.min(depth, 3) * 9 }]} testID={`stats-folder-${folder.folderId}`}>
                    <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }}
                      style={styles.heading} onPress={() => {
                        const setFolders = search.trim() ? setSearchCollapsed : setExpanded;
                        setFolders((previous) => {
                          const next = new Set(previous);
                          if (next.has(folder.folderId)) next.delete(folder.folderId);
                          else next.add(folder.folderId);
                          return next;
                        });
                      }}>
                      <Ionicons name="folder-outline" size={20} color={colors.primary} />
                      <View style={{ flex: 1 }}>
                        <Text style={title}>{folder.folderName}</Text>
                        <Text style={muted}>
                          {folder.counts.total} {t('openings.statsMetricLines').toLowerCase()}
                          {side ? ` · ${t(side === 'white' ? 'openings.statsSide.white' : 'openings.statsSide.black')}` : ''}
                        </Text>
                      </View>
                      <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} color={colors.mutedForeground} />
                    </Pressable>
                    <PedagogicalDistributionBar counts={folder.counts} labels={labels} />
                    {isOpen && rows.slice(0, limit).map((item) => {
                      const key = `${item.fileId}:${item.pathId}`;
                      const line = linesByKey.get(key);
                      const group = JSON.stringify([item.folderId, item.displayName]);
                      const sameName = (variantCounts.get(group) ?? 0) > 1;
                      return (
                        <Pressable key={`${item.fileId}:${item.pathId}`} accessibilityRole="button"
                          style={[styles.workButton, { backgroundColor: colors.background }]}
                          onPress={() => router.push(lineHref(item.fileId, item.pathId))}>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={title}>{item.displayName}{sameName ? ` · ${variantOrder.get(key)}` : ''}</Text>
                            <Text style={[muted, { color: pedagogicalStateColors(colors)[item.pedagogicalState] }]}>
                              {labels[item.pedagogicalState]}
                            </Text>
                            {!!line?.pathSans.length && <Text style={muted} numberOfLines={1}>{sameName && line.pathSans.length > 5 ? '… ' : ''}{(sameName ? line.pathSans.slice(-5) : line.pathSans.slice(0, 5)).join(' ')}{!sameName && line.pathSans.length > 5 ? ' …' : ''}</Text>}
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={colors.mutedForeground} />
                        </Pressable>
                      );
                    })}
                    {isOpen && rows.length > limit && (
                      <OptionChip label={t('openings.statsHistoryMore', { shown: limit, total: rows.length })}
                        active={false} onPress={() => setFolderLimits((prev) => ({ ...prev, [folder.folderId]: limit + 24 }))} />
                    )}
                  </View>
                );
              })}
              {rowsByFolder.size === 0 && <Text style={muted}>{t('openings.statsNoLines')}</Text>}
            </View>
          )}

          {section === 'weak' ? (
            <View style={styles.block}>
              {model.frequentErrors.length === 0 ? (
                <View
                  style={[styles.compactEmptySoft, { backgroundColor: colors.card }]}
                  testID="stats-difficulties-empty"
                >
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={30}
                    color={colors.masteryAcquired ?? '#53BA90'}
                  />
                  <Text style={title}>
                    {t('openings.statsNoDifficultiesTitle')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsNoDifficultiesHint')}
                  </Text>
                </View>
              ) : (
                model.frequentErrors.slice(0, difficultyLimit).map((p) => {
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
                    <View key={`${p.fileId}:${p.pathId}:${p.contentRevision}:${p.plyIndex}`} style={card}
                      testID={`stats-frequent-error-${p.fileId}-${p.plyIndex}`}>
                      {cardTitle('locate-outline', moveLabel)}
                      <Text style={title}>{folderName} · {displayName}</Text>
                      <Text style={muted}>{t('openings.statsFrequentErrorMeta', {
                        errors: p.presentationsWithError, presentations: p.distinctPresentations,
                      })}</Text>
                      <View style={{ height: 8, backgroundColor: colors.border, borderRadius: 4, overflow: 'hidden' }}>
                        <View
                          style={{
                            width: `${errorRate ?? 0}%`,
                            height: 8,
                            backgroundColor: colors.masteryFragile ?? colors.destructive,
                          }}
                        />
                      </View>
                      <View style={styles.grid}>
                        <OptionChip active={false} label={t('openings.statsWorkDifficulty')}
                          onPress={() => router.push(lineHref(p.fileId, p.pathId))} />
                        <OptionChip active={false} label={t('openings.statsShowPosition')}
                          onPress={() => router.push(lineHref(p.fileId, p.pathId, p.plyIndex))} />
                      </View>
                    </View>
                  );
                })
              )}
              {model.frequentErrors.length > difficultyLimit && (
                <OptionChip active={false} label={t('openings.statsHistoryMore', {
                  shown: difficultyLimit, total: model.frequentErrors.length,
                })} onPress={() => setDifficultyLimit((limit) => limit + 20)} />
              )}
              {recentErrors.size > 0 && (
                <View style={card} testID="stats-recent-errors">
                  {cardTitle('time-outline', t('openings.statsRecentErrors'))}
                  {[...recentErrors].map(([key, event]) => (
                    <Pressable key={key} accessibilityRole="button" style={styles.workButton}
                      onPress={() => openAttempt({ sessionId: event.sessionId,
                        fileId: event.line.fileId, pathId: event.line.pathId }, event.plyIndex)}>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={title}>{linesByKey.get(`${event.line.fileId}:${event.line.pathId}`)?.displayName}</Text>
                        <Text style={muted}>{dateLabel(event.atIso)} · {event.proposedSan ?? '—'} → {event.expectedSan ?? '—'}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={colors.primary} />
                    </Pressable>
                  ))}
                </View>
              )}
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
        titleNumberOfLines={2}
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
            onFiltersChange={(updater) => {
              setFilters((prev) => {
                const next = updater(prev);
                const prevScope = prev.scope;
                const nextScope = next.scope;
                const scopeChanged =
                  prevScope.kind !== nextScope.kind ||
                  (prevScope.kind === 'folder' &&
                    nextScope.kind === 'folder' &&
                    prevScope.folderId !== nextScope.folderId) ||
                  (prevScope.kind === 'line' &&
                    nextScope.kind === 'line' &&
                    (prevScope.fileId !== nextScope.fileId ||
                      prevScope.pathId !== nextScope.pathId));
                if (scopeChanged) setStateFilter(null);
                return next;
              });
            }}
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
  root: { flex: 1, paddingHorizontal: 14, gap: 8 },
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
  refreshBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
    flexGrow: 0,
    flexShrink: 0,
  },
  body: { gap: 12, paddingBottom: 40 },
  block: { gap: 12 },
  openSection: { gap: 10, paddingVertical: 4 },
  sectionSep: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  modeHint: { fontSize: 12, fontFamily: 'Inter_400Regular' },
  card: {
    padding: 14,
    borderRadius: 14,
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  workButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 8, padding: 10, borderRadius: 10, minHeight: 44 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexGrow: 1, flexBasis: 100, gap: 2 },
  metricValue: { fontSize: 30, fontFamily: 'Inter_700Bold', fontVariant: ['tabular-nums'] },
  chartTitle: { fontSize: 14, fontFamily: 'Inter_600SemiBold', flexShrink: 1 },
  search: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Inter_400Regular',
    minHeight: DesignTokens.minTouchTarget,
  },
  lineRowSoft: {
    borderWidth: 0,
    borderRadius: 12,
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
  compactEmptySoft: {
    borderWidth: 0,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  activationTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  openingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 8,
    gap: 4,
  },
});
