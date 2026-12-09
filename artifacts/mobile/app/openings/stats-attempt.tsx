/**
 * Level-3 attempt detail: result category, counters, errors with board.
 */
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { useBoardSize } from '@/hooks/useBoardSize';
import { Ionicons } from '@expo/vector-icons';
import { FeelingPicker } from '@/components/openings/FeelingKnight';
import { OpeningExerciseResult } from '@/components/openings/OpeningExerciseResult';
import { ScreenHeader } from '@/components/ScreenHeader';
import { ChessBoard } from '@/components/ChessBoard';
import { DesignTokens } from '@/constants/designTokens';
import { openingStatsStore } from '@/lib/openingStats';
import { boardFromFen } from '@/lib/chessCulture';
import { cachedTrainingPathsForPgn } from '@/lib/repertoire';
import {
  buildAttemptDetail,
  type AttemptDetailModel,
} from '@/lib/openingPedagogy';

function formatPlyLabel(plyIndex: number, san: string | null | undefined): string {
  const full = Math.floor(plyIndex / 2) + 1;
  const black = plyIndex % 2 === 1;
  const move = san?.trim() || '—';
  return black ? `${full}…${move}` : `${full}.${move}`;
}

function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  if (m <= 0) return `${s}s`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export default function OpeningsStatsAttemptScreen() {
  const colors = useColors();
  const { t, language } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const boardSize = useBoardSize('wide');
  const params = useLocalSearchParams<{
    sessionId?: string;
    fileId?: string;
    pathId?: string;
    ply?: string;
  }>();
  const sessionId = Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId;
  const fileId = Array.isArray(params.fileId) ? params.fileId[0] : params.fileId;
  const pathId = Array.isArray(params.pathId) ? params.pathId[0] : params.pathId;

  const { ready, getAllFiles } = useRepertoireLibrary();
  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);
  const [model, setModel] = useState<AttemptDetailModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [focusPly, setFocusPly] = useState<number | null>(() => params.ply && /^\d+$/.test(params.ply) ? Number(params.ply) : null);

  const path = useMemo(() => {
    if (!fileId || !pathId) return null;
    const file = files.find((f) => f.id === fileId);
    if (!file) return null;
    try {
      const paths = cachedTrainingPathsForPgn(file.pgnText);
      return paths.find((p) => p.id === pathId) ?? null;
    } catch {
      return null;
    }
  }, [fileId, files, pathId]);

  const resolveLineName = useCallback(
    ({ fileId: fid, pathId: pid }: { fileId: string; pathId: string }) => {
      const file = files.find((f) => f.id === fid);
      if (!file) return null;
      try {
        const paths = cachedTrainingPathsForPgn(file.pgnText);
        const match = paths.find((p) => p.id === pid);
        if (match?.sourceLabel?.trim()) return match.sourceLabel.trim();
      } catch {
        // PGN may have been deleted or changed — fall through to file name.
      }
      return file.displayName?.trim() || file.filename?.trim() || null;
    },
    [files],
  );

  const load = useCallback(async () => {
    if (!sessionId || !fileId || !pathId) return;
    setLoading(true);
    try {
      const { sessions, events } = await openingStatsStore.loadAll();
      const session = sessions.find((s) => s.id === sessionId);
      if (!session) {
        setModel(null);
        return;
      }
      setModel(
        buildAttemptDetail({
          session,
          events,
          fileId,
          pathId,
          pathSans: path?.sans,
          startFen: path?.fensBefore[0],
          resolveLineName,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [fileId, pathId, path, resolveLineName, sessionId]);

  useFocusEffect(
    useCallback(() => {
      if (ready) void load();
    }, [load, ready]),
  );

  const focusedError = model?.errors.find((e) => e.plyIndex === focusPly) ?? null;
  const board = useMemo(() => {
    if (!focusedError?.fenBefore) return null;
    try {
      return boardFromFen(focusedError.fenBefore);
    } catch {
      return null;
    }
  }, [focusedError]);
  // boardFromFen returns the 8x8 grid directly.

  return (
    <View style={[styles.root, { backgroundColor: colors.background, paddingTop: contentTop, paddingBottom: contentBottom }]}>
      <ScreenHeader
        title={t('openings.attemptDetailTitle')}
        onBack={() => {
          if (router.canGoBack()) {
            router.back();
          } else if (fileId && pathId) {
            router.replace(
              `/openings/stats-line?fileId=${encodeURIComponent(fileId)}&pathId=${encodeURIComponent(pathId)}` as Href,
            );
          } else {
            router.back();
          }
        }}
      />
      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !model ? (
        <Text style={{ color: colors.mutedForeground, padding: 16 }}>
          {t('openings.attemptDetailUnavailable')}
        </Text>
      ) : (
        <ScrollView contentContainerStyle={styles.body} testID="stats-attempt-detail">
          <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightBold, fontSize: 18 }}>
            {files.find((file) => file.id === model.fileId)?.displayName ?? files.find((file) => file.id === model.fileId)?.filename ?? model.fileId}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {new Date(model.atIso).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })}
            {' · '}
            {model.trainingSide === 'white'
              ? t('openings.statsSide.white')
              : model.trainingSide === 'black'
                ? t('openings.statsSide.black')
                : '—'}
            {' · '}
            {model.modality === 'with-board'
              ? t('openings.statsBoardBlindWithBoard')
              : model.modality === 'without-board'
                ? t('openings.statsBoardBlindWithoutBoard')
                : t('openings.statsUnknownModality')}
            {model.activeDurationMs > 0 ? ` · ${formatDuration(model.activeDurationMs)}` : ''}
          </Text>

          <OpeningExerciseResult category={model.resultCategory} testID="stats-attempt-result" />

          {model.bifurcation ? (
            <View
              style={[
                styles.bifurcationCard,
                { borderColor: colors.border, backgroundColor: colors.card },
              ]}
              testID="stats-attempt-bifurcation"
            >
              <Text style={[styles.section, { color: colors.foreground, marginTop: 0 }]}>
                {t('openings.attemptBifurcationTitle')}
              </Text>
              <Text
                style={[styles.metricLabel, { color: colors.mutedForeground }]}
                testID="stats-attempt-credit"
              >
                {model.bifurcation.creditMode === 'full'
                  ? t('openings.attemptCreditFull')
                  : model.bifurcation.creditMode === 'partial-from-join'
                    ? t('openings.attemptCreditPartial')
                    : t('openings.attemptCreditWithheld')}
              </Text>
              {model.bifurcation.creditMode === 'partial-from-join' &&
              model.bifurcation.evaluatedFromPly > 0 ? (
                <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                  {t('openings.attemptCreditPartialFromPly', {
                    ply: model.bifurcation.evaluatedFromPly,
                  })}
                </Text>
              ) : null}
              <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                {t('openings.attemptStartLine')}: {model.bifurcation.startDisplayName}
              </Text>
              {model.bifurcation.workedDisplayName ? (
                <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                  {t('openings.attemptWorkedLine')}: {model.bifurcation.workedDisplayName}
                </Text>
              ) : null}
              {model.bifurcation.switches.length > 0 ? (
                <View style={{ gap: 4 }} testID="stats-attempt-switches">
                  <Text style={[styles.section, { color: colors.foreground }]}>
                    {t('openings.attemptVariantSwitches')}
                  </Text>
                  {model.bifurcation.switches.map((sw, index) => (
                    <Text
                      key={`${sw.ply}-${index}`}
                      style={[styles.metricLabel, { color: colors.mutedForeground }]}
                    >
                      {t('openings.attemptVariantSwitchRow', {
                        ply: sw.ply,
                        from: sw.fromDisplayName,
                        to: sw.toDisplayName,
                        via: sw.isTransposition
                          ? t('openings.attemptViaTransposition')
                          : t('openings.attemptViaContinuation'),
                      })}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={styles.accuracy}>
            <Text style={[styles.accuracyValue, { color: colors.foreground }]}>
              {model.firstTryDenominator > 0
                ? `${model.firstTryCorrect}/${model.firstTryDenominator}`
                : '—'}
            </Text>
            <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
              {t('openings.exerciseFirstTryRate')}
            </Text>
          </View>

          <View style={styles.counters}>
            <View style={styles.counter}>
              <Text style={[styles.counterValue, { color: colors.foreground }]}>
                {model.wrongLegal}
              </Text>
              <Text style={[styles.counterLabel, { color: colors.mutedForeground }]}>
                {t('openings.attemptErrorsLabel')}
              </Text>
            </View>
            <View style={styles.counter}>
              <Text style={[styles.counterValue, { color: colors.foreground }]}>
                {model.legacyDetailLimited && model.errors.length === 0 && model.wrongLegal > 0
                  ? '—'
                  : model.errors.filter((e) => e.wrongCountOnPly > 0).length}
              </Text>
              <Text style={[styles.counterLabel, { color: colors.mutedForeground }]}>
                {t('openings.attemptMissedPositionsLabel')}
              </Text>
            </View>
            <View style={styles.counter}>
              <Text
                style={[styles.counterValue, { color: colors.foreground }]}
                testID="stats-attempt-revealed-count"
              >
                {model.revealedCount == null ? '—' : model.revealedCount}
              </Text>
              <Text style={[styles.counterLabel, { color: colors.mutedForeground }]}>
                {t('openings.attemptRevealsLabel')}
              </Text>
            </View>
          </View>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {t('openings.attemptHintsLabel')} · {model.hintsUsed}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID="stats-attempt-full-solution">
            {model.fullSolutionRequested === true
              ? t('openings.attemptFullSolutionYes')
              : model.fullSolutionRequested === false
                ? t('openings.attemptFullSolutionNo')
                : t('openings.attemptFullSolutionUnavailable')}
          </Text>

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {model.errors.length > 0
              ? t('openings.statsAttemptPositions')
              : t('openings.attemptNoErrors')}
          </Text>

          {model.legacyDetailLimited ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {t('openings.attemptDetailUnavailable')}
            </Text>
          ) : null}

          {model.errors.map((err) => {
            const selected = focusedError?.plyIndex === err.plyIndex;
            return (
              <View key={err.plyIndex} style={[styles.error, { borderColor: colors.border }]}>
                <Text style={[styles.errorTitle, { color: colors.foreground }]}>
                  {formatPlyLabel(err.plyIndex, err.expectedSan)}
                </Text>
                {err.incorrectSans.length > 0 ? (
                  <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                    {t('openings.attemptYourMove', { san: err.incorrectSans.join(', ') })}
                  </Text>
                ) : err.detailUnavailable ? (
                  <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                    {t('openings.attemptDetailUnavailable')}
                  </Text>
                ) : null}
                <Text style={[styles.metricLabel, { color: colors.foreground }]}>
                  {t('openings.attemptExpectedMove', { san: err.expectedSan ?? '—' })}
                </Text>
                {err.hintUsed || err.revealed ? (
                  <Text style={[styles.metricLabel, { color: colors.mutedForeground }]}>
                    {[err.hintUsed && t('openings.assistHintTitle'),
                      err.revealed && t('openings.assistRevealMoveTitle')].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
                {err.fenBefore ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: selected }}
                    onPress={() => setFocusPly(selected ? null : err.plyIndex)}
                    style={styles.positionToggle}
                    testID={`stats-attempt-error-${err.plyIndex}`}
                  >
                    <Ionicons name={selected ? 'chevron-up' : 'chevron-down'} color={colors.primary} size={16} />
                    <Text style={{ color: colors.primary }}>
                      {t(selected ? 'openings.lineProgressHideBoard' : 'openings.positionView')}
                    </Text>
                  </Pressable>
                ) : null}
                {board && selected ? (
                  <View style={styles.position} testID="stats-attempt-board">
                    <ChessBoard
                      board={board}
                      lastMove={null}
                      isFlipped={model.trainingSide === 'black'}
                      selectedSquare={null}
                      legalDots={[]}
                      sizeMode="wide"
                      size={boardSize}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}

          <Pressable style={styles.positionToggle} accessibilityRole="button" onPress={() =>
            router.push(`/openings/stats-line?fileId=${encodeURIComponent(model.fileId)}&pathId=${encodeURIComponent(model.pathId)}` as Href)}>
            <Text style={{ color: colors.primary }}>{t('openings.statsWorkDifficulty')}</Text>
          </Pressable>

          {model.evaluableCompleted && (
            <FeelingPicker value={model.feeling ?? null}
              onChange={(feeling) => {
                setModel((previous) => previous ? { ...previous, feeling } : previous);
                void openingStatsStore.patchSessionMeta(model.sessionId, { feeling }).then((saved) => { if (!saved) void load(); }).catch(() => void load());
              }}
              labels={{ hard: t('openings.feelingHard'), hesitant: t('openings.feelingHesitant'),
                comfortable: t('openings.feelingComfortable') }}
              prompt={t('openings.feelingPrompt')} hint={t('openings.feelingHint')} />
          )}

        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 16, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 10, paddingBottom: 32 },
  section: {
    fontSize: 11,
    fontFamily: DesignTokens.typography.weightSemiBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 8,
  },
  accuracy: {
    flexDirection: 'row', alignItems: 'baseline', gap: DesignTokens.spacing.md,
    borderTopWidth: 1, paddingTop: DesignTokens.spacing.sm,
  },
  bifurcationCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    gap: DesignTokens.spacing.xs,
  },
  accuracyValue: {
    fontSize: 30,
    fontFamily: DesignTokens.typography.weightBold,
    fontVariant: ['tabular-nums'],
  },
  metricLabel: { fontSize: 13, flexShrink: 1 },
  error: { borderTopWidth: 1, paddingTop: DesignTokens.spacing.sm, gap: DesignTokens.spacing.xs },
  errorTitle: { fontSize: 16, fontFamily: DesignTokens.typography.weightSemiBold },
  positionToggle: {
    minHeight: DesignTokens.minTouchTarget, flexDirection: 'row',
    alignItems: 'center', alignSelf: 'flex-start', gap: DesignTokens.spacing.sm,
  },
  position: { alignItems: 'center' },
  counters: { flexDirection: 'row', justifyContent: 'space-around', marginVertical: 8 },
  counter: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: DesignTokens.spacing.xs },
  counterValue: { fontSize: 22, fontFamily: DesignTokens.typography.weightBold },
  counterLabel: { fontSize: 12, textAlign: 'center' },
});
