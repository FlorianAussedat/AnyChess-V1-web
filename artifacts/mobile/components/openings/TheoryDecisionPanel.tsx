import React, { useMemo } from 'react';
import { View } from 'react-native';
import { AppButton } from '@/components/ui/AppButton';
import { useTranslation } from '@/hooks/useTranslation';
import type { OpeningTrainingState } from '@/lib/moves/OpeningOpponent';
import {
  buildOpeningExerciseEndMenu,
  type OpeningExerciseLaunchContext,
  type OpeningExerciseEndActionId,
} from '@/lib/openingExerciseNav';
import { OpeningExerciseEndActions } from '@/components/openings/OpeningExerciseEndActions';

type Props = {
  trainingState: OpeningTrainingState;
  engineSettings?: React.ReactNode;
  courseProminent?: boolean;
  canRevealLine?: boolean;
  onAnnotate?: () => void;
  launchContext?: OpeningExerciseLaunchContext;
  hasOtherVariant?: boolean;
  hasCourse?: boolean;
  onRestartLine: () => void;
  onNextLine: () => void;
  onContinueVsEngine: () => void;
  onUndoThinkAgain: () => void;
  onHint?: () => void;
  onShowExpected: () => void;
  onShowFullLine: () => void;
  onAnalyzeGame?: () => void;
  onStudyOpening?: () => void;
  onViewCourse?: () => void;
  onShowFinalComment?: () => void;
  onViewLineProgress?: () => void;
  onFinishReview?: () => void;
  onReturnToCourse?: () => void;
  onOtherVariant?: () => void;
  onOtherOpenings?: () => void;
  canAddToReview?: boolean;
  highlightAddToReview?: boolean;
  onAddToReview?: () => void;
  onLearnAnother?: () => void;
  onReturnToFolder?: () => void;
};

/**
 * Contextual end / error actions for Play.
 * Availability comes from openingExerciseNav endActions — Codex styles only.
 */
export function TheoryDecisionPanel({
  trainingState,
  engineSettings,
  courseProminent,
  canRevealLine,
  onAnnotate,
  launchContext = 'unknown',
  hasOtherVariant = false,
  hasCourse = true,
  onRestartLine,
  onNextLine,
  onContinueVsEngine,
  onUndoThinkAgain,
  onHint,
  onShowExpected,
  onShowFullLine,
  onAnalyzeGame,
  onStudyOpening,
  onViewCourse,
  onShowFinalComment,
  onViewLineProgress,
  onFinishReview,
  onReturnToCourse,
  onOtherVariant,
  onOtherOpenings,
  canAddToReview,
  highlightAddToReview,
  onAddToReview,
  onLearnAnother,
  onReturnToFolder,
}: Props) {
  const phase =
    trainingState === 'lineComplete'
      ? ('line-complete' as const)
      : trainingState === 'outOfTheory'
        ? ('out-of-theory' as const)
        : null;

  const menu = useMemo(() => {
    if (!phase) return null;
    return buildOpeningExerciseEndMenu({
      context: launchContext,
      mode: 'play',
      phase,
      hasOtherVariant,
      hasCourse,
      boardVisible: true,
      canAddToReview,
      highlightAddToReview,
    });
  }, [
    phase,
    launchContext,
    hasOtherVariant,
    hasCourse,
    canAddToReview,
    highlightAddToReview,
  ]);

  if (!menu) return null;

  const handleAction = (id: OpeningExerciseEndActionId) => {
    switch (id) {
      case 'next-line':
        onNextLine();
        break;
      case 'replay-line':
      case 'restart-line':
        onRestartLine();
        break;
      case 'continue-vs-stockfish':
        onContinueVsEngine();
        break;
      case 'undo-think-again':
        onUndoThinkAgain();
        break;
      case 'hint':
        onHint?.();
        break;
      case 'reveal-move':
        onShowExpected();
        break;
      case 'reveal-line':
        onShowFullLine();
        break;
      case 'view-course':
        (onViewCourse ?? onStudyOpening)?.();
        break;
      case 'return-to-course':
        (onReturnToCourse ?? onViewCourse ?? onStudyOpening)?.();
        break;
      case 'analyze-game':
        onAnalyzeGame?.();
        break;
      case 'view-line-progress':
        onViewLineProgress?.();
        break;
      case 'quit':
      case 'finish-review':
        onFinishReview?.();
        break;
      case 'other-variant':
        onOtherVariant?.();
        break;
      case 'other-openings':
        onOtherOpenings?.();
        break;
      case 'add-to-review':
        onAddToReview?.();
        break;
      case 'learn-another':
        onLearnAnother?.();
        break;
      case 'return-to-folder':
        onReturnToFolder?.();
        break;
      default:
        break;
    }
  };

  const panelTestId =
    phase === 'line-complete'
      ? 'theory-line-complete-actions'
      : 'theory-out-of-theory-actions';

  return (
    <View>
      <OpeningExerciseEndActions
        testID={panelTestId}
        primaryId={phase === 'out-of-theory' ? 'undo-think-again' : undefined}
        leading={
          phase === 'out-of-theory'
            ? [
                'hint',
                'reveal-move',
                ...(courseProminent ? ['view-course' as const] : []),
              ]
            : []
        }
        actions={menu.actions.filter(({ id }) => {
          if (id === 'reveal-line') return canRevealLine !== false;
          if (id === 'other-variant') return !!onOtherVariant;
          if (id === 'other-openings') return !!onOtherOpenings;
          if (id === 'view-course')
            return hasCourse && !!(onViewCourse ?? onStudyOpening);
          if (id === 'add-to-review') return !!onAddToReview;
          return true;
        })}
        extra={
          <>
            {onAnnotate ? (
              <CommentAction
                labelKey="openings.annotateThisPgn"
                onPress={onAnnotate}
              />
            ) : null}
            {engineSettings}
            {onShowFinalComment ? (
              <CommentAction
                labelKey="openings.finalCommentTitle"
                onPress={onShowFinalComment}
              />
            ) : null}
          </>
        }
        onAction={handleAction}
      />
    </View>
  );
}

function CommentAction({
  labelKey,
  onPress,
}: {
  labelKey: 'openings.finalCommentTitle' | 'openings.annotateThisPgn';
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <AppButton variant="secondary" label={t(labelKey)} onPress={onPress} />
  );
}
