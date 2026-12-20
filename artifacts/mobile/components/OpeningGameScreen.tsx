import { RevisionScoreBilan } from '@/components/openings/RevisionScore';
import { useSmartBack } from '@/lib/navigation/useSmartBack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { useCancelSpeechOnLeave } from '@/hooks/useCancelSpeechOnLeave';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import {
  useBoardTouchSelection,
  useMoveEventFeedback,
} from '@/hooks/useGameScreenInteraction';
import { ChessBoard } from '@/components/ChessBoard';
import { ChessBoardSection } from '@/components/game/ChessBoardSection';
import { ChessKeyboardToggle } from '@/components/game/ChessKeyboardToggle';
import { ChessMoveKeypad } from '@/components/game/ChessMoveKeypad';
import { ChessScreenScaffold } from '@/components/game/ChessScreenScaffold';
import { OpeningVariationLabel } from '@/components/game/OpeningVariationLabel';
import { HiddenBoardPlaceholder } from '@/components/HiddenBoardPlaceholder';
import { ScreenHeader } from '@/components/ScreenHeader';
import { BackButton } from '@/components/BackButton';
import { BoardCoordinatesToggle } from '@/components/BoardCoordinatesToggle';
import { BoardVisibilityToggle } from '@/components/BoardVisibilityToggle';
import { OpeningExerciseResult } from '@/components/openings/OpeningExerciseResult';
import { classifyExerciseResult } from '@/lib/openingPedagogy';
import { playAttemptToStatsRecords } from '@/lib/openingStats/fromPlay';
import { StrengthBandSlider } from '@/components/ui/StrengthBandSlider';
import { TheoryDecisionPanel } from '@/components/openings/TheoryDecisionPanel';
import { FinalLineCommentCard } from '@/components/openings/FinalLineCommentCard';
import { ExpectedMoveAssistBlock } from '@/components/openings/ExpectedMoveAssistBlock';
import { OpeningExerciseEndActions } from '@/components/openings/OpeningExerciseEndActions';
import { buildAssistanceActions } from '@/lib/openingExerciseNav';
import {
  buildViewCourseHref,
  parkOpeningExerciseAttempt,
  takeParkedOpeningExerciseAttempt,
  peekParkedOpeningExerciseAttempt,
} from '@/lib/openingExerciseNav';
import { GameActionRow } from '@/components/game/GameActionRow';
import { GameStatusCard } from '@/components/game/GameStatusCard';
import { GameMicButton } from '@/components/game/GameMicButton';
import { GameMoveHistoryCard } from '@/components/game/GameMoveHistoryCard';
import { GameExportPgnModal } from '@/components/game/GameExportPgnModal';
import { useOpeningGame } from '@/contexts/OpeningGameContext';
import { confirmDiscardActivity, confirmLeaveToHub, endActivity, leaveAfterEndingActivity } from '@/lib/activitySessions';
import { useActiveSessionBack } from '@/hooks/useActiveSessionBack';
import { usePersistedActivity } from '@/hooks/usePersistedActivity';
import { flagsFromPlayTurn, pairMoveHistory } from '@/lib/game';
import {
  computeBoardSize,
  fitBoardSizeToViewport,
} from '@/lib/game/boardSize';
import { openPgnInAnalyzer } from '@/lib/gameLibrary';
import {
  leaveEphemeralOpeningExercise,
  getEphemeralOpeningSession,
  setEphemeralOpeningSession,
  repertoireService,
  openingReviewLineActivationStore,
} from '@/lib/repertoire';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { formatSanForDisplay } from '@/lib/chess/notation';
import { useSpeechInput } from '@/services/SpeechRecognitionService';
import { useOpeningIdentity } from '@/hooks/useOpeningIdentity';
import { useChessInputMode } from '@/hooks/useChessInputMode';
import { Chess } from 'chess.js';
import { fenFromSanHistory } from '@/lib/moveInput/keypadPromotion';
import { boardFromFen } from '@/lib/chessCulture';
import { BrandAssets } from '@/constants/BrandAssets';
import { DesignTokens } from '@/constants/designTokens';
import { resolvedCommentOnReviewedLinePly } from '@/lib/repertoire/reviewLineComment';

/** Same reserved chrome budget as Classic so board width/margins match. */
const OPENING_BOARD_RESERVED_CHROME = 340;

export function OpeningGameScreen({ pathSans, hasOtherVariant }: {
  pathSans?: readonly string[] | null;
  hasOtherVariant?: boolean;
}) {
  const colors = useColors();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const router = useRouter();
  const goBack = useSmartBack();
  const { showCoordinates, toggleCoordinates } = useBoardCoordinates();
  const { chessNotation } = usePreferences();
  const { t } = useTranslation();
  useCancelSpeechOnLeave('/openings/play');

  const boardSize = useMemo(() => {
    const wide = computeBoardSize(windowWidth, 'wide');
    return fitBoardSizeToViewport(
      wide,
      windowHeight,
      OPENING_BOARD_RESERVED_CHROME + contentTop + contentBottom,
    );
  }, [windowWidth, windowHeight, contentTop, contentBottom]);

  const {
    board,
    history,
    status,
    heardText,
    lastMove,
    isGameOver,
    playTurn,
    playerColor,
    moveEvent,
    isSpeaking,
    trainingState,
    theoryExit,
    repertoireName,
    openingLabel,
    variantSwitchBanner,
    clearVariantSwitchBanner,
    strengthBandLabel,
    strengthBandId,
    setStrengthBandId,
    ready,
    loadError,
    applyUserMove,
    movePieceBySquare,
    getLegalDestinations,
    newGame,
    repeatLast,
    summarizeGame,
    undoMove,
    retryOpponentMove,
    continueVsEngine,
    undoAndThinkAgain,
    hintExpectedMove,
    showPreciseHint,
    showExpectedMove,
  markContinuationRevealed,
  assistArrow,
  assistBoardFen,
  clearAssistBoard,
  reviewStats,
  scoreEpisodeId,
  scoreLineRef,
  restoreReviewAttempt,
  getFinalLineComment,
  restartLine,
  nextLine,
  exportPgn,
  downloadPgn,
} = useOpeningGame();

  const playParams = useLocalSearchParams();
  const resumeSessionId =
    typeof playParams.sessionId === 'string' ? playParams.sessionId : undefined;
  const playQuery = Object.entries(playParams)
    .filter(([, value]) => typeof value === 'string' && value.length > 0)
    .map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`)
    .join('&');
  const { sessionId } = usePersistedActivity({
    kind: 'opening-play',
    modeId: 'openings',
    resumeSessionId,
    title: t('activity.openingTraining'),
    summary: repertoireName || history.slice(-4).join(' '),
    routeFor: (id) => {
      const qs = new URLSearchParams(playQuery);
      qs.set('sessionId', id);
      qs.set('band', strengthBandId);
      return `/openings/play?${qs.toString()}`;
    },
    enabled: ready && history.length > 0,
    revision: `${history.join(',')}|${strengthBandId}`,
    capture: () => ({ history, playerColor, status, strengthBandId }),
  });

  const openingIdentity = useOpeningIdentity(history);
  const applyRef = useRef(applyUserMove);
  useEffect(() => {
    applyRef.current = applyUserMove;
  }, [applyUserMove]);

  const turnFlags = flagsFromPlayTurn(playTurn, isGameOver);
  const deciding = turnFlags.deciding;
  const canAct = turnFlags.canAct;
  const { inputMode, setChessInputMode, keypadActive } = useChessInputMode();
  const [boardVisible, setBoardVisible] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportedText, setExportedText] = useState('');
  const [draftMove, setDraftMove] = useState('');
  const prevGameOver = useRef(false);

  useEffect(() => {
    setDraftMove('');
  }, [chessNotation]);

  useEffect(() => {
    if (isGameOver && !prevGameOver.current) {
      setExportOpen(true);
      setExportedText(exportPgn());
    }
    prevGameOver.current = isGameOver;
  }, [isGameOver, exportPgn]);

  const keypadFen = useMemo(() => fenFromSanHistory(history), [history]);

  const {
    micActive,
    isListening,
    status: micStatus,
    toggleMic,
  } = useSpeechInput({
    deduplicateFinal: true,
    isSpeaking,
    forceOff: isGameOver || deciding,
    positionFen: keypadFen,
    onTranscript: (text) => applyRef.current(text),
  });

  const { showRecognized } = useMoveEventFeedback(moveEvent);
  const { touchSelected, legalDests, onSquarePress } = useBoardTouchSelection({
    canAct,
    getLegalDestinations,
    movePieceBySquare,
  });

  const moveRows = pairMoveHistory(history);
  const campLabel = playerColor === 'w' ? t('common.whites') : t('common.blacks');
  const phaseLabel =
    trainingState === 'engineContinuation'
      ? t('openings.stockfish')
      : trainingState === 'lineComplete'
        ? t('openings.endOfTheoreticalLine')
        : trainingState === 'outOfTheory'
          ? t('openings.leftTheory')
          : t('openings.theory');
  const headerTitle = repertoireName || t('openings.repertoire');
  const headerSubtitle = `${campLabel} · ${phaseLabel}${
    trainingState === 'engineContinuation' ? ` · ${strengthBandLabel}` : ''
  }`;

  const [expectedHint, setExpectedHint] = useState<{
    level: 'hint' | 'reveal-move' | 'reveal-line';
    label: string;
    cue?: string | null;
    comment: string | null;
    remainingSans?: string[] | null;
    lineSans?: string[] | null;
    expectedPlyIndex?: number;
  } | null>(null);
  /** Seek cursor for interactive reveal-line (0 = start; N = after N moves). */
  const [lineSeekPly, setLineSeekPly] = useState<number | null>(null);
  useEffect(() => {
    setExpectedHint(null);
    setLineSeekPly(null);
    clearAssistBoard();
  }, [history.length, trainingState, clearAssistBoard]);
  const finalLineComment = trainingState === 'lineComplete' ? getFinalLineComment() : null;

  const presentationFen = useMemo(() => {
    if (lineSeekPly != null && pathSans?.length) {
      return fenFromSanHistory(pathSans.slice(0, lineSeekPly));
    }
    if (assistBoardFen) return assistBoardFen;
    return null;
  }, [lineSeekPly, pathSans, assistBoardFen]);

  const presentationBoard = useMemo(
    () => (presentationFen ? boardFromFen(presentationFen) : board),
    [presentationFen, board],
  );

  const presentationLastMove = useMemo(() => {
    if (assistArrow?.kind === 'reveal-move' && presentationFen === assistBoardFen) {
      return { from: assistArrow.from, to: assistArrow.to };
    }
    if (lineSeekPly != null && lineSeekPly > 0 && pathSans?.length) {
      try {
        const before = fenFromSanHistory(pathSans.slice(0, lineSeekPly - 1));
        const probe = new Chess(before);
        const played = probe.move(pathSans[lineSeekPly - 1]!);
        if (played) return { from: played.from, to: played.to };
      } catch {
        /* ignore */
      }
    }
    return lastMove;
  }, [assistArrow, presentationFen, assistBoardFen, lineSeekPly, pathSans, lastMove]);

  const seekComment = useMemo(() => {
    if (lineSeekPly == null || lineSeekPly <= 0 || !pathSans?.length) {
      return expectedHint?.comment ?? null;
    }
    const session = getEphemeralOpeningSession();
    const fileId = session?.fileId ?? null;
    const pgn = fileId != null ? repertoireService.getFile(fileId)?.pgnText : null;
    return (
      resolvedCommentOnReviewedLinePly(
        pgn,
        pathSans.slice(0, lineSeekPly),
        lineSeekPly - 1,
        fileId,
      ) ?? expectedHint?.comment ?? null
    );
  }, [lineSeekPly, pathSans, expectedHint?.comment]);

  const statusText =
    trainingState === 'lineComplete'
      ? t('openings.endOfTheoreticalLine')
      : trainingState === 'outOfTheory'
        ? theoryExit?.san
          ? t('openings.wrongMoveShort', { move: formatSanForDisplay(theoryExit.san, chessNotation) })
          : t('openings.leftTheory')
        : trainingState === 'engineContinuation'
          ? status || t('openings.theoryCompleteContinuing')
          : status;

  const currentSession = getEphemeralOpeningSession();
  const canRevealLine = !!(pathSans?.length || theoryExit?.analysis?.continuation.length);
  const [activationTick, setActivationTick] = useState(0);
  useEffect(() => {
    void openingReviewLineActivationStore.ensureLoaded().then(() => {
      setActivationTick((n) => n + 1);
    });
  }, [currentSession?.fileId, currentSession?.pathId]);
  const lineActivated = useMemo(() => {
    void activationTick;
    if (!currentSession?.fileId || !currentSession?.pathId) return false;
    return openingReviewLineActivationStore.isActivated(
      currentSession.fileId,
      currentSession.pathId,
    );
  }, [activationTick, currentSession?.fileId, currentSession?.pathId]);
  const result = useMemo(() => {
    if (trainingState !== 'lineComplete') return null;
    const records = playAttemptToStatsRecords({
      snapshot: reviewStats,
      fileId: currentSession?.fileId ?? 'local',
      pathId: currentSession?.pathId ?? 'local',
      pathSans,
      trainingSide: playerColor === 'b' ? 'black' : 'white',
      sessionId: 'display',
    });
    return records ? classifyExerciseResult({
      session: records.session, requirePlyDetail: true, hasPlyEvents: records.events.length > 0,
    }) : null;
  }, [currentSession?.fileId, currentSession?.pathId, pathSans, playerColor, reviewStats, trainingState]);
  const canAddToReview =
    !!currentSession?.fileId &&
    !!currentSession?.pathId &&
    currentSession.origin !== 'review' &&
    !lineActivated;
  const highlightAddToReview =
    canAddToReview &&
    (result?.category === 'perfect' || result?.category === 'corrected');

  const showFullLine = () => {
    markContinuationRevealed();
    const ply = theoryExit?.kind === 'player-deviation' ? theoryExit.ply : history.length;
    const fullLine = pathSans?.length
      ? pathSans.slice()
      : [
          ...history.slice(0, ply),
          ...(theoryExit?.analysis?.continuation.map((move) => move.san) ?? []),
        ];
    const remaining = fullLine.slice(ply);
    setLineSeekPly(ply);
    setExpectedHint({
      level: 'reveal-line',
      label: '',
      comment: null,
      remainingSans: remaining.map((san) => formatSanForDisplay(san, chessNotation)),
      lineSans: fullLine.slice(),
      expectedPlyIndex: ply,
    });
  };

  const onSeekRevealedPly = useCallback((ply: number) => {
    // Display-only seek — never mutates repertoire / stats / attempt counters.
    setLineSeekPly(Math.max(0, ply));
  }, []);

  const viewCourse = () => {
    const session = getEphemeralOpeningSession();
    if (!session) return;
    const focusPly =
      theoryExit?.kind === 'player-deviation' ? theoryExit.ply : history.length;
    // Course shows the full annotated line → count as continuation reveal.
    markContinuationRevealed();
    const attemptId =
      session.resumeAttemptId ??
      peekParkedOpeningExerciseAttempt()?.attemptId ??
      `play-${session.pathId}-${Date.now()}`;
    setEphemeralOpeningSession({
      ...session,
      resumeAttemptId: attemptId,
      focusPly,
      focusNodeId: session.focusNodeId ?? null,
    });
    parkOpeningExerciseAttempt({
      scoreEpisodeId,
      attemptId,
      mode: 'play',
      origin: session.origin,
      fileId: session.fileId,
      folderId: session.folderId,
      pathId: session.pathId,
      pathSans: session.pathSans.slice(),
      playedSans: history.slice(),
      focusPly,
      nodeId: session.focusNodeId ?? null,
      side: session.side,
      attemptPersisted: false,
      hintsUsed: reviewStats.hintsUsed,
      revealedMoveCount: Math.max(
        reviewStats.revealedMoveCount,
        reviewStats.revealedContinuation ? 1 : 0,
      ),
      fullSolutionRequested: true,
      errorPlies: reviewStats.errorPlies.slice(),
      errorProposedSans: { ...reviewStats.errorProposedSans },
      boardHidden: !boardVisible,
      courseConsulted: true,
      parkedAtMs: Date.now(),
    });
    router.push(
      buildViewCourseHref({
        fileId: session.fileId,
        folderId: session.folderId,
        pathId: session.pathId,
        nodeId: session.focusNodeId,
        ply: focusPly,
        returnTo: 'play',
      }) as Href,
    );
  };

  // After course visit: clear park on focus. Remount restores counters.
  useFocusEffect(
    useCallback(() => {
      const parked = peekParkedOpeningExerciseAttempt();
      if (!parked || parked.mode !== 'play') return;
      const session = getEphemeralOpeningSession();
      if (!session || session.pathId !== parked.pathId) return;
      const needsRestore =
        reviewStats.hintsUsed === 0 &&
        reviewStats.revealedMoveCount === 0 &&
        !reviewStats.revealedContinuation &&
        (parked.courseConsulted ||
          parked.hintsUsed > 0 ||
          parked.revealedMoveCount > 0 ||
          (parked.errorPlies?.length ?? 0) > 0);
      const taken = takeParkedOpeningExerciseAttempt(parked.pathId);
      if (!taken) return;
      if (needsRestore) {
        restoreReviewAttempt({
          revealedContinuation:
            taken.fullSolutionRequested || taken.courseConsulted,
          hintPlies:
            taken.hintsUsed > 0
              ? Array.from({ length: taken.hintsUsed }, () => taken.focusPly)
              : [],
          revealedPlies:
            taken.revealedMoveCount > 0
              ? Array.from({ length: taken.revealedMoveCount }, () => taken.focusPly)
              : [],
          errorPlies: taken.errorPlies ?? [],
          errorProposedSans: taken.errorProposedSans ?? {},
          wrongAttemptsByPly: Object.fromEntries(
            (taken.errorPlies ?? []).map((ply) => [ply, 1]),
          ),
        });
      } else if (taken.courseConsulted || taken.fullSolutionRequested) {
        markContinuationRevealed();
      }
      setEphemeralOpeningSession({
        ...session,
        resumeAttemptId: taken.attemptId,
        focusPly: taken.focusPly,
      });
    }, [
      markContinuationRevealed,
      restoreReviewAttempt,
      reviewStats.hintsUsed,
      reviewStats.revealedContinuation,
      reviewStats.revealedMoveCount,
    ]),
  );

  const commitTypedMove = useCallback(
    (raw: string, source: 'text' | 'voice' = 'text'): boolean => {
      const trimmed = raw.trim();
      if (!trimmed || !canAct) return false;
      applyRef.current(trimmed, source);
      return true;
    },
    [canAct],
  );

  const onKeypadAutoSubmit = useCallback(
    (raw: string) => {
      const played = commitTypedMove(raw, 'text');
      if (played) setDraftMove('');
    },
    [commitTypedMove],
  );

  const toggleInputMode = useCallback(() => {
    void setChessInputMode(inputMode === 'classic' ? 'keypad' : 'classic');
  }, [inputMode, setChessInputMode]);

  const goHome = useCallback(() => {
    goBack();
  }, [goBack]);
  const leaveOpeningSession = useCallback(() => {
    goBack();
  }, [goBack]);
  const onBack = useActiveSessionBack({
    sessionActive: ready && history.length > 0 && !isGameOver,
    kind: 'exercice',
    activityId: sessionId,
    onLeave: leaveOpeningSession,
    onNavigateBack: () => {
      if (history.length > 0) {
        void leaveAfterEndingActivity(sessionId, leaveOpeningSession);
        return;
      }
      goHome();
    },
    captureHardwareBack: true,
  });

  if (loadError) {
    return (
      <View style={[styles.root, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader
          onBack={() => goBack()}
          title={t('openings.repertoire')}
        />
        <Text style={[styles.errorText, { color: colors.destructive }]}>{loadError}</Text>
      </View>
    );
  }

  if (!ready) {
    return (
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingTop: contentTop,
          },
        ]}
      >
        <BackButton
          onPress={() => goBack()}
        />
        <View style={styles.loadingBody}>
          <ActivityIndicator color={colors.primary} />
          <Text style={{ color: colors.mutedForeground, marginTop: 12, fontFamily: 'Inter_400Regular' }}>
            {t('openings.loadingRepertoire')}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <>
      <ChessScreenScaffold
        onBack={onBack}
        title={headerTitle}
        subtitle={headerSubtitle}
        showSound
        gap={DesignTokens.chessScreen.sectionGap}
        trailing={
          !boardVisible ? (
            <View
              style={styles.sideIndicator}
              accessibilityLabel={
                playerColor === 'w' ? t('common.whites') : t('common.blacks')
              }
              testID="opening-side-indicator"
            >
              <Image
                source={BrandAssets.logoMark}
                style={styles.sideIndicatorMark}
                resizeMode="contain"
              />
              <Text
                style={[
                  styles.sideIndicatorLetter,
                  { color: playerColor === 'w' ? '#F5F5F5' : '#1A1A1A' },
                ]}
              >
                {playerColor === 'w' ? 'B' : 'N'}
              </Text>
            </View>
          ) : null
        }
        testID="opening-game-scroll"
      >
        {!deciding && (
          <GameActionRow
            onRepeat={repeatLast}
            onUndo={undoMove}
            onSummarize={summarizeGame}
            onNewGame={() => {
              if (history.length > 0) {
                confirmLeaveToHub('opening-play', sessionId, () => {
                  router.replace('/openings' as Href);
                });
                return;
              }
              newGame();
            }}
            leaveMode={history.length > 0 ? 'quit-training' : 'new'}
          />
        )}

        <OpeningVariationLabel label={openingLabel} />
        {variantSwitchBanner ? (
          <Text
            testID="opening-variant-switch-banner"
            onPress={clearVariantSwitchBanner}
            style={{
              color: colors.primary,
              fontFamily: 'Inter_400Regular',
              fontSize: 13,
              lineHeight: 18,
              marginHorizontal: 16,
              marginBottom: 8,
            }}
          >
            {variantSwitchBanner}
          </Text>
        ) : null}

        <View style={styles.statusRow} testID="opening-status-row">
          <View style={styles.statusGrow}>
            <GameStatusCard
              status={statusText}
              heardText={heardText}
              isGameOver={isGameOver}
              isOpponentThinking={turnFlags.isOpponentThinking}
              thinkingLabel={
                trainingState === 'playingTheory'
                  ? t('openings.repertoireThinking')
                  : t('game.opponentThinking')
              }
              composeText={keypadActive && !deciding ? draftMove : null}
              compact
              onRetryOpponent={retryOpponentMove}
              testID="opening-coup-banner"
            />
          </View>
          <View style={styles.boardToggles}>
            <BoardCoordinatesToggle
              visible={showCoordinates}
              onToggle={() => {
                void toggleCoordinates();
              }}
            />
            <BoardVisibilityToggle
              visible={boardVisible}
              onToggle={() => setBoardVisible((v) => !v)}
            />
          </View>
        </View>

        <ChessBoardSection boardSize={boardSize} testID="opening-board-block">
          {boardVisible ? (
            <ChessBoard
              board={presentationBoard}
              lastMove={presentationLastMove}
              isFlipped={playerColor === 'b'}
              selectedSquare={presentationFen ? null : touchSelected}
              legalDots={presentationFen ? [] : legalDests}
              onSquarePress={presentationFen ? () => undefined : onSquarePress}
              showCoordinates={showCoordinates}
              sizeMode="wide"
              size={boardSize}
              squareColors={assistArrow?.kind === 'hint' ? { [assistArrow.from]: colors.primary } : undefined}
              arrows={
                assistArrow?.kind === 'reveal-move' &&
                (lineSeekPly == null ||
                  lineSeekPly === (expectedHint?.expectedPlyIndex ?? lineSeekPly))
                  ? [
                      {
                        from: assistArrow.from,
                        to: assistArrow.to,
                        color: colors.primary,
                      },
                    ]
                  : []
              }
            />
          ) : (
            <HiddenBoardPlaceholder
              onReveal={() => setBoardVisible(true)}
              sizeMode="wide"
              size={boardSize}
            />
          )}
        </ChessBoardSection>

        {expectedHint ? (
          <View testID="opening-expected-hint">
            <ExpectedMoveAssistBlock
              level={expectedHint.level}
              moveLabel={expectedHint.label || null}
              hintCue={expectedHint.cue}
              comment={
                expectedHint.level === 'reveal-line' && seekComment
                  ? seekComment
                  : expectedHint.comment
              }
              remainingSans={expectedHint.remainingSans}
              lineSans={expectedHint.lineSans}
              expectedPlyIndex={expectedHint.expectedPlyIndex ?? 0}
              seekPly={lineSeekPly ?? expectedHint.expectedPlyIndex ?? 0}
              onSeekPly={
                expectedHint.level === 'reveal-line' ? onSeekRevealedPly : undefined
              }
              highlightIndex={0}
            />
          </View>
        ) : null}
        {result ? <OpeningExerciseResult category={result.category} testID="play-end-result" /> : null}
        {(trainingState === 'lineComplete' || trainingState === 'outOfTheory') && <RevisionScoreBilan episodeId={scoreEpisodeId} line={scoreLineRef ?? currentSession} />}
        {finalLineComment ? (
          <FinalLineCommentCard comment={finalLineComment} />
        ) : null}
        {trainingState === 'playingTheory' ? (
          <OpeningExerciseEndActions
            testID="theory-mid-assist-actions"
            primaryId={null}
            leading={[
              'hint',
              'precise-hint',
              'reveal-move',
              ...(expectedHint?.level === 'reveal-line' ? ['view-course' as const] : []),
            ]}
            actions={buildAssistanceActions({ boardVisible, canRevealLine }).filter(({ id }) =>
              id !== 'undo-think-again' && (id !== 'view-course' || !!currentSession))}
            onAction={(id) => {
              if (id === 'hint') {
                const hint = hintExpectedMove();
                if (hint) {
                  setExpectedHint({
                    level: 'hint',
                    label: hint.label,
                    cue: hint.cue,
                    comment: hint.comment,
                  });
                }
                return;
              }
              if (id === 'precise-hint') {
                const precise = showPreciseHint();
                if (precise) {
                  setExpectedHint({
                    level: 'hint',
                    label: precise.label,
                    cue: precise.cue,
                    comment: precise.comment,
                  });
                }
                return;
              }
              if (id === 'reveal-move') {
                const revealed = showExpectedMove();
                if (revealed) {
                  setExpectedHint({
                    level: 'reveal-move',
                    label: revealed.label,
                    comment: revealed.comment,
                  });
                }
                return;
              }
              if (id === 'reveal-line') showFullLine();
              if (id === 'view-course') viewCourse();
            }}
          />
        ) : null}

        <TheoryDecisionPanel
          trainingState={trainingState}
          canRevealLine={canRevealLine}
          onAnnotate={currentSession?.fileId && trainingState === 'outOfTheory' ? () => {
            router.push(`/openings/annotate?fileId=${encodeURIComponent(currentSession.fileId)}` as Href);
          } : undefined}
          courseProminent={expectedHint?.level === 'reveal-line'}
          hasCourse={!!currentSession}
          hasOtherVariant={hasOtherVariant}
          onOtherVariant={hasOtherVariant ? nextLine : undefined}
          onOtherOpenings={() => {
            leaveEphemeralOpeningExercise();
            router.navigate('/openings/review' as Href);
          }}
          engineSettings={
            <StrengthBandSlider
              bandId={strengthBandId}
              onBandIdChange={setStrengthBandId}
              testID="opening-session-strength"
            />
          }
          launchContext={
            getEphemeralOpeningSession()?.origin === 'study'
              ? 'study'
              : getEphemeralOpeningSession()?.origin === 'review'
                ? 'review'
                : 'unknown'
          }
          canAddToReview={canAddToReview}
          highlightAddToReview={highlightAddToReview}
          onAddToReview={() => {
            const session = getEphemeralOpeningSession();
            if (!session?.fileId || !session.pathId) return;
            void (async () => {
              try {
                await repertoireService.setReviewLineActivated(
                  session.fileId,
                  session.pathId,
                  true,
                );
                setActivationTick((n) => n + 1);
                presentAppDialog({
                  title: t('openings.activatedInReview'),
                  message: t('openings.addToReview'),
                  variant: 'info',
                  confirmLabel: t('common.confirm'),
                });
              } catch (err) {
                presentAppDialog({
                  title: t('openings.addToReview'),
                  message:
                    err instanceof Error ? err.message : t('cloud.errorLocalStorage'),
                  variant: 'info',
                  confirmLabel: t('common.confirm'),
                });
              }
            })();
          }}
          onLearnAnother={() => {
            if (trainingState === 'lineComplete') {
              nextLine();
              return;
            }
            nextLine();
          }}
          onReturnToFolder={() => {
            const session = getEphemeralOpeningSession();
            const folderId = session?.folderId;
            leaveEphemeralOpeningExercise();
            if (folderId) {
              router.replace(`/openings/${encodeURIComponent(folderId)}` as Href);
              return;
            }
            goBack();
          }}
          onRestartLine={() => {
            if (history.length > 0) {
              confirmDiscardActivity('cours', () => restartLine());
              return;
            }
            restartLine();
          }}
          onNextLine={() => {
            if (trainingState === 'lineComplete') {
              nextLine();
              return;
            }
            if (history.length > 0) {
              confirmDiscardActivity('cours', () => nextLine());
              return;
            }
            nextLine();
          }}
          onContinueVsEngine={continueVsEngine}
          onUndoThinkAgain={undoAndThinkAgain}
          onHint={() => {
            const hint = hintExpectedMove();
            if (hint) {
              setExpectedHint({
                level: 'hint',
                label: hint.label,
                cue: hint.cue,
                comment: hint.comment,
              });
            }
          }}
          onShowExpected={() => {
            const revealed = showExpectedMove();
            if (revealed) {
              setExpectedHint({
                level: 'reveal-move',
                label: revealed.label,
                comment: revealed.comment,
              });
            }
          }}
          onShowFullLine={showFullLine}
          onShowFinalComment={undefined}
          onAnalyzeGame={async () => {
            const pgn = exportPgn();
            const session = getEphemeralOpeningSession();
            if (session && trainingState !== 'lineComplete') {
              const attemptId =
                session.resumeAttemptId ??
                peekParkedOpeningExerciseAttempt()?.attemptId ??
                `play-${session.pathId}-${Date.now()}`;
              setEphemeralOpeningSession({
                ...session,
                resumeAttemptId: attemptId,
                focusPly: history.length,
              });
              parkOpeningExerciseAttempt({
                scoreEpisodeId,
                attemptId,
                mode: 'play',
                origin: session.origin,
                fileId: session.fileId,
                folderId: session.folderId,
                pathId: session.pathId,
                pathSans: session.pathSans.slice(),
                playedSans: history.slice(),
                focusPly: history.length,
                side: session.side,
                attemptPersisted: false,
                hintsUsed: reviewStats.hintsUsed,
                revealedMoveCount: reviewStats.revealedMoveCount,
                fullSolutionRequested:
                  reviewStats.revealedContinuation ||
                  reviewStats.revealedMoveCount > 0,
                errorPlies: reviewStats.errorPlies.slice(),
                errorProposedSans: { ...reviewStats.errorProposedSans },
                boardHidden: !boardVisible,
                courseConsulted: false,
                parkedAtMs: Date.now(),
                extras: { fromAnalyzer: true },
              });
            } else {
              leaveEphemeralOpeningExercise();
            }
            const opened = await openPgnInAnalyzer({
              pgnText: pgn,
              fileName: 'ouverture.pgn',
              displayName: openingLabel || repertoireName || 'Ouverture',
              flipped: playerColor === 'b',
              tab: 'analysis',
              source: 'live',
            });
            if (!opened) return;
            router.push(opened.href);
          }}
          onViewCourse={currentSession ? viewCourse : undefined}
          onStudyOpening={() => {
            const session = getEphemeralOpeningSession();
            const id = session?.fileId;
            leaveEphemeralOpeningExercise();
            if (id) {
              router.push(`/openings/study?fileId=${encodeURIComponent(id)}` as Href);
            } else {
              goBack();
            }
          }}
          onReturnToCourse={() => {
            const session = getEphemeralOpeningSession();
            if (!session) {
              goBack();
              return;
            }
            router.push(
              `/openings/study?fileId=${encodeURIComponent(session.fileId)}&from=exercise` as Href,
            );
          }}
          onViewLineProgress={() => {
            const session = getEphemeralOpeningSession();
            const id = session?.fileId;
            const pathId = session?.pathId;
            if (!id || !pathId) return;
            leaveEphemeralOpeningExercise();
            router.push(
              `/openings/stats-line?fileId=${encodeURIComponent(id)}&pathId=${encodeURIComponent(pathId)}&from=play` as Href,
            );
          }}
          onFinishReview={() => {
            leaveEphemeralOpeningExercise();
            goBack();
          }}
        />

        {!deciding && (
          <>
            {keypadActive ? (
              <ChessMoveKeypad
                value={draftMove}
                onChangeText={setDraftMove}
                onSubmit={onKeypadAutoSubmit}
                autoSubmit
                fen={keypadFen}
                compact
                enabled={canAct}
                testID="opening-move-keypad"
              />
            ) : null}

            <View style={styles.commandRow} testID="opening-command-row">
              <GameMicButton
                showRecognized={showRecognized}
                isListening={isListening}
                micActive={micActive}
                micMessage={micStatus.message}
                onToggle={toggleMic}
                testID="opening-mic"
                variant="compact"
              />
              <ChessKeyboardToggle
                active={keypadActive}
                onToggle={toggleInputMode}
                variant="classic"
                testID="opening-input-mode-toggle"
              />
            </View>
          </>
        )}

        <GameMoveHistoryCard
          moveRows={moveRows}
          opening={openingIdentity}
          emptyMessage={t('openings.followsRepertoire')}
          onExportPress={() => {
            setExportedText(exportPgn());
            setExportOpen(true);
          }}
          exportMode="icon"
        />
      </ChessScreenScaffold>

      <GameExportPgnModal
        visible={exportOpen}
        body={`Inclut les coups, le résultat, ta couleur, le répertoire${
          theoryExit ? ' et le commentaire de sortie de théorie' : ''
        }. Analyse ouvre la partie dans le Lecteur + Analyseur.`}
        exportedText={exportedText}
        exportPgn={exportPgn}
        downloadPgn={downloadPgn}
        onClose={() => setExportOpen(false)}
        onOpenInAnalyzer={async () => {
          const opened = await openPgnInAnalyzer({
            pgnText: exportedText || exportPgn(),
            fileName: 'ouverture.pgn',
            displayName: openingLabel || repertoireName || 'Ouverture',
            flipped: playerColor === 'b',
            tab: 'analysis',
            source: 'live',
          });
          if (!opened) return;
          leaveEphemeralOpeningExercise();
          router.push(opened.href);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexGrow: 1, paddingHorizontal: DesignTokens.chessScreen.paddingHorizontal, gap: DesignTokens.chessScreen.sectionGap },
  loadingBody: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusGrow: { flex: 1, minWidth: 0 },
  boardToggles: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  commandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.sm,
  },
  sideIndicator: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sideIndicatorMark: {
    ...StyleSheet.absoluteFillObject,
    width: 32,
    height: 32,
    opacity: 0.9,
  },
  sideIndicatorLetter: {
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightBold,
    textShadowColor: 'rgba(0,0,0,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  errorText: { marginTop: 24, fontFamily: 'Inter_500Medium', fontSize: 14, paddingHorizontal: 8 },
  expectedHint: { gap: 8 },
  pgnCommentBox: { gap: 4 },
  pgnCommentHeading: {
    fontSize: 12,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  pgnCommentBody: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: 'Inter_400Regular',
  },
});

