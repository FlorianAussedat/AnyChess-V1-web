import { FeelingPicker } from '@/components/openings/FeelingKnight';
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
import { ScreenHeader } from '@/components/ScreenHeader';
import { ChessBoard } from '@/components/ChessBoard';
import { DesignTokens } from '@/constants/designTokens';
import { openingStatsStore } from '@/lib/openingStats';
import { boardFromFen } from '@/lib/chessCulture';
import { buildRepertoire } from '@/lib/repertoire';
import {
  buildAttemptDetail,
  exerciseResultColor,
  type AttemptDetailModel,
  type ExerciseResultCategory,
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

function resultKey(
  c: ExerciseResultCategory | null,
):
  | 'openings.exerciseResultPerfect'
  | 'openings.exerciseResultCorrected'
  | 'openings.exerciseResultAssisted'
  | 'openings.exerciseResultRevealed'
  | 'openings.exerciseResultInsufficient' {
  switch (c) {
    case 'perfect':
      return 'openings.exerciseResultPerfect';
    case 'corrected':
      return 'openings.exerciseResultCorrected';
    case 'assisted':
      return 'openings.exerciseResultAssisted';
    case 'revealed':
      return 'openings.exerciseResultRevealed';
    default:
      return 'openings.exerciseResultInsufficient';
  }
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
      const paths = buildRepertoire(file.pgnText).trainingPaths ?? [];
      return paths.find((p) => p.id === pathId) ?? null;
    } catch {
      return null;
    }
  }, [fileId, files, pathId]);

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
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [fileId, pathId, path, sessionId]);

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
    <View style={[styles.root, { paddingTop: contentTop, paddingBottom: contentBottom }]}>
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
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_700Bold', fontSize: 18 }}>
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

          <View
            style={[
              styles.badge,
              {
                backgroundColor: `${exerciseResultColor(model.resultCategory ?? 'insufficient-data')}33`,
              },
            ]}
          >
            <Text
              style={{
                color: exerciseResultColor(model.resultCategory ?? 'insufficient-data'),
                fontFamily: 'Inter_600SemiBold',
              }}
              testID="stats-attempt-result"
            >
              {t(resultKey(model.resultCategory))}
            </Text>
          </View>

          <Text style={{ color: colors.foreground, fontSize: 28, fontFamily: 'Inter_700Bold' }}>
            {model.firstTryDenominator > 0
              ? `${model.firstTryCorrect}/${model.firstTryDenominator}`
              : '—'}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
            {t('openings.exerciseFirstTryRate')}
          </Text>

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
          {model.hintsUsed > 0 ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {t('openings.attemptHintsLabel')}: {model.hintsUsed}
            </Text>
          ) : null}
          {model.fullSolutionRequested === true ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID="stats-attempt-full-solution">
              {t('openings.attemptFullSolutionYes')}
            </Text>
          ) : model.fullSolutionRequested === false ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
              {t('openings.attemptFullSolutionNo')}
            </Text>
          ) : null}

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

          <Pressable accessibilityRole="button" onPress={() =>
            router.push(`/openings/stats-line?fileId=${encodeURIComponent(model.fileId)}&pathId=${encodeURIComponent(model.pathId)}` as Href)}>
            <Text style={{ color: colors.primary }}>{t('openings.statsWorkDifficulty')}</Text>
          </Pressable>

          {model.errors.map((err) => (
            <Pressable
              key={err.plyIndex}
              onPress={() => setFocusPly(err.plyIndex)}
              style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
              testID={`stats-attempt-error-${err.plyIndex}`}
            >
              <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                {formatPlyLabel(err.plyIndex, err.expectedSan)}
              </Text>
              {err.incorrectSans.length > 0 ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                  {t('openings.attemptYourMove', { san: err.incorrectSans.join(', ') })}
                </Text>
              ) : err.detailUnavailable ? (
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.attemptDetailUnavailable')}
                </Text>
              ) : null}
              <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
                {t('openings.attemptExpectedMove', { san: err.expectedSan ?? '—' })}
              </Text>
            </Pressable>
          ))}

          {board && focusedError ? (
            <View style={{ alignItems: 'center', gap: 8 }} testID="stats-attempt-board">
              <ChessBoard
                board={board}
                lastMove={null}
                isFlipped={model.trainingSide === 'black'}
                selectedSquare={null}
                legalDots={[]}
                onSquarePress={() => {}}
                sizeMode="wide"
                size={boardSize}
              />
              <Pressable onPress={() => setFocusPly(null)}>
                <Text style={{ color: colors.primary }}>{t('openings.lineProgressHideBoard')}</Text>
              </Pressable>
            </View>
          ) : null}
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
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 8,
  },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  counters: { flexDirection: 'row', justifyContent: 'space-around', marginVertical: 8 },
  counter: { alignItems: 'center', gap: 2 },
  counterValue: { fontSize: 22, fontFamily: 'Inter_700Bold', color: '#F5F7FA' },
  counterLabel: { fontSize: 12 },
  card: { borderWidth: 1, borderRadius: 10, padding: 12, gap: 4 },
});
