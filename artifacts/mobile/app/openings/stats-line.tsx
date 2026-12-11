import { RevisionScoreLine } from '@/components/openings/RevisionScore';
import { pedagogicalStateColors } from '@/components/openings/stats/PedagogicalDistributionBar';
/**
 * Individual opening-line progress (stable fileId + pathId).
 * Local ledger only — never waits on remote sync.
 * Theme: Éclipse Focus via useColors / DesignTokens (Lot 12B).
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Chess } from 'chess.js';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { useBoardSize } from '@/hooks/useBoardSize';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ChessBoard } from '@/components/ChessBoard';
import { VisualExerciseHistoryStrip } from '@/components/openings/stats/VisualExerciseHistoryStrip';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsStore } from '@/lib/openingStats';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { sideToPlayerColor, applyReviewPick, cachedTrainingPathsForPgn } from '@/lib/repertoire';
import {
  buildOpeningLineProgressModel,
  collectDashboardLines,
  type OpeningLineProgressModel,
} from '@/lib/openingStatsDashboard';
import { buildFrequentErrorCandidates } from '@/lib/openingStatsDashboard/frequentErrorCandidates';
import { reconstructSharedOpeningMastery } from '@/lib/openingRevision';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { openingStatsLineKey } from '@/lib/openingStats';
import { boardFromFen } from '@/lib/chessCulture';
import { fenBeforePlyFromSans } from '@/lib/openingStatsDashboard/fenBeforePly';
import { filterEventsByPeriod } from '@/lib/openingStats/aggregate';
import { periodPresetToStatsPeriod } from '@/lib/openingStatsDashboard/filters';
import { UNIFIED_RATE_MODES } from '@/lib/openingStatsDashboard/unifiedModes';
import { isLowSampleFirstTry, isLowSamplePerfectAttempts } from '@/lib/openingPedagogy';

function resolvePath(filePgn: string, pathId: string) {
  try {
    return cachedTrainingPathsForPgn(filePgn).find((p) => p.id === pathId) ?? null;
  } catch {
    return null;
  }
}

function formatRate(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 100)} %`;
}

/** Ply index → "11…e5" / "11.e4" style label (0-based half-moves). */
function formatPlyLabel(plyIndex: number, san: string | null | undefined): string {
  const full = Math.floor(plyIndex / 2) + 1;
  const black = plyIndex % 2 === 1;
  const move = san?.trim() || '—';
  return black ? `${full}…${move}` : `${full}.${move}`;
}


export default function OpeningsStatsLineScreen() {
  const colors = useColors();
  const { t, language } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const boardSize = useBoardSize('wide');
  const { fileId: fileIdParam, pathId: pathIdParam, from, ply, period, asOf } = useLocalSearchParams<{
    fileId?: string;
    pathId?: string;
    from?: string;
    ply?: string;
    period?: string;
    asOf?: string;
  }>();
  const fileId = Array.isArray(fileIdParam) ? fileIdParam[0] : fileIdParam;
  const pathId = Array.isArray(pathIdParam) ? pathIdParam[0] : pathIdParam;
  const fromOrigin = Array.isArray(from) ? from[0] : from;
  const fromRecords = fromOrigin === 'records';
  const fromStudy = fromOrigin === 'study';
  const fromExercise = fromOrigin === 'play' || fromOrigin === 'recite';

  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);
  const [model, setModel] = useState<OpeningLineProgressModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [weakPlyIndex, setWeakPlyIndex] = useState<number | null>(() => ply && /^\d+$/.test(ply) ? Number(ply) : null);
  const [frequentErrors, setFrequentErrors] = useState<
    ReturnType<typeof buildFrequentErrorCandidates>
  >([]);
  const hasModelRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);

  const load = useCallback(async () => {
    if (!fileId || !pathId) return;
    const soft = hasModelRef.current;
    if (!soft) setLoading(true);
    try {
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
      const { sessions, events } = await openingStatsStore.loadAll();
      const lines = collectDashboardLines({
        folders,
        files,
        scope: { kind: 'line', fileId, pathId },
        side: 'all',
      });
      const line = lines[0];
      if (!line) {
        setModel(null);
        setFrequentErrors([]);
        hasModelRef.current = false;
        return;
      }
      const masteryStates = reconstructSharedOpeningMastery({
        sessions,
        events,
        currentRevisionByLine: new Map([
          [openingStatsLineKey(fileId, pathId), line.contentRevision],
        ]),
      });
      setModel(
        buildOpeningLineProgressModel({
          line,
          sessions,
          events,
          masteryStates,
          period: { kind: 'all' },
        }),
      );
      setFrequentErrors(
        buildFrequentErrorCandidates({
          events: filterEventsByPeriod(events, periodPresetToStatsPeriod(
            period === '7d' || period === '30d' || period === '90d' ? period : 'all',
            asOf && Number.isFinite(Date.parse(asOf)) ? Date.parse(asOf) : Date.now(),
          )).filter((event) => event.line.fileId === fileId && event.line.pathId === pathId &&
            UNIFIED_RATE_MODES.includes(event.exerciseMode)),
        }),
      );
      hasModelRef.current = true;
    } finally {
      setLoading(false);
    }
  }, [asOf, fileId, files, folders, pathId, period]);

  useFocusEffect(
    useCallback(() => {
      if (ready) void load();
    }, [load, ready]),
  );

  const launchPlay = () => {
    if (!model) return;
    const file = files.find((f) => f.id === model.line.fileId);
    const folder = folders.find((f) => f.id === model.line.folderId);
    if (!file || !folder || !model.line.side) return;
    const path = resolvePath(file.pgnText, model.line.pathId);
    if (!path) return;
    applyReviewPick({ file, folder, side: model.line.side, path }, 'study');
    const color = sideToPlayerColor(model.line.side);
    const band = getStrengthBand(preferencesStore.getPreferences().stockfishStrengthBandId || '').id;
    router.push(
      `/openings/play?folderId=${encodeURIComponent(model.line.folderId)}&fileId=${encodeURIComponent(model.line.fileId)}&color=${color}&band=${encodeURIComponent(band)}&from=study` as Href,
    );
  };

  const launchRecite = () => {
    if (!model) return;
    const file = files.find((f) => f.id === model.line.fileId);
    const folder = folders.find((f) => f.id === model.line.folderId);
    if (!file || !folder || !model.line.side) return;
    const path = resolvePath(file.pgnText, model.line.pathId);
    if (!path) return;
    applyReviewPick({ file, folder, side: model.line.side, path }, 'study');
    router.push(
      `/openings/continue?folderId=${encodeURIComponent(model.line.folderId)}&fileId=${encodeURIComponent(model.line.fileId)}&from=study` as Href,
    );
  };

  const resetLine = () => {
    if (!model) return;
    confirmAction(
      t('openings.statsResetTitle'),
      t('openings.statsResetBody', { count: 1 }),
      () => {
        void (async () => {
          await openingStatsStore.reset({
            scope: 'line',
            fileId: model.line.fileId,
            pathId: model.line.pathId,
          });
          hasModelRef.current = false;
          await load();
        })();
      },
      { destructive: true, confirmLabel: t('common.reset') },
    );
  };

  const backHref = (): Href => {
    if (fromExercise) return '/openings' as Href;
    if (fromStudy && fileId) {
      return `/openings/study?fileId=${encodeURIComponent(fileId)}` as Href;
    }
    if (fromRecords) return '/openings/stats?from=records' as Href;
    return '/openings/stats' as Href;
  };

  const weakBoard = useMemo(() => {
    if (weakPlyIndex == null || !model) return null;
    const fen = frequentErrors.find((error) => error.plyIndex === weakPlyIndex)?.fenBefore ??
      fenBeforePlyFromSans(model.line.pathSans, weakPlyIndex);
    if (!fen) return null;
    const ply = model.weakPlies.find((p) => p.plyIndex === weakPlyIndex);
    let lastMove: { from: string; to: string } | null = null;
    if (ply?.expectedSan) {
      try {
        const g = new Chess(fen);
        const m = g.move(ply.expectedSan);
        if (m) lastMove = { from: m.from, to: m.to };
      } catch {
        lastMove = null;
      }
    }
    return { fen, lastMove, board: boardFromFen(fen) };
  }, [frequentErrors, model, weakPlyIndex]);

  const progressMessage = (() => {
    if (!model) return null;
    switch (model.progressTone) {
      case 'none':
        return t('openings.lineProgressNone');
      case 'first':
        return model.lastFirstTryRate != null
          ? t('openings.lineProgressFirst', { percent: model.lastFirstTryRate })
          : t('openings.lineProgressFirstGeneric');
      case 'up':
        return t('openings.lineProgressUp', { points: Math.abs(model.progressDeltaPoints ?? 0) });
      case 'down':
        return t('openings.lineProgressDown', { points: Math.abs(model.progressDeltaPoints ?? 0) });
      case 'flat':
        return t('openings.lineProgressFlat');
      case 'trend':
        return t('openings.lineProgressTrend');
      default:
        return null;
    }
  })();

  const dueLabel = (() => {
    if (!model?.mastery?.nextDueAtIso) return null;
    const due = new Date(model.mastery.nextDueAtIso);
    if (due.getTime() <= Date.now()) return t('openings.lineProgressDueNow');
    return t('openings.statsNextDue', {
      date: due.toLocaleDateString(language, { day: 'numeric', month: 'short', year: 'numeric' }),
    });
  })();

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
        title={model?.line.displayName ?? t('openings.statsLineTitle')}
        titleNumberOfLines={2}
        onBack={() => router.replace(backHref())}
      />

      {loading && !model ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !model ? (
        <View style={styles.centered}>
          <Text style={{ color: colors.mutedForeground }}>{t('openings.statsLineMissing')}</Text>
        </View>
      ) : (
        <ScrollView ref={scrollRef} contentContainerStyle={styles.body} testID="stats-line-detail">
          {fileId && pathId && <RevisionScoreLine key={`${fileId}:${pathId}`} line={{ fileId, pathId }} />}
          {/* A. Identification */}
          <View
            style={[
              styles.card,
              {
                borderColor: colors.border,
                backgroundColor: colors.card,
              },
            ]}
            testID="stats-line-identity"
          >
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {model.line.folderName}
              {' · '}
              {model.line.side === 'white'
                ? t('openings.statsSide.white')
                : model.line.side === 'black'
                  ? t('openings.statsSide.black')
                  : '—'}
              {' · '}
              {t('openings.lineProgressLength', { count: model.lineLength })}
            </Text>
            <Text selectable style={{ color: colors.mutedForeground, fontSize: 12 }}>
              {model.line.pathSans.join(' ')}
            </Text>
          </View>

          {/* B. Progression pédagogique */}
          <View
            style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="stats-line-validations"
          >
            <Text style={{ color: pedagogicalStateColors(colors)[model.pedagogy?.state ?? 'unworked'],
              fontFamily: 'Inter_700Bold', fontSize: 18 }}>
              {model.pedagogy?.state === 'acquired'
                ? t('openings.lineAcquiredLabel')
                : model.pedagogy?.state === 'consolidate'
                  ? t('openings.linePedagogyConsolidate')
                  : model.pedagogy?.state === 'learning'
                    ? t('openings.statsMetricLearning')
                    : t('openings.linePedagogyUnworked')}
            </Text>
            {model.pedagogy?.state === 'learning' && model.validation ? (
              <>
                <Text style={{ color: colors.foreground, fontSize: 14 }}>
                  {t('openings.lineValidationProgress', {
                    count: model.validation.displayCount,
                    needed: model.validation.independentRcaNeeded,
                  })}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginVertical: 4 }}>
                  {model.validation.slots.map((slot, i) => (
                    <View
                      key={`slot-${i}`}
                      style={{
                        flex: 1,
                        height: 10,
                        borderRadius: 4,
                        backgroundColor:
                          slot === 'filled'
                            ? colors.masteryAcquired ?? '#53BA90'
                            : slot === 'waiting'
                              ? colors.primary
                              : colors.border,
                      }}
                      testID={`stats-line-slot-${i}-${slot}`}
                    />
                  ))}
                </View>

                {model.validation.displayCount === model.validation.independentRcaNeeded - 1 ? (
                  <Text style={{ color: colors.foreground, fontSize: 13 }}>
                    {t('openings.lineValidationsLeft')}
                  </Text>
                ) : null}
                {model.validation.nextIndependentEligibleAtIso ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.lineValidationWaiting', {
                      when: new Date(model.validation.nextIndependentEligibleAtIso).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' }),
                    })}
                  </Text>
                ) : null}
              </>
            ) : null}
            {dueLabel ? (
              <Text
                style={{
                  color: model.mastery?.status === 'due' ? colors.primary : colors.foreground,
                  fontFamily: 'Inter_600SemiBold',
                  fontSize: 13,
                  marginTop: 4,
                }}
                testID="stats-line-next-due"
              >
                {dueLabel}
              </Text>
            ) : (
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }} testID="stats-line-no-due">
                {t('openings.lineProgressNoDue')}
              </Text>
            )}
            {model.pedagogy?.limitedHistoricalData ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                {t('openings.statsLimitedHistoricalData')}
              </Text>
            ) : null}
          </View>

          {/* D. Dernières tentatives */}
          {model.visualHistory.total > 0 ? (
            <View style={{ gap: 6 }} testID="stats-line-visual-history">
              <VisualExerciseHistoryStrip
                history={model.visualHistory}
                titleKey="openings.lineVisualHistoryTitle"
                scopeHint={t('openings.lineLastAttemptsTitle')}
                onOpenAttempt={(cell) =>
                  router.push(
                    `/openings/stats-attempt?sessionId=${encodeURIComponent(cell.sessionId)}&fileId=${encodeURIComponent(cell.fileId)}&pathId=${encodeURIComponent(cell.pathId)}` as Href,
                  )
                }
                filterByResult
                testID="stats-line-visual"
              />
            </View>
          ) : model.progressTone === 'none' ? (
            <View style={{ gap: 6 }} testID="stats-line-never-trained">
              <Text style={{ color: colors.foreground }}>{t('openings.lineProgressNoneCta')}</Text>
            </View>
          ) : null}

          {/* C. Mes performances */}
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.linePerfTitle')}
          </Text>
          <View style={styles.grid} testID="stats-line-perf">
            <View style={styles.metric}>
              <Text style={[styles.metricValue, { color: colors.foreground }]}>
                {formatRate(model.performance.firstTryRate.rate)}
              </Text>
              <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                {t('openings.exerciseFirstTryRate')}
              </Text>
              {(() => {
                const { numerator: num, denominator: den } = model.performance.firstTryRate;
                if (den <= 0) return null;
                return (
                  <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                    {t('openings.exerciseCountsMoves', { num, den })}
                    {isLowSampleFirstTry(den) ? ` · ${t('openings.statsLowSample')}` : ''}
                  </Text>
                );
              })()}
            </View>
            <View style={styles.metric}>
              <Text style={[styles.metricValue, { color: colors.masteryAcquired ?? '#53BA90' }]}>
                {model.performance.unaidedAttemptRate.denominator > 0
                  ? `${model.performance.unaidedAttemptRate.numerator}/${model.performance.unaidedAttemptRate.denominator}`
                  : '—'}
              </Text>
              <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                {t('openings.exerciseUnaidedRate')}
              </Text>
            </View>
            {model.performance.perfectAttemptRate.denominator > 0 ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 12, width: '100%' }}
                testID="stats-line-perfect-counts">
                {t('openings.exerciseCountsPerfectLow', {
                  num: model.performance.perfectAttemptRate.numerator,
                  den: model.performance.perfectAttemptRate.denominator,
                })}
              </Text>
            ) : null}
          </View>
          {progressMessage ? (
            <Text
              style={{ color: colors.mutedForeground, fontSize: 12 }}
              testID="stats-line-progress-msg"
            >
              {progressMessage}
            </Text>
          ) : null}

          {/* E. Avec / sans échiquier — compact */}
          <View style={{ gap: 6 }} testID="stats-line-modality">
            <Text style={[styles.section, { color: colors.mutedForeground }]}>
              {t('openings.statsModalityTitle')}
            </Text>
            {(() => {
              const sides = [
                [t('openings.statsBoardBlindWithBoard'), model.modalityPerformance.withBoard],
                [t('openings.statsBoardBlindWithoutBoard'), model.modalityPerformance.withoutBoard],
              ] as const;
              const visible = sides.filter(
                ([, side]) =>
                  side.completedEvaluableAttempts > 0 ||
                  (side.firstTryRate.denominator ?? 0) > 0,
              );
              if (visible.length === 0) {
                return (
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {model.modalityPerformance.unclassifiedSessions > 0
                      ? t('openings.statsModalityUnclassifiedSessions', {
                          count: model.modalityPerformance.unclassifiedSessions,
                        })
                      : t('openings.statsNoDataYet')}
                  </Text>
                );
              }
              return (
                <>
                  {visible.map(([label, side]) => (
                    <Text
                      key={label}
                      style={{ color: colors.mutedForeground, fontSize: 13, marginBottom: 2 }}
                    >
                      {label}
                      {side.firstTryRate.denominator > 0
                        ? ` · ${formatRate(side.firstTryRate.rate)} (${side.firstTryRate.numerator}/${side.firstTryRate.denominator})`
                        : ''}
                      {side.completedEvaluableAttempts > 0
                        ? ` · ${side.perfectAttemptRate.numerator}/${side.perfectAttemptRate.denominator} ${t('openings.linePerfPerfect').toLowerCase()}`
                        : ` · ${t('openings.statsModalityPartialSample')}`}
                    </Text>
                  ))}
                  {model.modalityPerformance.unclassifiedSessions > 0 ? (
                    <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                      {t('openings.statsModalityUnclassifiedSessions', {
                        count: model.modalityPerformance.unclassifiedSessions,
                      })}
                    </Text>
                  ) : null}
                </>
              );
            })()}
          </View>

          {/* F. Difficultés — erreurs fréquentes uniquement (≥3 présentations) */}
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.lineDifficultiesTitle')}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {t('openings.statsFrequentErrorsHint')}
          </Text>
          {frequentErrors.length === 0 ? (
            <Text style={{ color: colors.mutedForeground }} testID="stats-line-frequent-empty">
              {t('openings.lineFrequentEmpty')}
            </Text>
          ) : (
            frequentErrors.slice(0, 8).map((err) => (
              <Pressable
                key={`${err.plyIndex}:${err.expectedSan ?? ''}`}
                onPress={() => setWeakPlyIndex(err.plyIndex)}
                style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
                testID={`stats-line-frequent-${err.plyIndex}`}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {formatPlyLabel(err.plyIndex, err.expectedSan)}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.lineMissedMeta', {
                    errors: err.presentationsWithError,
                    presentations: err.distinctPresentations,
                  })}
                </Text>
              </Pressable>
            ))
          )}

          {weakBoard ? (
            <View style={{ alignItems: 'center', gap: 8 }} testID="stats-line-weak-board"
              onLayout={(event) => scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true })}>
              <ChessBoard
                board={weakBoard.board}
                lastMove={weakBoard.lastMove}
                isFlipped={model.line.side === 'black'}
                selectedSquare={null}
                legalDots={[]}
                onSquarePress={() => {}}
                sizeMode="wide"
                size={boardSize}
              />
              <Pressable onPress={() => setWeakPlyIndex(null)}>
                <Text style={{ color: colors.primary }}>{t('openings.lineProgressHideBoard')}</Text>
              </Pressable>
            </View>
          ) : null}

          {/* G. Actions — primaire / secondaire / reset secondaire */}
          <View style={styles.actions}>
            <Pressable
              onPress={launchPlay}
              style={[styles.action, { backgroundColor: colors.primary }]}
              testID="stats-line-play"
            >
              <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutPlay')}
              </Text>
            </Pressable>
            <Pressable
              onPress={launchRecite}
              style={[
                styles.action,
                { borderColor: colors.primary, borderWidth: 1, backgroundColor: 'transparent' },
              ]}
              testID="stats-line-recite"
            >
              <Text style={{ color: colors.primary, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutRecite')}
              </Text>
            </Pressable>
            <Pressable
              onPress={resetLine}
              style={{ paddingVertical: 10, alignItems: 'center' }}
              testID="stats-line-reset"
            >
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {t('openings.statsResetLine')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16, gap: 10 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 10, paddingBottom: 32, paddingHorizontal: 2 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 6,
  },
  card: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 5,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  metric: {
    width: '47%',
    flexGrow: 1,
    borderWidth: 0,
    paddingVertical: 4,
    gap: 2,
  },
  metricValue: {
    fontSize: 28,
    fontFamily: 'Inter_700Bold',
    fontVariant: ['tabular-nums'],
  },
  metricLabel: { fontSize: 12 },
  actions: { gap: 8 },
  action: {
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
