/**
 * Individual opening-line progress (stable fileId + pathId).
 * Local ledger only — never waits on remote sync.
 * Theme: AnyChess night-blue + orange via useColors / DesignTokens.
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
import { StatsMultiSeriesChart } from '@/components/openings/stats/StatsMultiSeriesChart';
import { VisualExerciseHistoryStrip } from '@/components/openings/stats/VisualExerciseHistoryStrip';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsStore } from '@/lib/openingStats';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { sideToPlayerColor, applyReviewPick, buildRepertoire } from '@/lib/repertoire';
import {
  buildOpeningLineProgressModel,
  collectDashboardLines,
  type OpeningLineProgressModel,
} from '@/lib/openingStatsDashboard';
import { reconstructAdaptiveMastery } from '@/lib/openingRevision';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { openingStatsLineKey } from '@/lib/openingStats';
import { boardFromFen } from '@/lib/chessCulture';
import { fenBeforePlyFromSans } from '@/lib/openingStatsDashboard/fenBeforePly';
import { UNIFIED_MASTERY_MODES } from '@/lib/openingStatsDashboard/unifiedModes';
import { isLowSampleFirstTry, isLowSamplePerfectAttempts } from '@/lib/openingPedagogy';

function resolvePath(filePgn: string, pathId: string) {
  try {
    const paths = buildRepertoire(filePgn).trainingPaths ?? [];
    return paths.find((p) => p.id === pathId) ?? null;
  } catch {
    return null;
  }
}

function formatRate(rate: number | null): string {
  if (rate == null) return '—';
  return `${Math.round(rate * 100)} %`;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  if (m <= 0) return `${s}s`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function formatAvgErrors(avg: number | null): string {
  if (avg == null) return '—';
  const rounded = Math.round(avg * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function masteryStatusKey(
  status: string,
):
  | 'openings.masteryStatusNew'
  | 'openings.masteryStatusDue'
  | 'openings.masteryStatusFragile'
  | 'openings.masteryStatusLearning'
  | 'openings.masteryStatusMastered' {
  switch (status) {
    case 'due':
      return 'openings.masteryStatusDue';
    case 'fragile':
      return 'openings.masteryStatusFragile';
    case 'learning':
      return 'openings.masteryStatusLearning';
    case 'mastered':
      return 'openings.masteryStatusMastered';
    default:
      return 'openings.masteryStatusNew';
  }
}

export default function OpeningsStatsLineScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const boardSize = useBoardSize('wide');
  const { fileId: fileIdParam, pathId: pathIdParam, from } = useLocalSearchParams<{
    fileId?: string;
    pathId?: string;
    from?: string;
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
  const [weakPlyIndex, setWeakPlyIndex] = useState<number | null>(null);
  const hasModelRef = useRef(false);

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
        hasModelRef.current = false;
        return;
      }
      const masteryStates = reconstructAdaptiveMastery({
        sessions,
        events,
        currentRevisionByLine: new Map([
          [openingStatsLineKey(fileId, pathId), line.contentRevision],
        ]),
        modes: [...UNIFIED_MASTERY_MODES],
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
      hasModelRef.current = true;
    } finally {
      setLoading(false);
    }
  }, [fileId, files, folders, pathId]);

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
    const fen = fenBeforePlyFromSans(model.line.pathSans, weakPlyIndex);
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
  }, [model, weakPlyIndex]);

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
    const dueDay = model.mastery.nextDueAtIso.slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    if (dueDay <= today) return t('openings.lineProgressDueNow');
    return t('openings.statsNextDue', { date: dueDay });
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
        subtitle={model?.line.folderName}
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
        <ScrollView contentContainerStyle={styles.body} testID="stats-line-detail">
          <View
            style={[
              styles.card,
              {
                borderColor: colors.border,
                backgroundColor: colors.card,
                borderLeftWidth: 3,
                borderLeftColor: colors.primary,
              },
            ]}
          >
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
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
            <Text
              style={{ color: colors.primary, fontFamily: 'Inter_700Bold', fontSize: 22 }}
              testID="stats-line-mastery"
            >
              {model.pedagogy
                ? model.pedagogy.state === 'acquired'
                  ? t('openings.linePedagogyAcquired', { when: dueLabel ?? '—' })
                  : model.pedagogy.state === 'consolidate'
                    ? t('openings.linePedagogyConsolidate')
                    : model.pedagogy.state === 'learning'
                      ? model.pedagogy.limitedHistoricalData
                        ? `${t('openings.linePedagogyLearning', {
                            count: model.pedagogy.independentRcaCount,
                            needed: model.pedagogy.independentRcaNeeded,
                          })} — ${t('openings.statsLimitedHistoricalData')}`
                        : t('openings.linePedagogyLearning', {
                            count: model.pedagogy.independentRcaCount,
                            needed: model.pedagogy.independentRcaNeeded,
                          })
                      : t('openings.linePedagogyUnworked')
                : model.mastery == null || model.mastery.scorePercent == null
                  ? t('openings.masteryStatusNew')
                  : `${t(masteryStatusKey(model.mastery.status))} · ${model.mastery.scorePercent} %`}
            </Text>
            {dueLabel ? (
              <Text
                style={{
                  color: model.mastery?.status === 'due' ? colors.primary : colors.foreground,
                  fontFamily: 'Inter_600SemiBold',
                  fontSize: 13,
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
            {model.validation ? (
              <View style={{ gap: 6, marginTop: 6 }} testID="stats-line-validations">
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {model.validation.slots.map((slot, i) => (
                    <View
                      key={`slot-${i}`}
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: 5,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor:
                          slot === 'filled'
                            ? '#3D9A6A'
                            : slot === 'waiting'
                              ? colors.primary
                              : colors.background,
                      }}
                      testID={`stats-line-slot-${i}-${slot}`}
                    />
                  ))}
                </View>
                {model.validation.waitingForGap &&
                model.validation.nextIndependentEligibleAtIso ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.lineValidationWaiting', {
                      when: model.validation.nextIndependentEligibleAtIso
                        .slice(0, 16)
                        .replace('T', ' '),
                    })}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {model.lastTrainedAtIso ? (
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {t('openings.lineProgressLastSession', {
                  date: model.lastTrainedAtIso.slice(0, 16).replace('T', ' '),
                })}
              </Text>
            ) : null}
          </View>

          {model.visualHistory.total > 0 ? (
            <View style={{ gap: 6 }} testID="stats-line-visual-history">
              <VisualExerciseHistoryStrip
                history={model.visualHistory}
                titleKey="openings.lineVisualHistoryTitle"
                scopeHint={t('openings.lineVisualHistoryScope', {
                  total: model.visualHistory.total,
                })}
                testID="stats-line-visual"
              />
              <Text style={{ color: colors.foreground, fontSize: 13 }}>
                {t('openings.linePerfectOnStrip', {
                  perfect: model.visualHistory.perfectCount,
                  total: model.visualHistory.total,
                  percent:
                    model.visualHistory.perfectRate == null
                      ? 0
                      : Math.round(model.visualHistory.perfectRate * 100),
                })}
                {isLowSamplePerfectAttempts(model.visualHistory.total)
                  ? ` · ${t('openings.statsLowSample')}`
                  : ''}
              </Text>
              {(() => {
                const den = model.visualHistory.cells.reduce(
                  (n, c) => n + (c.firstTryDenominator ?? 0),
                  0,
                );
                const num = model.visualHistory.cells.reduce(
                  (n, c) => n + (c.firstTryCorrect ?? 0),
                  0,
                );
                if (den <= 0) return null;
                return (
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.lineFirstTryOnStrip', { num, den })}
                    {isLowSampleFirstTry(den) ? ` · ${t('openings.statsLowSample')}` : ''}
                  </Text>
                );
              })()}
            </View>
          ) : null}

          <View style={{ gap: 6 }} testID="stats-line-modality">
            <Text style={[styles.section, { color: colors.mutedForeground }]}>
              {t('openings.statsModalityTitle')}
            </Text>
            {(
              [
                [t('openings.statsBoardBlindWithBoard'), model.modalityPerformance.withBoard],
                [t('openings.statsBoardBlindWithoutBoard'), model.modalityPerformance.withoutBoard],
              ] as const
            ).map(([label, side]) => (
              <View
                key={label}
                style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {label}
                </Text>
                {side.completedEvaluableAttempts === 0 ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.lineModalityUntrained')}
                  </Text>
                ) : (
                  <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                    {t('openings.statsMetricSessions')}: {side.completedEvaluableAttempts}
                    {' · '}
                    {t('openings.statsMetricPerfectAttempts')}:{' '}
                    {formatRate(side.perfectAttemptRate.rate)} (
                    {side.perfectAttemptRate.numerator}/{side.perfectAttemptRate.denominator})
                    {' · '}
                    {t('openings.statsMetricFirstTry')}: {formatRate(side.firstTryRate.rate)}
                  </Text>
                )}
              </View>
            ))}
          </View>

          {progressMessage ? (
            <Text
              style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 15 }}
              testID="stats-line-progress-msg"
            >
              {progressMessage}
            </Text>
          ) : null}
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {t('openings.lineProgressMasteryVsSession')}
          </Text>

          {model.progressTone === 'none' ? (
            <View style={{ gap: 6 }} testID="stats-line-never-trained">
              <Text style={{ color: colors.foreground }}>{t('openings.lineProgressNoneCta')}</Text>
            </View>
          ) : null}

          <View style={styles.grid}>
            {(
              [
                [t('openings.statsMetricSessions'), String(model.completedSessions)],
                [t('openings.statsMetricFirstTry'), formatRate(model.firstTryRate)],
                [
                  t('openings.lineProgressLastFirstTry'),
                  model.lastFirstTryRate != null ? `${model.lastFirstTryRate} %` : '—',
                ],
                [
                  t('openings.lineProgressBestFirstTry'),
                  model.bestFirstTryRate != null ? `${model.bestFirstTryRate} %` : '—',
                ],
                [t('openings.statsMetricAutonomous'), formatRate(model.autonomousRate)],
                [t('openings.lineProgressErrorsTotal'), String(model.totalErrors)],
                [t('openings.lineProgressErrorsAvg'), formatAvgErrors(model.avgErrorsPerSession)],
              ] as const
            ).map(([label, value]) => (
              <View
                key={label}
                style={[styles.metric, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Text style={[styles.metricValue, { color: colors.foreground }]}>{value}</Text>
                <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>{label}</Text>
              </View>
            ))}
          </View>

          {model.progressTone === 'trend' ? (
            <View testID="stats-line-progress-chart">
              <StatsMultiSeriesChart
                labels={model.recentSessions
                  .filter((s) => s.status === 'completed')
                  .slice(0, 8)
                  .reverse()
                  .map((s) => s.endedAtIso.slice(5, 10))}
                series={[
                  {
                    id: 'firstTry',
                    label: t('openings.statsChartFirstTry'),
                    color: colors.primary,
                    values: model.recentSessions
                      .filter((s) => s.status === 'completed')
                      .slice(0, 8)
                      .reverse()
                      .map((s) => {
                        const denom =
                          s.presentedUserMoves > 0
                            ? s.presentedUserMoves
                            : s.resolvedUserMoves > 0
                              ? s.resolvedUserMoves
                              : 0;
                        return denom > 0
                          ? Math.round((100 * Math.min(s.firstTryCorrect, denom)) / denom)
                          : null;
                      }),
                  },
                ]}
                accessibilityLabel={t('openings.statsChartFirstTry')}
                valueSuffix="%"
                yMax={100}
              />
            </View>
          ) : null}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.lineProgressHistory')}
          </Text>
          {model.recentSessions.length === 0 ? (
            <Text style={{ color: colors.mutedForeground }}>{t('openings.lineProgressNoHistory')}</Text>
          ) : (
            model.recentSessions.map((s) => {
              const denom =
                s.presentedUserMoves > 0
                  ? s.presentedUserMoves
                  : s.resolvedUserMoves > 0
                    ? s.resolvedUserMoves
                    : 0;
              const firstTry =
                denom > 0 ? Math.round((100 * Math.min(s.firstTryCorrect, denom)) / denom) : null;
              return (
                <View
                  key={s.id}
                  style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
                  testID={`stats-line-session-${s.id}`}
                >
                  <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                    {s.endedAtIso.slice(0, 16).replace('T', ' ')} ·{' '}
                    {t(`openings.statsMode.${s.exerciseMode}` as 'openings.statsMode.play')}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t(`openings.lineProgressStatus.${s.status}`)}
                    {firstTry != null ? ` · ${firstTry} %` : ''}
                    {` · ${t('openings.reciteTotalErrors', { count: s.wrongLegal })}`}
                    {` · ${t('openings.reciteRevealed', { count: s.revealedCount })}`}
                    {s.activeDurationMs > 0 ? ` · ${formatDuration(s.activeDurationMs)}` : ''}
                  </Text>
                </View>
              );
            })
          )}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.lineProgressWeakPlies')}
          </Text>
          {model.weakPlies.length === 0 ? (
            <Text style={{ color: colors.mutedForeground }}>{t('openings.statsNoWeakPlies')}</Text>
          ) : (
            model.weakPlies.slice(0, 12).map((p) => (
              <Pressable
                key={`${p.exerciseMode}:${p.plyIndex}`}
                onPress={() => setWeakPlyIndex(p.plyIndex)}
                style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  #{p.plyIndex + 1} {p.expectedSan ?? '—'}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.statsWeakMeta', {
                    asked: p.timesAsked,
                    wrong: p.wrongLegal,
                    reveal: p.revealedCount,
                    fragility: Math.round(
                      ((p.wrongLegal + p.revealedCount) / Math.max(1, p.timesAsked)) * 100,
                    ),
                  })}
                </Text>
              </Pressable>
            ))
          )}

          {weakBoard ? (
            <View style={{ alignItems: 'center', gap: 8 }} testID="stats-line-weak-board">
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

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.lineProgressRetrain')}
          </Text>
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
              style={[styles.action, { backgroundColor: colors.primary }]}
              testID="stats-line-recite"
            >
              <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutRecite')}
              </Text>
            </Pressable>
            <Pressable
              onPress={resetLine}
              style={[styles.action, { borderColor: colors.border, borderWidth: 1 }]}
              testID="stats-line-reset"
            >
              <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold' }}>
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
  root: { flex: 1, paddingHorizontal: 14, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 8, paddingBottom: 24 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 6,
  },
  card: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: {
    width: '47%',
    flexGrow: 1,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 2,
  },
  metricValue: { fontSize: 18, fontFamily: 'Inter_700Bold' },
  metricLabel: { fontSize: 11 },
  actions: { gap: 8 },
  action: {
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
