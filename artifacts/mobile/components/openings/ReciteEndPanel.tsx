/**
 * End-of-exercise menu for « Récite la ligne ».
 * Mirrors TheoryDecisionPanel chrome (Play) with recite-only board reveal.
 * Board reveal is display-only — never writes stats / mastery / SRS.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { ChessBoard } from '@/components/ChessBoard';
import { NumberedSanRows } from '@/components/moves/NumberedSanRows';
import { useBoardSize } from '@/hooks/useBoardSize';
import { boardFromFen } from '@/lib/chessCulture';
import {
  buildReciteEndReview,
  expectedMoveHighlight,
  type ReciteEndReviewFrame,
} from '@/lib/continueLine/reciteEndReview';
import type { ReciteAttemptEvent } from '@/lib/continueLine';
import { FeelingPicker } from '@/components/openings/FeelingKnight';
import type { OpeningExerciseFeeling } from '@/lib/openingStats/types';
import type { ExerciseResultCategory } from '@/lib/openingPedagogy';
import { OpeningExerciseResult } from './OpeningExerciseResult';
import { OpeningExerciseEndActions } from './OpeningExerciseEndActions';
import { FinalLineCommentCard } from './FinalLineCommentCard';
import {
  buildOpeningExerciseEndMenu,
  type OpeningExerciseEndActionId,
  type OpeningExerciseLaunchContext,
} from '@/lib/openingExerciseNav';

type Props = {
  repertoireName: string;
  sourceLabel: string | null;
  trainingSide: 'white' | 'black' | undefined;
  startFen: string;
  theorySans: readonly string[];
  recitedSans?: readonly string[];
  events: readonly ReciteAttemptEvent[];
  totalErrors: number;
  category: ExerciseResultCategory | null;
  finalComment?: string | null;
  launchContext: OpeningExerciseLaunchContext;
  onViewCourse?: () => void;
  onReturnToCourse?: () => void;
  onOtherVariant?: () => void;
  onOtherOpenings?: () => void;
  boardRevealed: boolean;
  onRevealBoard: () => void;
  onHideBoard: () => void;
  onRestart: () => void;
  onNextLine: () => void;
  /** Opens individual line progress after the current attempt is persisted. */
  onViewLineProgress?: () => void;
  onQuit: () => void;
  feeling?: OpeningExerciseFeeling | null;
  onFeelingChange?: (feeling: OpeningExerciseFeeling) => void;
  canAddToReview?: boolean;
  highlightAddToReview?: boolean;
  onAddToReview?: () => void;
  onLearnAnother?: () => void;
  onReturnToFolder?: () => void;
};

export function ReciteEndPanel({
  repertoireName,
  sourceLabel,
  trainingSide,
  startFen,
  theorySans,
  recitedSans,
  events,
  totalErrors,
  category,
  finalComment = null,
  launchContext,
  onViewCourse,
  onReturnToCourse,
  onOtherVariant,
  onOtherOpenings,
  boardRevealed,
  onRevealBoard,
  onHideBoard,
  onRestart,
  onNextLine,
  onViewLineProgress,
  onQuit,
  feeling = null,
  onFeelingChange,
  canAddToReview,
  highlightAddToReview,
  onAddToReview,
  onLearnAnother,
  onReturnToFolder,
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

  const handlers: Partial<Record<OpeningExerciseEndActionId, () => void>> = {
    'next-line': onNextLine,
    'replay-line': onRestart,
    'restart-line': onRestart,
    'view-course': onViewCourse,
    'return-to-course': onReturnToCourse,
    'other-variant': onOtherVariant,
    'other-openings': onOtherOpenings,
    'view-line-progress': onViewLineProgress,
    'finish-review': onQuit,
    'reveal-board': onRevealBoard,
    'hide-board': onHideBoard,
    'add-to-review': onAddToReview,
    'learn-another': onLearnAnother ?? onNextLine,
    'return-to-folder': onReturnToFolder ?? onQuit,
    quit: onQuit,
  };
  const { actions } = buildOpeningExerciseEndMenu({
    phase: 'recite-complete',
    context: launchContext,
    mode: 'recite-line',
    hasCourse: !!onViewCourse,
    hasOtherVariant: !!onOtherVariant,
    boardRevealed,
    canAddToReview,
    highlightAddToReview,
  });
  const boardAction = boardRevealed ? 'hide-board' : 'reveal-board';
  // The generic menu has no recitation-only actions.
  if (launchContext !== 'review' && launchContext !== 'study') {
    actions.push({
      id: boardAction,
      labelKey: boardRevealed
        ? 'openings.hideBoard'
        : 'openings.reciteRevealBoard',
      available: true,
      testID: 'recite-end-toggle-board',
    });
    if (onViewLineProgress)
      actions.push({
        id: 'view-line-progress',
        labelKey: 'openings.viewLineProgress',
        available: true,
        testID: 'recite-view-line-progress',
      });
  }

  return (
    <View style={styles.wrap} testID="recite-end-panel">
      <View style={styles.summary} testID="recite-bilan-inline">
        <Text style={[styles.title, { color: colors.foreground }]}>
          {sourceLabel?.trim() ||
            repertoireName.trim() ||
            t('openings.lineFinishedTitle')}
        </Text>
        <OpeningExerciseResult
          category={category}
          testID="recite-end-result-badge"
        />
      </View>
      {finalComment ? (
        <FinalLineCommentCard
          comment={finalComment}
          testID="recite-final-line-comment"
        />
      ) : null}
      <OpeningExerciseEndActions
        testID="recite-end-actions"
        leading={[boardAction]}
        actions={actions
          .filter(({ id }) => !!handlers[id])
          .map((action) =>
            action.id === boardAction
              ? {
                  ...action,
                  testID: boardRevealed
                    ? 'recite-end-hide-board'
                    : 'recite-end-reveal-board',
                }
              : action,
          )}
        onAction={(id) => handlers[id]?.()}
      />

      {recitedSans?.length ? (
        <ScrollView
          nestedScrollEnabled
          style={styles.transcript}
          testID="recite-end-transcript"
        >
          <NumberedSanRows sans={recitedSans} playerSide={trainingSide} />
        </ScrollView>
      ) : null}

      {boardRevealed ? (
        <View style={styles.boardBlock} testID="recite-end-board-block">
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
            <Text
              style={{ color: colors.destructive, fontSize: 12 }}
              testID="recite-end-error-hint"
            >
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
            <Text
              style={{ color: colors.mutedForeground, fontSize: 12 }}
              testID="recite-end-ply-label"
            >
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
        </View>
      ) : null}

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
      accessibilityRole="button"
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
  transcript: { maxHeight: 110, paddingHorizontal: DesignTokens.spacing.sm },
  summary: { gap: DesignTokens.spacing.sm },
  title: { fontSize: 17, fontFamily: DesignTokens.typography.weightSemiBold },
  boardBlock: { gap: DesignTokens.spacing.sm },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  btn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
    flexGrow: 1,
  },
});
