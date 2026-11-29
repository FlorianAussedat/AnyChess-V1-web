import { useSmartBack } from '@/lib/navigation/useSmartBack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useCancelSpeechOnLeave } from '@/hooks/useCancelSpeechOnLeave';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import {
  useBoardTouchSelection,
  useMoveEventFeedback,
} from '@/hooks/useGameScreenInteraction';
import { ChessBoard } from '@/components/ChessBoard';
import { HiddenBoardPlaceholder } from '@/components/HiddenBoardPlaceholder';
import { BoardCoordinatesToggle } from '@/components/BoardCoordinatesToggle';
import { BoardVisibilityToggle } from '@/components/BoardVisibilityToggle';
import { BoardCampPicker } from '@/components/game/BoardCampPicker';
import { ChessBoardSection } from '@/components/game/ChessBoardSection';
import { ChessKeyboardToggle } from '@/components/game/ChessKeyboardToggle';
import { ChessMoveKeypad } from '@/components/game/ChessMoveKeypad';
import { ChessScreenScaffold } from '@/components/game/ChessScreenScaffold';
import { GameActionRow } from '@/components/game/GameActionRow';
import { GameStatusCard } from '@/components/game/GameStatusCard';
import { GameMicButton } from '@/components/game/GameMicButton';
import { GameMoveHistoryCard } from '@/components/game/GameMoveHistoryCard';
import { GameExportPgnModal } from '@/components/game/GameExportPgnModal';
import { StrengthBandSlider } from '@/components/ui/StrengthBandSlider';
import { TimeControlPicker } from '@/components/classic/TimeControlPicker';
import { AssistanceToggles } from '@/components/classic/AssistanceToggles';
import { PlayerClockBadge } from '@/components/classic/PlayerClockBadge';
import { EvalBalanceBar } from '@/components/analysis/EvalBalanceBar';
import { useGame, type ClassicPlaySnapshot } from '@/contexts/GameContext';
import { confirmAbandonGame, endActivity } from '@/lib/activitySessions';
import { useActiveSessionBack } from '@/hooks/useActiveSessionBack';
import { usePersistedActivity } from '@/hooks/usePersistedActivity';
import type { PlayerColor, SideChoice } from '@/lib/game/types';
import { beginGameFromCampChoice, pairMoveHistory, resolveSideChoice } from '@/lib/game';
import {
  computeBoardSize,
  fitBoardSizeToViewport,
} from '@/lib/game/boardSize';
import { openPgnInAnalyzer } from '@/lib/gameLibrary';
import { useSpeechInput } from '@/services/SpeechRecognitionService';
import { useOpeningIdentity } from '@/hooks/useOpeningIdentity';
import { BrandAssets } from '@/constants/BrandAssets';
import { DesignTokens } from '@/constants/designTokens';
import {
  DEFAULT_STRENGTH_BAND_ID,
  getStrengthBand,
} from '@/lib/difficulty/StockfishStrengthBands';
import { useChessInputMode } from '@/hooks/useChessInputMode';
import { fenFromSanHistory } from '@/lib/moveInput/keypadPromotion';
import { preferencesStore } from '@/lib/preferences';
import {
  DEFAULT_CLASSIC_TIME_CONTROL_ID,
  type ClassicTimeControlId,
} from '@/lib/classic/timeControls';
import { useClassicPlayAids } from '@/hooks/useClassicPlayAids';
import { useColors } from '@/hooks/useColors';
import { prepareBundledDictation } from '@/lib/speech/offlineModelSession';
import { activeDictationLanguage } from '@/lib/speech/voskModels';

/** Classic input UI: voice/board (classic) vs chess keypad. */
export type ClassicInputMode = 'classic' | 'keypad';

/**
 * Vertical chrome reserved outside the board when fitting to the viewport
 * (header, actions, status, talk row, history peek, gaps, safe areas, nav).
 */
const CLASSIC_BOARD_RESERVED_CHROME = 340;

function preferredStrengthBandId(fallback: string): string {
  return (
    preferencesStore.getPreferences().stockfishStrengthBandId ||
    fallback ||
    DEFAULT_STRENGTH_BAND_ID
  );
}

export function ClassicGameScreen() {
  const { contentTop, contentBottom } = useAppSafeInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const router = useRouter();
  const goBack = useSmartBack();
  const { showCoordinates, toggleCoordinates } = useBoardCoordinates();
  const { chessNotation } = usePreferences();
  const { t } = useTranslation();
  useCancelSpeechOnLeave('/classic');

  const boardSize = useMemo(() => {
    const wide = computeBoardSize(windowWidth, 'wide');
    return fitBoardSizeToViewport(
      wide,
      windowHeight,
      CLASSIC_BOARD_RESERVED_CHROME + contentTop + contentBottom,
    );
  }, [windowWidth, windowHeight, contentTop, contentBottom]);

  const colors = useColors();
  const {
    board,
    history,
    status,
    heardText,
    lastMove,
    isGameOver,
    waitingForUser,
    isOpponentThinking,
    playerColor,
    moveEvent,
    isSpeaking,
    strengthBandId,
    setStrengthBandId,
    sessionConfig,
    configureSession,
    clocksEnabled,
    clockRemainingMs,
    clockActive,
    applyUserMove,
    movePieceBySquare,
    getLegalDestinations,
    newGame,
    changeColor,
    repeatLast,
    summarizeGame,
    undoMove,
    retryOpponentMove,
    exportPgn,
    downloadPgn,
    exportPlaySnapshot,
    hydratePlaySnapshot,
    returnToCampSetup,
  } = useGame();

  const params = useLocalSearchParams<{ sessionId?: string }>();
  const resumeSessionId =
    typeof params.sessionId === 'string' ? params.sessionId : undefined;

  const openingIdentity = useOpeningIdentity(history);
  const applyRef = useRef(applyUserMove);
  useEffect(() => {
    applyRef.current = applyUserMove;
  }, [applyUserMove]);

  const canAct = waitingForUser && !isOpponentThinking && !isGameOver;
  const [campLocked, setCampLocked] = useState(false);
  const [pendingSide, setPendingSide] = useState<SideChoice>('w');
  const [setupBandId, setSetupBandId] = useState(() =>
    preferredStrengthBandId(strengthBandId || DEFAULT_STRENGTH_BAND_ID),
  );
  const [setupTimeControlId, setSetupTimeControlId] = useState<ClassicTimeControlId>(
    () =>
      preferencesStore.getPreferences().classicTimeControlId ||
      DEFAULT_CLASSIC_TIME_CONTROL_ID,
  );
  const [setupLiveAnalysis, setSetupLiveAnalysis] = useState(
    () => Boolean(preferencesStore.getPreferences().classicLiveAnalysis),
  );
  const [setupBestMoveArrow, setSetupBestMoveArrow] = useState(
    () => Boolean(preferencesStore.getPreferences().classicBestMoveArrow),
  );
  const [boardVisible, setBoardVisible] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportedText, setExportedText] = useState('');
  const [draftMove, setDraftMove] = useState('');
  const prevGameOver = useRef(false);

  type ClassicActivityPayload = {
    play: ClassicPlaySnapshot;
    campLocked: boolean;
    pendingSide: SideChoice;
    setupBandId: string;
    boardVisible: boolean;
  };

  const activeBand = getStrengthBand(setupBandId);
  const campLabel = playerColor === 'w' ? t('common.whites') : t('common.blacks');
  const contextLine = campLocked
    ? `${campLabel} · adversaire ${activeBand.label}`
    : t('game.configure');

  const { sessionId } = usePersistedActivity<ClassicActivityPayload>({
    kind: 'classic',
    modeId: 'classic',
    resumeSessionId,
    title: t('modes.classic.title'),
    summary: contextLine,
    routeFor: (id) => `/classic?sessionId=${encodeURIComponent(id)}`,
    enabled: campLocked,
    revision: `${history.join(',')}|${playerColor}|${campLocked}|${boardVisible}|${setupBandId}`,
    capture: () => ({
      play: exportPlaySnapshot(),
      campLocked,
      pendingSide,
      setupBandId,
      boardVisible,
    }),
    apply: (payload) => {
      hydratePlaySnapshot(payload.play);
      setCampLocked(payload.campLocked);
      setPendingSide(payload.pendingSide);
      setSetupBandId(payload.setupBandId);
      setBoardVisible(payload.boardVisible);
    },
  });

  useEffect(() => {
    if (isGameOver && !prevGameOver.current && campLocked) {
      setExportedText(exportPgn());
      setExportOpen(true);
    }
    prevGameOver.current = isGameOver;
  }, [isGameOver, campLocked, exportPgn]);
  /** Single source of truth for Classic vs Keypad input UI — persisted preference. */
  const { inputMode, setChessInputMode, keypadActive } = useChessInputMode();

  // Clear in-progress compose when piece-letter system changes (FR C… ↔ EN N…).
  useEffect(() => {
    setDraftMove('');
  }, [chessNotation]);

  const keypadFen = useMemo(() => fenFromSanHistory(history), [history]);
  const {
    evalValue: aidEval,
    evalDepth: aidDepth,
    evalLoading: aidEvalLoading,
    arrow: aidArrow,
  } = useClassicPlayAids({
    enabledEval: campLocked && sessionConfig.liveAnalysis,
    enabledArrow: campLocked && sessionConfig.bestMoveArrow,
    fen: keypadFen,
    waitingForUser: waitingForUser && !isOpponentThinking,
    isGameOver,
  });

  const {
    micActive,
    isListening,
    status: micStatus,
    toggleMic,
  } = useSpeechInput({
    isSpeaking,
    forceOff: isGameOver || !campLocked,
    positionFen: keypadFen,
    onTranscript: (text) => {
      applyRef.current(text);
    },
  });

  const { showRecognized } = useMoveEventFeedback(moveEvent);
  const { touchSelected, legalDests, onSquarePress } = useBoardTouchSelection({
    canAct: canAct && campLocked,
    getLegalDestinations,
    movePieceBySquare,
  });

  const onPickSetupBand = useCallback(
    (id: string) => {
      if (campLocked) return;
      setSetupBandId(id);
      setStrengthBandId(id);
    },
    [campLocked, setStrengthBandId],
  );

  const applySide = useCallback(
    (color: PlayerColor) => {
      if (color === playerColor) newGame();
      else changeColor(color);
    },
    [playerColor, newGame, changeColor],
  );

  const onPickSide = useCallback(
    (side: SideChoice) => {
      if (campLocked) return;
      const result = beginGameFromCampChoice(side);
      setPendingSide(side);
      setStrengthBandId(setupBandId);

      const startSession = () => {
        configureSession({
          timeControlId: setupTimeControlId,
          liveAnalysis: setupLiveAnalysis,
          bestMoveArrow: setupBestMoveArrow,
        });
        void preferencesStore.update({
          classicTimeControlId: setupTimeControlId,
          classicLiveAnalysis: setupLiveAnalysis,
          classicBestMoveArrow: setupBestMoveArrow,
          stockfishStrengthBandId: setupBandId,
        });
        applySide(result.playerColor);
        setCampLocked(true);
      };

      // Timed + voice: warm Vosk before the clock starts (no mic permission yet).
      if (setupTimeControlId !== 'unlimited' && inputMode === 'classic') {
        const lang = activeDictationLanguage(preferencesStore.getPreferences());
        void prepareBundledDictation(lang).finally(startSession);
        return;
      }
      startSession();
    },
    [
      campLocked,
      setupBandId,
      setupTimeControlId,
      setupLiveAnalysis,
      setupBestMoveArrow,
      setStrengthBandId,
      configureSession,
      applySide,
      inputMode,
    ],
  );

  const resetCurrentGame = useCallback(() => {
    setStrengthBandId(setupBandId);
    setDraftMove('');
    if (pendingSide === 'random') applySide(resolveSideChoice('random'));
    else if (pendingSide !== playerColor) changeColor(pendingSide);
    else newGame();
  }, [setupBandId, setStrengthBandId, pendingSide, playerColor, applySide, changeColor, newGame]);

  const onNewGamePress = useCallback(() => {
    if (campLocked) {
      confirmAbandonGame(() => {
        void endActivity(sessionId);
        setCampLocked(false);
        setDraftMove('');
        returnToCampSetup();
      });
      return;
    }
    resetCurrentGame();
  }, [campLocked, sessionId, returnToCampSetup, resetCurrentGame]);

  const moveRows = pairMoveHistory(history);

  const commitTypedMove = useCallback(
    (raw: string, source: 'text' | 'voice' = 'text'): boolean => {
      const trimmed = raw.trim();
      if (!trimmed || !canAct) return false;
      return applyRef.current(trimmed, source);
    },
    [canAct],
  );

  const onKeypadAutoSubmit = useCallback(
    (raw: string) => {
      const played = commitTypedMove(raw, 'text');
      if (played) setDraftMove('');
      // Invalid: keep buffer so the user can backspace/correct.
    },
    [commitTypedMove],
  );

  const toggleInputMode = useCallback(() => {
    void setChessInputMode(inputMode === 'classic' ? 'keypad' : 'classic');
  }, [inputMode, setChessInputMode]);

  const goHome = useCallback(() => {
    goBack();
  }, [goBack]);
  const leaveClassicSession = useCallback(() => {
    void endActivity(sessionId).then(goHome);
  }, [sessionId, goHome]);
  const onBack = useActiveSessionBack({
    sessionActive: campLocked && !isGameOver,
    kind: 'partie',
    activityId: sessionId,
    onLeave: goHome,
    onNavigateBack: campLocked ? leaveClassicSession : goHome,
    captureHardwareBack: true,
  });

  return (
    <>
      <ChessScreenScaffold
        onBack={onBack}
        title={t('modes.classic.title')}
        subtitle={contextLine}
        showSound
        trailing={
          campLocked && !boardVisible ? (
            <View
              style={styles.sideIndicator}
              accessibilityLabel={
                playerColor === 'w' ? t('common.whites') : t('common.blacks')
              }
              testID="classic-side-indicator"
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
        testID="classic-game-scroll"
      >
        {!campLocked ? (
          <View style={styles.setupBlock}>
            <StrengthBandSlider bandId={setupBandId} onBandIdChange={onPickSetupBand} />
            <TimeControlPicker
              value={setupTimeControlId}
              onChange={setSetupTimeControlId}
            />
            <AssistanceToggles
              liveAnalysis={setupLiveAnalysis}
              bestMoveArrow={setupBestMoveArrow}
              onLiveAnalysisChange={setSetupLiveAnalysis}
              onBestMoveArrowChange={setSetupBestMoveArrow}
            />
            <BoardCampPicker onSelect={onPickSide} sizeMode="wide" />
          </View>
        ) : (
          <>
            <GameActionRow
              onRepeat={repeatLast}
              onUndo={undoMove}
              onSummarize={summarizeGame}
              onNewGame={onNewGamePress}
              abandonActive={campLocked}
            />

            {/* Status + board toggles (Canva: same row, above the board). */}
            <View style={styles.statusRow} testID="classic-status-row">
              <View style={styles.statusGrow}>
                <GameStatusCard
                  status={status}
                  heardText={heardText}
                  isGameOver={isGameOver}
                  isOpponentThinking={isOpponentThinking}
                  thinkingLabel={t('game.opponentThinking')}
                  composeText={keypadActive ? draftMove : null}
                  compact
                  onRetryOpponent={retryOpponentMove}
                  testID="classic-coup-banner"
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

            {sessionConfig.liveAnalysis ? (
              <EvalBalanceBar
                value={aidEval}
                depth={aidDepth}
                loading={aidEvalLoading}
                testID="classic-live-eval"
              />
            ) : null}

            {clocksEnabled ? (
              <View style={styles.clockRow} testID="classic-clock-opponent">
                <Text style={[styles.clockLabel, { color: colors.mutedForeground }]}>
                  {t('classic.opponent')}
                </Text>
                <PlayerClockBadge
                  remainingMs={
                    clockRemainingMs[playerColor === 'w' ? 'b' : 'w']
                  }
                  active={clockActive === (playerColor === 'w' ? 'b' : 'w')}
                  testID="classic-clock-top"
                />
              </View>
            ) : null}

            <ChessBoardSection boardSize={boardSize} testID="classic-board-block">
              {boardVisible ? (
                <ChessBoard
                  board={board}
                  lastMove={lastMove}
                  isFlipped={playerColor === 'b'}
                  selectedSquare={touchSelected}
                  legalDots={legalDests}
                  onSquarePress={onSquarePress}
                  showCoordinates={showCoordinates}
                  sizeMode="wide"
                  size={boardSize}
                  arrows={aidArrow ? [aidArrow] : undefined}
                />
              ) : (
                <HiddenBoardPlaceholder
                  onReveal={() => setBoardVisible(true)}
                  sizeMode="wide"
                  size={boardSize}
                />
              )}
            </ChessBoardSection>

            {clocksEnabled ? (
              <View style={styles.clockRow} testID="classic-clock-player">
                <Text style={[styles.clockLabel, { color: colors.mutedForeground }]}>
                  {playerColor === 'w' ? t('common.whites') : t('common.blacks')}
                </Text>
                <PlayerClockBadge
                  remainingMs={clockRemainingMs[playerColor]}
                  active={clockActive === playerColor}
                  testID="classic-clock-bottom"
                />
              </View>
            ) : null}

            {/*
              Keypad mode: BOARD → KEYPAD → TALK+TOGGLE → HISTORY
              Classic mode: BOARD → TALK+TOGGLE → HISTORY
              Board position stays stable; keypad inserts below it.
            */}
            {keypadActive ? (
              <ChessMoveKeypad
                value={draftMove}
                onChangeText={setDraftMove}
                onSubmit={onKeypadAutoSubmit}
                autoSubmit
                fen={keypadFen}
                compact
                enabled={canAct}
                testID="classic-move-keypad"
              />
            ) : null}

            <View style={styles.commandRow} testID="classic-command-row">
              <GameMicButton
                showRecognized={showRecognized}
                isListening={isListening}
                micActive={micActive}
                micMessage={micStatus.message}
                onToggle={toggleMic}
                testID="classic-mic"
                variant="compact"
              />
              <ChessKeyboardToggle
                active={keypadActive}
                onToggle={toggleInputMode}
                variant="classic"
                testID="classic-input-mode-toggle"
              />
            </View>

            <GameMoveHistoryCard
              moveRows={moveRows}
              opening={openingIdentity}
              emptyMessage={t('game.startsHere')}
              onExportPress={() => {
                setExportedText(exportPgn());
                setExportOpen(true);
              }}
              exportMode="icon"
            />
          </>
        )}
      </ChessScreenScaffold>

      <GameExportPgnModal
        visible={exportOpen}
        body={`Inclut les coups, le résultat, ta couleur, Stockfish${
          openingIdentity ? `, l’ouverture (${openingIdentity.name}) et le code ECO` : ''
        }. Analyse ouvre la partie dans le Lecteur + Analyseur.`}
        exportedText={exportedText}
        exportPgn={exportPgn}
        downloadPgn={downloadPgn}
        onClose={() => setExportOpen(false)}
        onOpenInAnalyzer={async () => {
          const opened = await openPgnInAnalyzer({
            pgnText: exportedText || exportPgn(),
            fileName: 'partie-classique.pgn',
            displayName: openingIdentity?.name || 'Partie classique',
            flipped: playerColor === 'b',
            tab: 'analysis',
            source: 'live',
          });
          if (!opened) return;
          router.push(opened.href);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  setupBlock: { gap: DesignTokens.spacing.md },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusGrow: { flex: 1, minWidth: 0 },
  boardToggles: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  clockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  clockLabel: {
    fontFamily: DesignTokens.typography.weightSemiBold,
    fontSize: 12,
  },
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
});
