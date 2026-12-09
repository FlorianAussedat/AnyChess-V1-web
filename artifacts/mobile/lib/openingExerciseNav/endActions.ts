/**
 * Contextual end-of-line / error action models for openings exercises.
 *
 * Pure data for Codex to style — action availability is decided here;
 * presentation (order, chrome, icons) stays in UI components.
 */

export type OpeningExerciseLaunchContext =
  | 'review'
  | 'study'
  | 'folder'
  | 'tree'
  | 'stats'
  | 'unknown';

export type OpeningExerciseEndActionId =
  | 'next-line'
  | 'replay-line'
  | 'view-course'
  | 'continue-vs-stockfish'
  | 'finish-review'
  | 'reveal-board'
  | 'hide-board'
  | 'restart-line'
  | 'other-variant'
  | 'other-openings'
  | 'return-to-course'
  | 'return-to-exercise'
  | 'analyze-game'
  | 'view-line-progress'
  | 'undo-think-again'
  | 'hint'
  | 'precise-hint'
  | 'reveal-move'
  | 'reveal-line'
  | 'add-to-review'
  | 'learn-another'
  | 'return-to-folder'
  | 'quit';

export type OpeningExerciseEndAction = {
  id: OpeningExerciseEndActionId;
  /** i18n message key — UI translates; never hardcode FR/EN here. */
  labelKey: string;
  primary?: boolean;
  /** When false, Codex must not render the action. */
  available: boolean;
  testID: string;
};

export type OpeningExerciseEndMenuModel = {
  context: OpeningExerciseLaunchContext;
  phase: 'out-of-theory' | 'line-complete' | 'recite-complete' | 'error-assist';
  actions: OpeningExerciseEndAction[];
};

function action(
  id: OpeningExerciseEndActionId,
  labelKey: string,
  available: boolean,
  opts: { primary?: boolean; testID?: string } = {},
): OpeningExerciseEndAction {
  return {
    id,
    labelKey,
    available,
    primary: opts.primary === true,
    testID: opts.testID ?? `opening-end-${id}`,
  };
}

/**
 * End menu after completing a revision line (Play or Recite).
 */
export function buildReviewEndActions(input: {
  mode: 'play' | 'recite-line';
  boardRevealed?: boolean;
  hasCourse?: boolean;
}): OpeningExerciseEndAction[] {
  const boardRevealed = input.boardRevealed === true;
  const actions: OpeningExerciseEndAction[] = [
    action('next-line', 'openings.nextLine', true, {
      primary: true,
      testID: 'theory-next-line',
    }),
    action('replay-line', 'openings.replayLine', true, {
      testID: 'theory-replay-line',
    }),
    action('view-course', 'openings.viewCourse', input.hasCourse !== false, {
      testID: 'theory-study-opening',
    }),
    action(
      'continue-vs-stockfish',
      'openings.continueVsEngineShort',
      input.mode === 'play',
      { testID: 'theory-continue-engine' },
    ),
    action('analyze-game', 'openings.analyzeGame', input.mode === 'play', {
      testID: 'theory-analyze-game',
    }),
    action('view-line-progress', 'openings.viewLineProgress', true, {
      testID: 'theory-view-line-progress',
    }),
    action('finish-review', 'openings.finishReview', true, {
      testID: 'theory-finish-review',
    }),
  ];
  if (input.mode === 'recite-line') {
    actions.push(
      boardRevealed
        ? action('hide-board', 'openings.hideBoard', true)
        : action('reveal-board', 'openings.reciteRevealBoard', true),
    );
  }
  return actions.filter((a) => a.available);
}

/**
 * End menu after an exercise launched from a course (study).
 */
export function buildStudyEndActions(input: {
  mode: 'play' | 'recite-line';
  hasOtherVariant: boolean;
  boardRevealed?: boolean;
  /** Lot 03: offer activation after autonomous success when not yet activated. */
  canAddToReview?: boolean;
  highlightAddToReview?: boolean;
}): OpeningExerciseEndAction[] {
  const boardRevealed = input.boardRevealed === true;
  const actions: OpeningExerciseEndAction[] = [
    action('restart-line', 'openings.restartLine', true, {
      primary: input.highlightAddToReview !== true,
    }),
    action(
      'add-to-review',
      'openings.addToReview',
      input.canAddToReview === true,
      {
        primary: input.highlightAddToReview === true,
        testID: 'theory-add-to-review',
      },
    ),
    action('analyze-game', 'openings.analyzeGame', input.mode === 'play', {
      testID: 'theory-analyze-game',
    }),
    action('learn-another', 'openings.learnAnotherLine', true, {
      testID: 'theory-learn-another',
    }),
    action('other-variant', 'openings.tryOtherVariant', input.hasOtherVariant),
    action('other-openings', 'openings.tryOtherOpenings', true),
    action(
      'continue-vs-stockfish',
      'openings.continueVsEngineShort',
      input.mode === 'play',
    ),
    action('return-to-course', 'openings.returnToCourse', true),
    action('return-to-folder', 'openings.returnToFolder', true, {
      testID: 'theory-return-folder',
    }),
  ];
  if (input.mode === 'recite-line') {
    actions.push(
      boardRevealed
        ? action('hide-board', 'openings.hideBoard', true)
        : action('reveal-board', 'openings.reciteRevealBoard', true),
    );
  }
  return actions.filter((a) => a.available);
}

/**
 * Mid-exercise assistance actions (before or after an error).
 * Always available while still in theory — never gated on a first mistake.
 */
export function buildAssistanceActions(input: {
  boardVisible: boolean;
  canRevealLine?: boolean;
  /** Recite: offer show/hide board mid-exercise (Play already has a board). */
  offerBoardToggle?: boolean;
}): OpeningExerciseEndAction[] {
  return [
    action('hint', 'openings.assistHint', true, { testID: 'opening-assist-hint' }),
    action('precise-hint', 'openings.assistPreciseHint', true, {
      testID: 'opening-assist-precise-hint',
    }),
    action('reveal-move', 'openings.assistRevealMove', true, {
      testID: 'theory-show-expected',
      primary: true,
    }),
    action('reveal-line', 'openings.assistRevealLine', input.canRevealLine !== false, {
      testID: 'theory-show-full-line',
    }),
    action('view-course', 'openings.viewCourse', true, {
      testID: 'opening-assist-view-course',
    }),
    action(
      input.boardVisible ? 'hide-board' : 'reveal-board',
      input.boardVisible ? 'openings.hideBoard' : 'openings.reciteRevealBoard',
      input.offerBoardToggle === true,
      { testID: input.boardVisible ? 'recite-assist-hide-board' : 'recite-assist-reveal-board' },
    ),
    // Board visibility for Recite is separate; Play already has a board.
    action('undo-think-again', 'openings.undoThinkAgain', input.boardVisible, {
      testID: 'theory-undo-think',
    }),
  ].filter((a) => a.available);
}

export function buildOpeningExerciseEndMenu(input: {
  context: OpeningExerciseLaunchContext;
  mode: 'play' | 'recite-line';
  phase: OpeningExerciseEndMenuModel['phase'];
  hasOtherVariant?: boolean;
  boardRevealed?: boolean;
  hasCourse?: boolean;
  boardVisible?: boolean;
  /** Lot 03 learning activation offer (never auto-activates). */
  canAddToReview?: boolean;
  highlightAddToReview?: boolean;
  lineAlreadyInReview?: boolean;
}): OpeningExerciseEndMenuModel {
  if (input.phase === 'error-assist' || input.phase === 'out-of-theory') {
    const assist = buildAssistanceActions({
      boardVisible: input.boardVisible !== false,
    });
    const withEngine =
      input.mode === 'play'
        ? [
            action(
              'continue-vs-stockfish',
              'openings.continueVsEngineShort',
              true,
              { primary: true, testID: 'theory-continue-engine' },
            ),
            ...assist,
          ]
        : assist;
    return {
      context: input.context,
      phase: input.phase,
      actions: withEngine,
    };
  }
  if (input.context === 'study') {
    return {
      context: input.context,
      phase: input.phase,
      actions: buildStudyEndActions({
        mode: input.mode,
        hasOtherVariant: input.hasOtherVariant === true,
        boardRevealed: input.boardRevealed,
        canAddToReview: input.canAddToReview,
        highlightAddToReview: input.highlightAddToReview,
      }),
    };
  }
  if (input.context === 'review') {
    return {
      context: input.context,
      phase: input.phase,
      actions: buildReviewEndActions({
        mode: input.mode,
        boardRevealed: input.boardRevealed,
        hasCourse: input.hasCourse,
      }),
    };
  }
  // folder / tree / stats / unknown — learning-oriented end menu
  const highlight = input.highlightAddToReview === true && input.canAddToReview === true;
  return {
    context: input.context,
    phase: input.phase,
    actions: [
      action('replay-line', 'openings.replayLine', true, {
        primary: !highlight,
        testID: 'theory-replay-line',
      }),
      action(
        'add-to-review',
        'openings.addToReview',
        input.canAddToReview === true,
        { primary: highlight, testID: 'theory-add-to-review' },
      ),
      action('learn-another', 'openings.learnAnotherLine', true),
      action('view-course', 'openings.viewCourse', input.hasCourse !== false),
      action(
        'continue-vs-stockfish',
        'openings.continueVsEngineShort',
        input.mode === 'play',
      ),
      action('return-to-folder', 'openings.returnToFolder', true),
      action('quit', 'openings.quitExercise', true),
    ].filter((a) => a.available),
  };
}
