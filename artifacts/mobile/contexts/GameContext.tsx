import { requestPgnExport } from '@/lib/files/presentChessExport';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import * as ReactNative from 'react-native';
import type { Move } from 'chess.js';
import { gameStateAnnouncement, verbalMove } from '@/lib/chessParser';
import type { ChessEngine } from '@/lib/engine';
import { createOpponentEngine, requestOpponentMove } from '@/lib/engines';
import {
  humanEloSearchLimit,
  uciPlayOptionsForTargetElo,
} from '@/lib/engines/stockfish/uci';
import {
  shouldEmitMoveRecognizedFeedback,
  type MoveInputSource,
} from '@/lib/moveInput/canonicalMove';
import {
  DEFAULT_STRENGTH_BAND_ID,
  eloForBand,
  getStrengthBand,
} from '@/lib/difficulty/StockfishStrengthBands';
import { speechService } from '@/services/SpeechService';
import {
  anyChessPgnFilename,
  exportGamePgn,
  resultFromGame,
} from '@/lib/pgn/PgnExporter';
import { identifyOpeningFromSans } from '@/lib/openings';
import {
  applyUserMoveInput,
  legalDestinationsForSquare,
  speakMoveHistorySummary,
  undoPlayerTurn,
  type BoardPiece,
  type LastMove,
  type MoveEvent,
  type PlayerColor,
} from '@/lib/game';
import { tMsg } from '@/lib/i18n';
import { OPPONENT_KICKOFF_DELAY_MS, useSharedPlayState } from '@/hooks/useSharedPlayState';
import { preferencesStore } from '@/lib/preferences';
import { chessFromSanHistory, lastMoveFromGame } from '@/lib/activitySessions';
import { ClassicClockSession } from '@/lib/classic/ClassicClockSession';
import type { ClockSnapshot } from '@/lib/classic/clockEngine';
import {
  DEFAULT_CLASSIC_TIME_CONTROL_ID,
  getClassicTimeControl,
  type ClassicTimeControlId,
} from '@/lib/classic/timeControls';
import { timeoutStatusKey } from '@/lib/classic/timeoutResult';

export type ClassicSessionConfig = {
  timeControlId: ClassicTimeControlId;
  liveAnalysis: boolean;
  bestMoveArrow: boolean;
};

export type ClassicPlaySnapshot = {
  history: string[];
  playerColor: PlayerColor;
  strengthBandId: string;
  status: string;
  /** Optional — absent on older saves. */
  timeControlId?: ClassicTimeControlId;
  clock?: ClockSnapshot | null;
  liveAnalysis?: boolean;
  bestMoveArrow?: boolean;
  endReason?: 'checkmate' | 'draw' | 'timeout' | 'resign' | 'unknown';
  result?: string;
};

export type { BoardPiece, LastMove, MoveEvent, PlayerColor };

interface GameContextValue {
  board: (BoardPiece | null)[][];
  history: string[];
  status: string;
  heardText: string;
  lastMove: LastMove | null;
  isGameOver: boolean;
  waitingForUser: boolean;
  isOpponentThinking: boolean;
  playerColor: PlayerColor;
  moveEvent: MoveEvent | null;
  isSpeaking: boolean;
  strengthBandId: string;
  setStrengthBandId: (id: string) => void;
  sessionConfig: ClassicSessionConfig;
  configureSession: (config: ClassicSessionConfig) => void;
  clocksEnabled: boolean;
  clockRemainingMs: { w: number; b: number };
  clockActive: 'w' | 'b' | null;
  /** Returns true only when a legal move was played. */
  applyUserMove: (raw: string, source?: MoveInputSource) => boolean;
  movePieceBySquare: (from: string, to: string) => boolean;
  getLegalDestinations: (square: string) => string[];
  newGame: () => void;
  changeColor: (color: PlayerColor) => void;
  repeatLast: () => void;
  summarizeGame: () => void;
  undoMove: () => void;
  /** Re-kick opponent search after a failed engine move. */
  retryOpponentMove: () => void;
  /** Reset the board without starting a replacement game. */
  returnToCampSetup: () => void;
  exportPgn: () => string;
  downloadPgn: () => Promise<unknown>;
  exportPlaySnapshot: () => ClassicPlaySnapshot;
  hydratePlaySnapshot: (snap: ClassicPlaySnapshot) => void;
}

const GameContext = createContext<GameContextValue | null>(null);

export function GameProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const prefs = preferencesStore.getPreferences();
  const initialBand = prefs.stockfishStrengthBandId || DEFAULT_STRENGTH_BAND_ID;
  const strengthBandIdRef = useRef(initialBand);
  const engineRef = useRef<ChessEngine | null>(null);
  const [strengthBandId, setStrengthBandIdState] = useState(initialBand);
  const [sessionConfig, setSessionConfig] = useState<ClassicSessionConfig>({
    timeControlId: prefs.classicTimeControlId || DEFAULT_CLASSIC_TIME_CONTROL_ID,
    liveAnalysis: Boolean(prefs.classicLiveAnalysis),
    bestMoveArrow: Boolean(prefs.classicBestMoveArrow),
  });
  const sessionConfigRef = useRef(sessionConfig);
  sessionConfigRef.current = sessionConfig;
  const clocksRef = useRef(new ClassicClockSession(sessionConfig.timeControlId));
  const [clockEpoch, setClockEpoch] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timeoutOver, setTimeoutOver] = useState(false);
  const endReasonRef = useRef<ClassicPlaySnapshot['endReason']>('unknown');
  const resultRef = useRef<string>('*');

  useEffect(() => {
    return clocksRef.current.subscribe(() => setClockEpoch((n) => n + 1));
  }, []);

  const play = useSharedPlayState();
  const {
    gameRef,
    playerColorRef,
    moveGenerationRef,
    opponentMoveRef,
    playerColor,
    setPlayerColor,
    board,
    history,
    status,
    setStatus,
    heardText,
    setHeardText,
    lastMove,
    setLastMove,
    isGameOver,
    waitingForUser,
    setWaitingForUser,
    isOpponentThinking,
    setIsOpponentThinking,
    moveEvent,
    isSpeaking,
    syncState,
    speak,
    emitEvent,
    repeatLast,
    cancelPendingOpponent,
    resetUiForNewGame,
    scheduleOpponentKickoff,
  } = play;

  useEffect(() => {
    if (!clocksRef.current.timed || timeoutOver) return;
    const id = setInterval(() => {
      const stamped = Date.now();
      setNowMs(stamped);
      const flagged = clocksRef.current.pollFlag(stamped);
      if (flagged.ended && flagged.flagColor) {
        const game = gameRef.current;
        const result = clocksRef.current.timeoutResult(game);
        if (!result) return;
        endReasonRef.current = 'timeout';
        resultRef.current = result;
        setTimeoutOver(true);
        setWaitingForUser(false);
        setIsOpponentThinking(false);
        cancelPendingOpponent(() => engineRef.current?.cancel?.());
        engineRef.current?.cancel?.();
        const key = timeoutStatusKey(result, flagged.flagColor);
        setStatus(tMsg(key));
        speak(tMsg(key));
      }
    }, 50);
    return () => clearInterval(id);
  }, [
    clockEpoch,
    timeoutOver,
    cancelPendingOpponent,
    gameRef,
    setWaitingForUser,
    setIsOpponentThinking,
    setStatus,
    speak,
  ]);

  useEffect(() => {
    // Node test mocks may omit AppState; clocks still use wall time via Date.now().
    const appState =
      (ReactNative as { AppState?: typeof ReactNative.AppState }).AppState ??
      (
        ReactNative as {
          default?: { AppState?: typeof ReactNative.AppState };
        }
      ).default?.AppState;
    if (!appState?.addEventListener) return;
    const sub = appState.addEventListener('change', (next) => {
      if (next === 'active') setNowMs(Date.now());
    });
    return () => sub.remove();
  }, []);

  const engineOptionsForBand = useCallback((bandId: string) => {
    return uciPlayOptionsForTargetElo(eloForBand(getStrengthBand(bandId)));
  }, []);

  const ensureEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = createOpponentEngine(
        engineOptionsForBand(strengthBandIdRef.current),
      );
    }
    return engineRef.current;
  }, [engineOptionsForBand]);

  useEffect(() => {
    const engine = ensureEngine();
    // Boot while the player is still choosing a side, so the first go is warm.
    engine.init?.().catch(() => {});
    return () => {
      moveGenerationRef.current += 1;
      const current = engineRef.current;
      engineRef.current = null;
      current?.cancel?.();
      current?.destroy?.();
    };
  }, [ensureEngine, moveGenerationRef]);

  const setStrengthBandId = useCallback(
    (id: string) => {
      const normalized = getStrengthBand(id).id;
      strengthBandIdRef.current = normalized;
      setStrengthBandIdState(normalized);
      const engine = engineRef.current;
      void engine?.applyStrength?.(engineOptionsForBand(normalized));
      // Session choice only. Global defaults are edited in Settings.
    },
    [engineOptionsForBand],
  );

  const summarizeGameHistory = useCallback(() => {
    speakMoveHistorySummary(gameRef.current.history());
  }, [gameRef]);

  const cancelPending = useCallback(() => {
    cancelPendingOpponent(() => engineRef.current?.cancel?.());
  }, [cancelPendingOpponent]);

  const configureSession = useCallback((config: ClassicSessionConfig) => {
    setSessionConfig(config);
    sessionConfigRef.current = config;
    clocksRef.current.reset(config.timeControlId);
    setTimeoutOver(false);
    endReasonRef.current = 'unknown';
    resultRef.current = '*';
  }, []);

  const opponentMove = useCallback(async () => {
    const game = gameRef.current;
    const myGen = moveGenerationRef.current;
    if (timeoutOver || clocksRef.current.snapshot.ended) {
      setIsOpponentThinking(false);
      return;
    }
    setIsOpponentThinking(true);
    // Human-only clock: freeze while Stockfish thinks so SF time never drains the player.
    clocksRef.current.pause();

    const engine = ensureEngine();
    const base = humanEloSearchLimit(
      eloForBand(getStrengthBand(strengthBandIdRef.current)),
    ).movetimeMs;
    // Do not bind SF search to a phantom opponent clock — use the base band budget.
    engine.setSearchBudgetMs?.(base);

    const outcome = await requestOpponentMove({
      engine,
      game,
      requestId: myGen,
      isCurrent: (id) => id === moveGenerationRef.current,
      mode: 'classic',
    });

    if (myGen !== moveGenerationRef.current || outcome.kind === 'cancelled') {
      setIsOpponentThinking(false);
      if (!game.isGameOver() && game.turn() === playerColorRef.current) {
        clocksRef.current.resumeHuman(playerColorRef.current);
      }
      return;
    }

    if (outcome.kind === 'terminal') {
      setIsOpponentThinking(false);
      setWaitingForUser(false);
      clocksRef.current.stop();
      syncState();
      setStatus(gameStateAnnouncement(game, ''));
      return;
    }

    if (outcome.kind === 'error') {
      setIsOpponentThinking(false);
      setWaitingForUser(true);
      clocksRef.current.resumeHuman(playerColorRef.current);
      setStatus(tMsg('game.opponentFailed'));
      return;
    }

    try {
      // Race: flag vs move — if already flagged, discard the engine move.
      const pre = clocksRef.current.pollFlag(Date.now());
      if (pre.ended) {
        setIsOpponentThinking(false);
        return;
      }

      const played = game.move({
        from: outcome.move.from,
        to: outcome.move.to,
        promotion: outcome.move.promotion || 'q',
      }) as Move;

      // Resume only the human clock — Stockfish has no timed clock.
      if (!game.isGameOver()) {
        clocksRef.current.resumeHuman(playerColorRef.current);
      }
      setLastMove({ from: played.from, to: played.to });
      syncState();

      const announcement = gameStateAnnouncement(game, verbalMove(played));
      setIsOpponentThinking(false);
      setWaitingForUser(!game.isGameOver());
      if (game.isGameOver()) {
        clocksRef.current.stop();
        endReasonRef.current = game.isCheckmate() ? 'checkmate' : 'draw';
        resultRef.current = resultFromGame({
          isGameOver: true,
          isCheckmate: game.isCheckmate(),
          turn: game.turn(),
          isDraw: game.isDraw(),
        });
      }
      setStatus(announcement);
      speak(announcement);
    } catch {
      setIsOpponentThinking(false);
      setWaitingForUser(true);
      clocksRef.current.resumeHuman(playerColorRef.current);
      setStatus(tMsg('game.opponentFailed'));
    }
  }, [
    timeoutOver,
    ensureEngine,
    gameRef,
    moveGenerationRef,
    setIsOpponentThinking,
    setWaitingForUser,
    setLastMove,
    syncState,
    setStatus,
    speak,
  ]);

  opponentMoveRef.current = opponentMove;

  const finishPlayerMove = useCallback(
    (played: Move, source: MoveInputSource) => {
      if (timeoutOver || clocksRef.current.snapshot.ended) return;

      const afterClock = clocksRef.current.afterHumanMovePause(
        played.color === 'w' ? 'w' : 'b',
      );
      if (afterClock.ended && afterClock.flagColor) {
        // Move was committed but clock already zero after settle — treat as timeout.
        const game = gameRef.current;
        const result = clocksRef.current.timeoutResult(game);
        if (result) {
          endReasonRef.current = 'timeout';
          resultRef.current = result;
          setTimeoutOver(true);
          setWaitingForUser(false);
          setStatus(tMsg(timeoutStatusKey(result, afterClock.flagColor)));
          speak(tMsg(timeoutStatusKey(result, afterClock.flagColor)));
        }
      }

      setLastMove({ from: played.from, to: played.to });
      setHeardText('');
      syncState();
      if (shouldEmitMoveRecognizedFeedback(source)) {
        emitEvent('success', source);
      }

      const game = gameRef.current;
      const playerAnnouncement = gameStateAnnouncement(game, verbalMove(played));
      speechService.cancel('move');

      if (game.isGameOver()) {
        clocksRef.current.stop();
        endReasonRef.current = game.isCheckmate() ? 'checkmate' : 'draw';
        resultRef.current = resultFromGame({
          isGameOver: true,
          isCheckmate: game.isCheckmate(),
          turn: game.turn(),
          isDraw: game.isDraw(),
        });
        setWaitingForUser(false);
        setStatus(playerAnnouncement);
        speak(playerAnnouncement);
      } else if (!timeoutOver && !clocksRef.current.snapshot.ended) {
        setStatus(playerAnnouncement);
        speak(playerAnnouncement);
        setWaitingForUser(false);
        opponentMoveRef.current();
      }
    },
    [
      timeoutOver,
      setLastMove,
      setHeardText,
      syncState,
      emitEvent,
      gameRef,
      setWaitingForUser,
      setStatus,
      speak,
      opponentMoveRef,
    ],
  );

  const undoMove = useCallback(() => {
    if (timeoutOver) return;
    cancelPending();
    speechService.cancel('undo');

    const beforeLen = gameRef.current.history().length;
    const result = undoPlayerTurn(gameRef.current, playerColorRef.current);
    if (result.kind === 'noop') return;

    const afterLen = gameRef.current.history().length;
    clocksRef.current.undoPlies(Math.max(1, beforeLen - afterLen));
    setTimeoutOver(false);
    endReasonRef.current = 'unknown';
    resultRef.current = '*';

    syncState();
    setHeardText('');

    const kickoff = () => {
      if (result.needsOpponentKickoff) {
        setWaitingForUser(false);
        setIsOpponentThinking(false);
        opponentMoveRef.current();
      } else {
        setIsOpponentThinking(false);
        setWaitingForUser(true);
      }
    };

    if (result.kind === 'undone-to-start') {
      setLastMove(null);
      setStatus(result.status);
      speak(result.speak);
      kickoff();
      return;
    }

    setLastMove(result.lastMove);
    setStatus(result.status);
    speak(result.speak);
    kickoff();
  }, [
    timeoutOver,
    cancelPending,
    gameRef,
    playerColorRef,
    syncState,
    setIsOpponentThinking,
    setHeardText,
    setWaitingForUser,
    setLastMove,
    setStatus,
    speak,
    opponentMoveRef,
  ]);

  const applyUserMove = useCallback(
    (raw: string, source: MoveInputSource = 'voice'): boolean => {
      if (timeoutOver || clocksRef.current.snapshot.ended) return false;
      // Resolve clock race before mutating the board: a move that arrives
      // after a flag must not produce a contradictory game result.
      const preFlag = clocksRef.current.pollFlag(Date.now());
      if (preFlag.ended) return false;

      const result = applyUserMoveInput({
        raw,
        game: gameRef.current,
        mode: 'classic',
        waitingForUser,
        isOpponentThinking,
        source,
      });

      if (result.kind === 'command') {
        if (result.command === 'repeat') repeatLast();
        else if (result.command === 'summarize') summarizeGameHistory();
        else if (result.command === 'undo') undoMove();
        return false;
      }

      speechService.cancel('move');
      if (result.kind === 'ignored-busy') return false;

      setHeardText(result.heardText);

      if (result.kind === 'unrecognized') {
        setStatus(tMsg('game.unrecognized'));
        if (result.emitError) emitEvent('error', source);
        return false;
      }
      if (result.kind === 'ambiguous') {
        setStatus(tMsg('game.ambiguous'));
        emitEvent('error', source);
        return false;
      }
      if (result.kind === 'illegal') {
        setStatus(tMsg('game.illegal'));
        emitEvent('error', source);
        return false;
      }

      finishPlayerMove(result.played, source);
      return true;
    },
    [
      timeoutOver,
      gameRef,
      waitingForUser,
      isOpponentThinking,
      repeatLast,
      summarizeGameHistory,
      undoMove,
      setHeardText,
      setStatus,
      emitEvent,
      finishPlayerMove,
    ],
  );

  const movePieceBySquare = useCallback(
    (from: string, to: string): boolean => {
      const game = gameRef.current;
      if (
        !waitingForUser ||
        isOpponentThinking ||
        game.isGameOver() ||
        timeoutOver ||
        clocksRef.current.snapshot.ended
      ) {
        return false;
      }
      const preFlag = clocksRef.current.pollFlag(Date.now());
      if (preFlag.ended) return false;
      try {
        const played = game.move({ from, to, promotion: 'q' }) as Move;
        finishPlayerMove(played, 'touch');
        return true;
      } catch {
        return false;
      }
    },
    [gameRef, waitingForUser, isOpponentThinking, finishPlayerMove, timeoutOver],
  );

  const getLegalDestinations = useCallback(
    (square: string): string[] =>
      legalDestinationsForSquare(gameRef.current, square, playerColorRef.current, {
        waitingForUser,
      }),
    [gameRef, playerColorRef, waitingForUser],
  );

  const resetForColor = useCallback(
    (color: PlayerColor) => {
      cancelPending();
      speechService.cancel('new-game');
      const engine = ensureEngine();
      void engine.applyStrength?.(engineOptionsForBand(strengthBandIdRef.current));
      void engine.newGame?.();
      gameRef.current.reset();
      resetUiForNewGame();
      syncState();
      setTimeoutOver(false);
      endReasonRef.current = 'unknown';
      resultRef.current = '*';
      clocksRef.current.reset(sessionConfigRef.current.timeControlId);
      clocksRef.current.beginGame();
      if (color === 'b') {
        // Player is Black: pause White/SF clock so only the human is timed.
        clocksRef.current.pause();
      }

      if (color === 'b') {
        setWaitingForUser(false);
        setStatus(tMsg('game.opponentPreparing'));
        scheduleOpponentKickoff(OPPONENT_KICKOFF_DELAY_MS);
      } else {
        setWaitingForUser(true);
        setStatus(tMsg('game.yourTurn'));
      }
    },
    [
      cancelPending,
      ensureEngine,
      engineOptionsForBand,
      gameRef,
      resetUiForNewGame,
      syncState,
      setWaitingForUser,
      setStatus,
      scheduleOpponentKickoff,
    ],
  );

  const newGame = useCallback(() => {
    resetForColor(playerColorRef.current);
  }, [resetForColor, playerColorRef]);

  const changeColor = useCallback(
    (color: PlayerColor) => {
      playerColorRef.current = color;
      setPlayerColor(color);
      resetForColor(color);
    },
    [playerColorRef, setPlayerColor, resetForColor],
  );

  const buildPgn = useCallback(() => {
    const game = gameRef.current;
    const moves = game.history({ verbose: true }) as Move[];
    const sans = game.history();
    const opening = identifyOpeningFromSans(sans);
    const result =
      resultRef.current !== '*'
        ? resultRef.current
        : resultFromGame({
            isGameOver: game.isGameOver() || timeoutOver,
            isCheckmate: game.isCheckmate(),
            turn: game.turn(),
            isDraw: game.isDraw(),
          });

    const whiteName = playerColorRef.current === 'w' ? 'Joueur' : 'Stockfish';
    const blackName = playerColorRef.current === 'b' ? 'Joueur' : 'Stockfish';
    const tc = getClassicTimeControl(sessionConfigRef.current.timeControlId);

    return exportGamePgn({
      headers: {
        Event: 'AnyChess — Classique',
        White: whiteName,
        Black: blackName,
        Result: result,
        Opening: opening?.name,
        Eco: opening?.eco,
        ...(tc.pgnTag ? { TimeControl: tc.pgnTag } : {}),
      },
      moves,
    });
  }, [gameRef, playerColorRef, timeoutOver]);

  const exportPgn = useCallback(() => buildPgn(), [buildPgn]);
  const downloadPgn = useCallback(() => {
    return requestPgnExport(anyChessPgnFilename(), buildPgn());
  }, [buildPgn]);

  const retryOpponentMove = useCallback(() => {
    if (gameRef.current.isGameOver()) return;
    setWaitingForUser(false);
    opponentMoveRef.current();
  }, [gameRef, setWaitingForUser, opponentMoveRef]);

  const returnToCampSetup = useCallback(() => {
    cancelPending();
    speechService.cancel('new-game');
    gameRef.current.reset();
    resetUiForNewGame();
    syncState();
    setWaitingForUser(true);
    setStatus(tMsg('game.yourTurn'));
    setTimeoutOver(false);
    clocksRef.current.reset(sessionConfigRef.current.timeControlId);
    endReasonRef.current = 'unknown';
    resultRef.current = '*';
  }, [
    cancelPending,
    gameRef,
    resetUiForNewGame,
    syncState,
    setWaitingForUser,
    setStatus,
  ]);

  const exportPlaySnapshot = useCallback((): ClassicPlaySnapshot => {
    return {
      history: gameRef.current.history(),
      playerColor: playerColorRef.current,
      strengthBandId: strengthBandIdRef.current,
      status,
      timeControlId: sessionConfigRef.current.timeControlId,
      clock: clocksRef.current.export(),
      liveAnalysis: sessionConfigRef.current.liveAnalysis,
      bestMoveArrow: sessionConfigRef.current.bestMoveArrow,
      endReason: endReasonRef.current,
      result: resultRef.current,
    };
  }, [gameRef, playerColorRef, status]);

  const hydratePlaySnapshot = useCallback(
    (snap: ClassicPlaySnapshot) => {
      cancelPending();
      const restored = chessFromSanHistory(snap.history);
      if (!restored) return;
      gameRef.current = restored;
      const color = snap.playerColor === 'b' ? 'b' : 'w';
      playerColorRef.current = color;
      setPlayerColor(color);
      const band = getStrengthBand(snap.strengthBandId || strengthBandIdRef.current).id;
      strengthBandIdRef.current = band;
      setStrengthBandIdState(band);
      void engineRef.current?.applyStrength?.(engineOptionsForBand(band));
      const cfg: ClassicSessionConfig = {
        timeControlId: snap.timeControlId || DEFAULT_CLASSIC_TIME_CONTROL_ID,
        liveAnalysis: Boolean(snap.liveAnalysis),
        bestMoveArrow: Boolean(snap.bestMoveArrow),
      };
      setSessionConfig(cfg);
      sessionConfigRef.current = cfg;
      clocksRef.current.hydrate(snap.clock ?? null);
      setTimeoutOver(snap.endReason === 'timeout');
      endReasonRef.current = snap.endReason || 'unknown';
      resultRef.current = snap.result || '*';
      setLastMove(lastMoveFromGame(restored));
      setHeardText('');
      setIsOpponentThinking(false);
      syncState();
      const over = restored.isGameOver() || snap.endReason === 'timeout';
      const engineToMove = !over && restored.turn() !== color;
      setWaitingForUser(!over && !engineToMove);
      setStatus(
        snap.status ||
          (over
            ? tMsg('game.gameOver')
            : engineToMove
              ? tMsg('game.opponentThinking')
              : tMsg('game.yourTurn')),
      );
      if (engineToMove) {
        scheduleOpponentKickoff(OPPONENT_KICKOFF_DELAY_MS);
      }
    },
    [
      engineOptionsForBand,
      cancelPending,
      gameRef,
      playerColorRef,
      setPlayerColor,
      setLastMove,
      setHeardText,
      setIsOpponentThinking,
      syncState,
      setWaitingForUser,
      setStatus,
      scheduleOpponentKickoff,
    ],
  );

  const clocksEnabled = clocksRef.current.timed;
  const clockRemainingMs = {
    w: clocksRef.current.remaining('w', nowMs),
    b: clocksRef.current.remaining('b', nowMs),
  };
  const clockActive = clocksRef.current.snapshot.active;
  void clockEpoch;

  return (
    <GameContext.Provider
      value={{
        board,
        history,
        status,
        heardText,
        lastMove,
        isGameOver: isGameOver || timeoutOver,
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
        summarizeGame: summarizeGameHistory,
        undoMove,
        retryOpponentMove,
        returnToCampSetup,
        exportPgn,
        downloadPgn,
        exportPlaySnapshot,
        hydratePlaySnapshot,
      }}
    >
      {children}
    </GameContext.Provider>
  );
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (!ctx) throw new Error('useGame must be used within GameProvider');
  return ctx;
}
