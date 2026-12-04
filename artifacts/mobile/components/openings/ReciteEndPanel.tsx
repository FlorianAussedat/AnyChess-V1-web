/**
 * End-of-exercise menu for « Récite la ligne ».
 * Mirrors TheoryDecisionPanel chrome (Play) with recite-only board reveal.
 * Board reveal is display-only — never writes stats / mastery / SRS.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { ChessBoard } from '@/components/ChessBoard';
import { HiddenBoardPlaceholder } from '@/components/HiddenBoardPlaceholder';
import { BoardVisibilityToggle } from '@/components/BoardVisibilityToggle';
import { useBoardSize } from '@/hooks/useBoardSize';
import { boardFromFen } from '@/lib/chessCulture';
import {
  buildReciteEndReview,
  expectedMoveHighlight,
  type ReciteEndReviewFrame,
} from '@/lib/continueLine/reciteEndReview';
import type { ReciteAttemptEvent } from '@/lib/continueLine';
import { formatElapsedMs } from '@/lib/continueLine';
import { FeelingPicker } from '@/components/openings/FeelingKnight';
import type { OpeningExerciseFeeling } from '@/lib/openingStats/types';
import {
  classifyExerciseResult,
  exerciseResultColor,
} from '@/lib/openingPedagogy';

type Props = {
  repertoireName: string;
  sourceLabel: string | null;
  trainingSide: 'white' | 'black' | undefined;
  startFen: string;
  theorySans: readonly string[];
  events: readonly ReciteAttemptEvent[];
  expectedUserMoves: number;
  firstTryCorrect: number;
  totalErrors: number;
  revealedCount: number;
  elapsedMs: number;
  boardRevealed: boolean;
  onRevealBoard: () => void;
  onHideBoard: () => void;
  onRestart: () => void;
  onNextLine: () => void;
  /** Opens individual line progress after the current attempt is persisted. */
  onViewLineProgress?: () => void;
  onQuit: () => void;
  sessionId?: string | null;
  feeling?: OpeningExerciseFeeling | null;
  onFeelingChange?: (feeling: OpeningExerciseFeeling) => void;
  hintsUsed?: number;
};

export function ReciteEndPanel({
  repertoireName,
  sourceLabel,
  trainingSide,
  startFen,
  theorySans,
  events,
  expectedUserMoves,
  firstTryCorrect,
  totalErrors,
  revealedCount,
  elapsedMs,
  boardRevealed,
  onRevealBoard,
  onHideBoard,
  onRestart,
  onNextLine,
  onViewLineProgress,
  onQuit,
  sessionId,
  feeling = null,
  onFeelingChange,
  hintsUsed = 0,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const boardSize = useBoardSize('wide');

  const review = useMemo(
    () =>
      buildReciteEndReview({
        startFen,
        theorySans,
        events,
        totalErrors,
      }),
    [startFen, theorySans, events, totalErrors],
  );

  const [cursor, setCursor] = useState(review.initialPlyIndex);

  useEffect(() => {
    setCursor(review.initialPlyIndex);
  }, [review.initialPlyIndex, boardRevealed]);

  const frame: ReciteEndReviewFrame =
    review.frames[cursor] ?? review.frames[review.frames.length - 1]!;
  const board = useMemo(() => boardFromFen(frame.fen), [frame.fen]);
  const expectedHL = useMemo(
    () =>
      frame.isErrorPly
        ? expectedMoveHighlight(frame.fen, frame.expectedSan)
        : null,
    [frame.fen, frame.expectedSan, frame.isErrorPly],
  );

  const lastMove = frame.lastMove
    ? { from: frame.lastMove.from, to: frame.lastMove.to }
    : null;
  const arrows =
    expectedHL != null
      ? [{ from: expectedHL.from, to: expectedHL.to, color: '#2E7D32' }]
      : [];

  const firstTryRate =
    expectedUserMoves > 0
      ? Math.round((100 * firstTryCorrect) / expectedUserMoves)
      : null;
  const titleLine = (sourceLabel?.trim() || repertoireName.trim()) || t('openings.lineFinishedTitle');

  return (
    <View style={styles.wrap} testID="recite-end-panel">
      <View
        style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
        testID="recite-bilan-inline"
      >
        <Text style={[styles.cardLabel, { color: colors.mutedForeground }]}>
          {t('openings.lineFinishedTitle')}
        </Text>
        <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
          {titleLine}
        </Text>
        <Text style={{ color: colors.foreground }} testID="recite-end-expected">
          {t('openings.reciteExpectedMoves', { count: expectedUserMoves })}
        </Text>
        <Text style={{ color: colors.foreground }}>
          {t('openings.reciteFirstTryCorrect', { count: firstTryCorrect })}
        </Text>
        <Text style={{ color: colors.foreground }} testID="recite-end-errors">
          {t('openings.reciteTotalErrors', { count: totalErrors })}
        </Text>
        <Text style={{ color: colors.foreground }} testID="recite-end-revealed">
          {t('openings.reciteRevealed', { count: revealedCount })}
        </Text>
        {firstTryRate != null ? (
          <Text style={{ color: colors.foreground }}>
            {t('openings.reciteFirstTryRate', { percent: firstTryRate })}
          </Text>
        ) : (
          <Text style={{ color: colors.mutedForeground }}>{t('openings.reciteNoUserMoves')}</Text>
        )}
        <Text style={{ color: colors.mutedForeground }}>
          {t('openings.reciteElapsed', { time: formatElapsedMs(elapsedMs) })}
        </Text>
      </View>


      {(() => {
        const classified = classifyExerciseResult({
          session: {
            id: sessionId ?? 'local',
            exerciseMode: 'recite-line',
            trainingSide: trainingSide ?? null,
            status: 'completed',
            startedAtIso: new Date().toISOString(),
            endedAtIso: new Date().toISOString(),
            activeDurationMs: elapsedMs,
            lineIds: ['local'],
            fileIds: ['local'],
            expectedUserMoves,
            presentedUserMoves: expectedUserMoves,
            resolvedUserMoves: expectedUserMoves,
            firstTryCorrect,
            autonomousCorrect: firstTryCorrect,
            assistedCorrect: 0,
            wrongLegal: totalErrors,
            technicalErrors: 0,
            hintsUsed,
            revealedCount,
            eventIds: [],
          },
          requirePlyDetail: false,
          hasPlyEvents: true,
        });
        const cat = classified.category ?? 'insufficient-data';
        const labelKey =
          cat === 'perfect'
            ? 'openings.exerciseResultPerfect'
            : cat === 'corrected'
              ? 'openings.exerciseResultCorrected'
              : cat === 'assisted'
                ? 'openings.exerciseResultAssisted'
                : cat === 'revealed'
                  ? 'openings.exerciseResultRevealed'
                  : 'openings.exerciseResultInsufficient';
        return (
          <View
            style={{
              alignSelf: 'flex-start',
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: `${exerciseResultColor(cat)}33`,
              marginBottom: 4,
            }}
            testID="recite-end-result-badge"
          >
            <Text style={{ color: exerciseResultColor(cat), fontFamily: DesignTokens.typography.weightSemiBold }}>
              {t(labelKey)}
            </Text>
          </View>
        );
      })()}

      {onFeelingChange ? (
        <FeelingPicker
          value={feeling}
          onChange={onFeelingChange}
          prompt={t('openings.feelingPrompt')}
          hint={t('openings.feelingHint')}
          labels={{
            hard: t('openings.feelingHard'),
            hesitant: t('openings.feelingHesitant'),
            comfortable: t('openings.feelingComfortable'),
          }}
        />
      ) : null}

      <View style={styles.boardBlock} testID="recite-end-board-block">
        <View style={styles.boardHeader}>
          <Text style={{ color: colors.mutedForeground, fontSize: 12, flex: 1 }}>
            {boardRevealed
              ? t('openings.reciteBoardReviewHint')
              : t('openings.reciteBoardHiddenHint')}
          </Text>
          {boardRevealed ? (
            <BoardVisibilityToggle visible onToggle={onHideBoard} />
          ) : null}
        </View>

        {boardRevealed ? (
          <>
            <View testID="recite-end-board">
              <ChessBoard
                board={board}
                lastMove={lastMove}
                isFlipped={trainingSide === 'black'}
                selectedSquare={null}
                legalDots={[]}
                onSquarePress={() => {}}
                sizeMode="wide"
                size={boardSize}
                arrows={arrows}
              />
            </View>
            {frame.isErrorPly ? (
              <Text style={{ color: colors.destructive, fontSize: 12 }} testID="recite-end-error-hint">
                {frame.incorrectSan
                  ? t('openings.reciteErrorAtPly', {
                      played: frame.incorrectSan,
                      expected: frame.expectedSan ?? '—',
                    })
                  : t('openings.reciteExpectedAtPly', {
                      expected: frame.expectedSan ?? '—',
                    })}
              </Text>
            ) : null}
            <View style={styles.navRow} testID="recite-end-ply-nav">
              <ActionBtn
                label={t('openings.recitePrevPly')}
                onPress={() => setCursor((c) => Math.max(0, c - 1))}
                testID="recite-end-prev"
                primary={false}
                disabled={cursor <= 0}
              />
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }} testID="recite-end-ply-label">
                {cursor}/{Math.max(0, review.frames.length - 1)}
              </Text>
              <ActionBtn
                label={t('openings.reciteNextPly')}
                onPress={() =>
                  setCursor((c) => Math.min(review.frames.length - 1, c + 1))
                }
                testID="recite-end-next"
                primary={false}
                disabled={cursor >= review.frames.length - 1}
              />
            </View>
            <ActionBtn
              label={t('openings.reciteHideBoard')}
              onPress={onHideBoard}
              testID="recite-end-hide-board"
              primary={false}
            />
          </>
        ) : (
          <HiddenBoardPlaceholder
            onReveal={onRevealBoard}
            sizeMode="wide"
            size={boardSize}
          />
        )}

        {!boardRevealed ? (
          <ActionBtn
            label={t('openings.reciteRevealBoard')}
            onPress={onRevealBoard}
            testID="recite-end-reveal-board"
            primary
          />
        ) : null}
      </View>

      <View style={styles.actions} testID="recite-end-actions">
        <ActionBtn
          label={t('openings.replaySameLine')}
          onPress={onRestart}
          testID="recite-end-restart"
          primary={false}
        />
        <ActionBtn
          label={t('openings.newLine')}
          onPress={onNextLine}
          testID="recite-new-line"
          primary
        />
        {onViewLineProgress ? (
          <ActionBtn
            label={t('openings.viewLineProgress')}
            onPress={onViewLineProgress}
            testID="recite-view-line-progress"
            primary={false}
          />
        ) : null}
        <ActionBtn
          label={t('openings.returnToRepertoire')}
          onPress={onQuit}
          testID="recite-quit"
          primary={false}
        />
      </View>
    </View>
  );
}

function ActionBtn({
  label,
  onPress,
  testID,
  primary,
  disabled,
}: {
  label: string;
  onPress: () => void;
  testID: string;
  primary: boolean;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.btn,
        {
          backgroundColor: primary ? colors.primary : colors.card,
          borderColor: primary ? colors.primary : colors.border,
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        },
      ]}
    >
      <Text
        style={{
          color: primary ? colors.primaryForeground : colors.foreground,
          fontFamily: DesignTokens.typography.weightSemiBold,
          fontSize: 13,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 4 },
  cardLabel: {
    fontSize: 11,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textTransform: 'uppercase',
  },
  boardBlock: { gap: 8, alignItems: 'stretch' },
  boardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  actions: { gap: 8 },
  btn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    flexGrow: 1,
  },
});
