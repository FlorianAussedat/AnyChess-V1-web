import React, { useMemo } from 'react';
import { View } from 'react-native';
import type { OpeningTrainingState } from '@/lib/moves/OpeningOpponent';
import {
  buildOpeningExerciseEndMenu,
  type OpeningExerciseLaunchContext,
  type OpeningExerciseEndActionId,
} from '@/lib/openingExerciseNav';
import { OpeningExerciseEndActions } from '@/components/openings/OpeningExerciseEndActions';

type Props = {
  trainingState: OpeningTrainingState;
  strengthBandLabel: string;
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
};

/**
 * Contextual end / error actions for Play.
 * Availability comes from openingExerciseNav endActions — Codex styles only.
 */
export function TheoryDecisionPanel({
  trainingState,
  strengthBandLabel,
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
}: Props) {
  void strengthBandLabel;
  void onShowFinalComment;
  void onStudyOpening;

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
    });
  }, [phase, launchContext, hasOtherVariant, hasCourse]);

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
      case 'finish-review':
        onFinishReview?.();
        break;
      case 'other-variant':
        onOtherVariant?.();
        break;
      case 'other-openings':
        onOtherOpenings?.();
        break;
      default:
        break;
    }
  };

  // Mid-theory: also expose assistance row via a synthetic out-of-theory menu
  // when still playing — handled by parent with AssistanceActionsBar.
  const panelTestId =
    phase === 'line-complete'
      ? 'theory-line-complete-actions'
      : 'theory-out-of-theory-actions';

  return (
    <View testID={panelTestId}>
      <OpeningExerciseEndActions
        testID={panelTestId}
        actions={menu.actions}
        onAction={handleAction}
      />
    </View>
  );
}
