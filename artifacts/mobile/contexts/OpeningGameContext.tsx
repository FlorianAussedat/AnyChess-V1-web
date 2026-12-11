import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { isOpeningExerciseParkedForCourse } from '@/lib/openingExerciseNav';
import { RevisionScoreEpisode, scoreLine } from '@/lib/openingScore/episode';
import { requestPgnExport } from '@/lib/files/presentChessExport';
import { formatSanForDisplay } from '@/lib/chess/notation';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from 'react';
import { Chess, type Move } from 'chess.js';
import { gameStateAnnouncement, verbalMove } from '@/lib/chessParser';
import { createOpponentEngine, logOpponentMoveDebug } from '@/lib/engines';
import { uciPlayOptionsForTargetElo } from '@/lib/engines/stockfish/uci';
import {
  DEFAULT_STRENGTH_BAND_ID,
  eloForBand,
  getStrengthBand,
} from '@/lib/difficulty/StockfishStrengthBands';
import {
  OpeningOpponent,
  type TheoryExit,
  type OpeningTrainingState,
  type OpeningPhase,
  type AlternateVariantSwitch,
} from '@/lib/moves/OpeningOpponent';
import type { ParsedRepertoire } from '@/lib/repertoire';
import type { AlternateMoveIndex } from '@/lib/repertoire/alternateContinuations';
import {
  assistPieceMessageKey,
  assistPieceNameKey,
  pieceKindFromSan,
} from '@/lib/openingsAssistance/assistLevels';
import {
  anyChessPgnFilename,
  resultFromGame,
} from '@/lib/pgn/PgnExporter';
import { exportOpeningPlayedPgn } from '@/lib/repertoire/playedLineAnnotations';
import { identifyOpeningFromSans, getOpeningDisplayName } from '@/lib/openings';
import {
  OpeningReviewAttempt,
  countUserMovesToFind,
  emptyReviewAttemptSnapshot,
  type OpeningReviewAttemptSnapshot,
} from '@/lib/repertoire/openingReviewAttempt';
import {
  resolvedCommentOnReviewedLinePly,
  resolvedFinalLineComment,
} from '@/lib/repertoire/reviewLineComment';
import { resetOpeningReviewRecordedFlag } from '@/lib/repertoire/recordOpeningRevision';
import { speechService } from '@/services/SpeechService';
import {
  shouldEmitMoveRecognizedFeedback,
  type MoveInputSource,
} from '@/lib/moveInput/canonicalMove';
import {
  applyUserMoveInput,
  flagsFromPlayTurn,
  legalDestinationsForSquare,
  opponentSearchTurn,
  playTurnAfterEmptyOpponentPick,
  playTurnAfterUndo,
  speakMoveHistorySummary,
  undoPlayerTurn,
  type BoardPiece,
  type LastMove,
  type MoveEvent,
  type PlayerColor,
  type PlayTurnState,
} from '@/lib/game';
import { tMsg } from '@/lib/i18n';
import { OPPONENT_KICKOFF_DELAY_MS, useSharedPlayState } from '@/hooks/useSharedPlayState';
import { preferencesStore } from '@/lib/preferences';

export type { BoardPiece, LastMove, MoveEvent, PlayerColor };

interface OpeningGameContextValue {
  board: (BoardPiece | null)[][];
  history: string[];
  status: string;
  heardText: string;
  lastMove: LastMove | null;
  isGameOver: boolean;
  waitingForUser: boolean;
  isOpponentThinking: boolean;
  /** Formal play-turn state (booleans above are derived). */
  playTurn: PlayTurnState;
  playerColor: PlayerColor;
  moveEvent: MoveEvent | null;
  isSpeaking: boolean;
  phase: OpeningPhase;
  trainingState: OpeningTrainingState;
  theoryExit: TheoryExit | null;
  repertoireName: string;
  openingLabel: string | null;
  /** Soft banner after a repertoire bifurcation (Lot 04). */
  variantSwitchBanner: string | null;
  clearVariantSwitchBanner: () => void;
  strengthBandId: string;
  setStrengthBandId: (id: string) => void;
  strengthBandLabel: string;
  ready: boolean;
  loadError: string | null;
  applyUserMove: (raw: string, source?: MoveInputSource) => void;
  movePieceBySquare: (from: string, to: string) => boolean;
  getLegalDestinations: (square: string) => string[];
  newGame: () => void;
  changeColor: (color: PlayerColor) => void;
  repeatLast: () => void;
  summarizeGame: () => void;
  undoMove: () => void;
  retryOpponentMove: () => void;
  /** Keep current position and continue vs Stockfish. */
  continueVsEngine: () => void;
  /** Undo off-book move and return to theory without revealing. */
  undoAndThinkAgain: () => void;
  /**
   * Level 1 hint — piece to move (no destination). Available before any error.
   * Never advances the board.
   */
  hintExpectedMove: () => {
    label: string;
    cue: string;
    from: string;
    to: string;
    comment: string | null;
  } | null;
  /**
   * Level 2 precise hint — piece + destination arrow (board visible).
   * Does not apply the move in Play.
   */
  showPreciseHint: () => {
    label: string;
    cue: string;
    from: string;
    to: string;
    comment: string | null;
  } | null;
  /** Level 3 — show expected book move without changing board or turn state. */
  showExpectedMove: () => {
    label: string;
    from: string;
    to: string;
    comment: string | null;
  } | null;
  /** Count show-full-line as a continuation reveal for Review success. */
  markContinuationRevealed: () => void;
  /** Restore assist / error counters after a parked course remount. */
  restoreReviewAttempt: (snap: Partial<OpeningReviewAttemptSnapshot>) => void;
  /** Last assist arrow for the board (hint / reveal-move). */
  assistArrow: { from: string; to: string; kind: 'hint' | 'reveal-move' } | null;
  /**
   * Theory FEN to present with a reveal-move arrow (pre-error position).
   * Null means use the live game board (e.g. Stockfish exploration from the deviation).
   */
  assistBoardFen: string | null;
  /** Clear pedagogical board override (e.g. before continue vs engine). */
  clearAssistBoard: () => void;
  reviewStats: OpeningReviewAttemptSnapshot;
  scoreEpisodeId?: string;
  scoreLineRef?: { fileId: string; pathId: string } | null;
  getFinalLineComment: () => string | null;
  persistReviewResult: () => Promise<void>;
  /** Restart exact training from the initial position (same side/settings). */
  restartLine: () => void;
  /** Start another line (new game — different random book branches). */
  nextLine: () => void;
  exportPgn: () => string;
  downloadPgn: () => Promise<unknown>;
}

const OpeningGameContext = createContext<OpeningGameContextValue | null>(null);

interface ProviderProps {
  children: React.ReactNode;
  repertoire: ParsedRepertoire | null;
  repertoireName: string;
  loadError?: string | null;
  /** Stockfish strength band after leaving book. */
  strengthBandId?: string;
  /**
   * Original annotated PGN(s) for this folder. Required so « Analyser la partie »
   * can copy comments/NAGs from the played branch into the analyzer PGN.
   */
  sourcePgn?: string | null;
  /** Stable name of the selected line — replaces the live ECO annotation. */
  lineLabel?: string | null;
  /** SAN path of the selected line (the branch the computer will play). */
  trainingPathSans?: readonly string[] | null;
  /** Preferred training path id for sticky opponent replies (Lot 04). */
  trainingPathId?: string | null;
  /** Cross-file / activation-aware alternate index (Lot 04). */
  alternateIndex?: AlternateMoveIndex | null;
  alternatePreferFolderId?: string | null;
  /** Live-book path ids that are review-eligible (opponent sticky filter). */
  eligiblePathIds?: readonly string[] | null;
  /** Called when the player bifurcates onto another repertoire path. */
  onAlternateVariantSwitch?: (sw: AlternateVariantSwitch) => void;
  /** Repertoire file used to resolve translated PGN comments. */
  reviewFileId?: string | null;
  scoreTarget?: { fileId: string; pathId: string } | null;
  scorePath?: readonly string[] | null;
  scoreSide?: 'white' | 'black';
  scoreResumeId?: string;
  /** Persist a finished Review attempt (idempotent). */
  onPersistReviewResult?: (stats: OpeningReviewAttemptSnapshot) => Promise<void>;
  /** When set, « Ligne suivante » asks the host to load another line. */
  onRequestNextLine?: () => void;
}

function engineOptionsForBand(bandId: string) {
  return uciPlayOptionsForTargetElo(eloForBand(getStrengthBand(bandId)));
}

export function OpeningGameProvider({
  children,
  repertoire,
  repertoireName,
  loadError = null,
  strengthBandId: initialStrengthBandId = preferencesStore.getPreferences().stockfishStrengthBandId ||
    DEFAULT_STRENGTH_BAND_ID,
  sourcePgn = null,
  lineLabel = null,
  trainingPathSans = null,
  trainingPathId = null,
  alternateIndex = null,
  alternatePreferFolderId = null,
  eligiblePathIds = null,
  onAlternateVariantSwitch,
  reviewFileId = null,
  scoreTarget,
  scorePath,
  scoreSide,
  scoreResumeId,
  onPersistReviewResult,
  onRequestNextLine,
}: ProviderProps) {
  // Seed once per exercise; session changes never update the user's default.
  const [strengthBandId, setBand] = React.useState(() => getStrengthBand(initialStrengthBandId).id);
  const setStrengthBandId = useCallback((id: string) => setBand(getStrengthBand(id).id), []);
  const opponentRef = useRef<OpeningOpponent | null>(null);
  const [phase, setPhase] = React.useState<OpeningPhase>('book');
  const [trainingState, setTrainingState] =
    React.useState<OpeningTrainingState>('playingTheory');
  const [theoryExit, setTheoryExit] = React.useState<TheoryExit | null>(null);
  const [assistArrow, setAssistArrow] = React.useState<{
    from: string;
    to: string;
    kind: 'hint' | 'reveal-move';
  } | null>(null);
  const [assistBoardFen, setAssistBoardFen] = React.useState<string | null>(null);
  const clearAssistBoard = useCallback(() => {
    setAssistBoardFen(null);
    setAssistArrow(null);
  }, []);
  const [variantSwitchBanner, setVariantSwitchBanner] = React.useState<string | null>(null);
  const clearVariantSwitchBanner = useCallback(() => setVariantSwitchBanner(null), []);
  const [activeLineLabel, setActiveLineLabel] = React.useState<string | null>(lineLabel ?? null);
  React.useEffect(() => {
    setActiveLineLabel(lineLabel ?? null);
  }, [lineLabel]);
  const [ready, setReady] = React.useState(false);
  const [playTurn, setPlayTurnState] = React.useState<PlayTurnState>('waitingForUser');
  const band = getStrengthBand(strengthBandId);
  const strengthBandLabel = band.label;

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

  const setPlayTurn = useCallback(
    (next: PlayTurnState, gameOver = false) => {
      setPlayTurnState(next);
      const flags = flagsFromPlayTurn(next, gameOver);
      setWaitingForUser(flags.waitingForUser);
      setIsOpponentThinking(flags.isOpponentThinking);
    },
    [setWaitingForUser, setIsOpponentThinking],
  );

  const bandRef = React.useRef(strengthBandId);
  bandRef.current = strengthBandId;

  useEffect(() => {
    if (!repertoire) {
      setReady(false);
      return () => {};
    }

    const engine = createOpponentEngine(engineOptionsForBand(bandRef.current));
    const opponent = new OpeningOpponent(repertoire, engine);
    if (trainingPathId) opponent.setPreferredPath(trainingPathId);
    opponent.setAlternateScope({
      index: alternateIndex,
      preferFileId: reviewFileId,
      preferFolderId: alternatePreferFolderId,
      targetFileId: reviewFileId,
      targetFolderId: alternatePreferFolderId,
      preferActivated: true,
      eligiblePathIds: eligiblePathIds ?? null,
    });
    opponentRef.current = opponent;
    setReady(false);

    let cancelled = false;
    opponent
      .init()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
      // Invalidate in-flight opponentMove callbacks (mirrors Classic GameContext).
      cancelPendingOpponent(() => opponent.cancel());
      opponent.destroy();
      if (opponentRef.current === opponent) opponentRef.current = null;
      setReady(false);
    };
    // trainingPathId / alternateIndex are applied in a follow-up effect so a
    // path switch mid-exercise does not remount Stockfish.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remount on repertoire only
  }, [repertoire, cancelPendingOpponent]);

  React.useEffect(() => {
    const opp = opponentRef.current;
    if (!opp) return;
    if (trainingPathId) opp.setPreferredPath(trainingPathId);
    opp.setAlternateScope({
      index: alternateIndex,
      preferFileId: reviewFileId,
      preferFolderId: alternatePreferFolderId,
      targetFileId: reviewFileId,
      targetFolderId: alternatePreferFolderId,
      preferActivated: true,
      eligiblePathIds: eligiblePathIds ?? null,
    });
  }, [
    alternateIndex,
    alternatePreferFolderId,
    eligiblePathIds,
    reviewFileId,
    trainingPathId,
  ]);

  React.useEffect(() => {
    opponentRef.current?.applyStrength(engineOptionsForBand(strengthBandId));
  }, [strengthBandId]);

  const onAlternateSwitchRef = useRef(onAlternateVariantSwitch);
  onAlternateSwitchRef.current = onAlternateVariantSwitch;

  const syncTheoryUi = useCallback(() => {
    const opp = opponentRef.current;
    setPhase(opp?.getPhase() ?? 'book');
    setTrainingState(opp?.getTrainingState() ?? 'playingTheory');
    setTheoryExit(opp?.getTheoryExit() ?? null);
  }, []);

  const reviewAttemptRef = useRef<OpeningReviewAttempt | null>(null);
  const [reviewStats, setReviewStats] = React.useState<OpeningReviewAttemptSnapshot>(
    emptyReviewAttemptSnapshot(),
  );
  const trainingStateRef = useRef(trainingState);
  trainingStateRef.current = trainingState;
  const trainingPathRef = useRef(trainingPathSans);
  React.useEffect(() => {
    trainingPathRef.current = trainingPathSans;
  }, [trainingPathSans]);
  const persistRef = useRef(onPersistReviewResult);
  persistRef.current = onPersistReviewResult;

  const scoreLifetime = useRef<{ mounted: boolean } | null>(null);
  const scoreRef = useRef<RevisionScoreEpisode | null>(null);
  const scoreEvent = useCallback((kind: 'interrupt') => {
    scoreRef.current?.event(kind);
  }, []);
  const [scoreEpisodeId, setScoreEpisodeId] = React.useState<string>();
  React.useEffect(() => {
    if (!scoreRef.current) {
      scoreRef.current = new RevisionScoreEpisode('play',
        scoreLine(scoreTarget?.fileId, scoreTarget?.pathId, scoreSide), scoreResumeId);
      void scoreRef.current.ready.then(setScoreEpisodeId);
    }
  }, [scoreTarget, scoreSide, scoreResumeId]);
  useFocusEffect(useCallback(() => {
    scoreRef.current?.resumeClock();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') scoreRef.current?.resumeClock();
      else scoreRef.current?.pauseClock();
    });
    return () => {
      sub.remove();
      scoreRef.current?.pauseClock();
    };
  }, []));
  React.useEffect(() => {
    if (trainingState !== 'lineComplete') return;
    if (scorePath && countUserMovesToFind(scorePath, playerColorRef.current) > 0) {
      scoreRef.current?.finish(scorePath, gameRef.current.history(), 'full');
    } else scoreEvent('interrupt');
  }, [gameRef, playerColorRef, scoreEvent, scorePath, trainingState]);

  React.useEffect(() => {
    const lifetime = { mounted: true };
    scoreLifetime.current = lifetime;
    return () => {
      lifetime.mounted = false;
      queueMicrotask(() => {
        if (scoreLifetime.current?.mounted || isOpeningExerciseParkedForCourse()) return;
        scoreRef.current?.leave();
      });
    };
  }, [scoreEvent]);

  const resetReviewAttempt = useCallback(() => {
    const attempt = new OpeningReviewAttempt(
      countUserMovesToFind(trainingPathRef.current ?? [], playerColorRef.current),
    );
    reviewAttemptRef.current = attempt;
    setReviewStats(attempt.snapshot());
  }, [playerColorRef]);

  const bumpReviewStats = useCallback(() => {
    const attempt = reviewAttemptRef.current;
    if (attempt) setReviewStats(attempt.snapshot());
  }, []);

  const applyAlternateSwitch = useCallback(
    (sw: AlternateVariantSwitch): string => {
      const nextSans = [...sw.hit.sans];
      trainingPathRef.current = nextSans;
      const label =
        (sw.hit.lineName && sw.hit.lineName.trim()) ||
        (sw.hit.displayName && sw.hit.displayName.trim()) ||
        null;
      if (label) setActiveLineLabel(label);
      const banner = sw.offReviewProgramme
        ? tMsg('openings.variantOffReviewProgramme', { name: label ?? '' })
        : sw.leftTargetedScope
          ? tMsg('openings.variantLeftTargetedScope', { name: label ?? '' })
          : tMsg('openings.variantSwitchAccepted', {
              name: label ?? sw.hit.san,
            });
      setVariantSwitchBanner(banner);
      scoreRef.current?.switchLine(scoreLine(sw.hit.fileId, sw.hit.pathId, sw.hit.trainingSide));
      onAlternateSwitchRef.current?.(sw);
      return banner;
    },
    [],
  );

  const openingLabel = React.useMemo(() => {
    const stable = activeLineLabel?.trim() || lineLabel?.trim();
    if (stable) return stable;
    const eco = identifyOpeningFromSans(history);
    return getOpeningDisplayName({
      headersList: repertoire?.headers ?? null,
      ecoName: eco?.name ?? null,
    });
  }, [activeLineLabel, history, lineLabel, repertoire]);

  const summarizeGameHistory = useCallback(() => {
    const moves = gameRef.current.history();
    if (!moves.length) {
      speak(tMsg('game.emptyHistory'), { flush: true });
      return;
    }
    speechService.cancel('summarize');
    const exit = opponentRef.current?.getTheoryExit() ?? theoryExit;
    if (exit?.kind === 'player-deviation') {
      speechService.speak(tMsg('openings.theoryReport', { message: exit.message }));
    } else if (exit?.kind === 'repertoire-end') {
      speechService.speak(tMsg('openings.theoryReportComplete'));
    }
    speakMoveHistorySummary(moves, { skipCancel: true });
  }, [gameRef, speak, theoryExit]);

  const cancelPending = useCallback(() => {
    cancelPendingOpponent(() => opponentRef.current?.cancel());
  }, [cancelPendingOpponent]);

  const opponentMove = useCallback(async () => {
    const game = gameRef.current;
    if (game.isGameOver()) {
      setPlayTurn('finished', true);
      return;
    }

    const myGen = moveGenerationRef.current;
    const searchTurn = opponentSearchTurn(
      opponentRef.current?.getTrainingState() ?? 'playingTheory',
    );
    setPlayTurn(searchTurn);

    let selected: Move | null = null;
    let theoryMessage: string | null = null;
    try {
      const result = await opponentRef.current?.pickMove(game);
      selected = result?.move ?? null;
      theoryMessage = result?.theoryMessage ?? null;
    } catch {
      selected = null;
    }

    if (myGen !== moveGenerationRef.current) {
      // A newer generation owns the UI (undo / retry / remount). Do not clear flags.
      return;
    }

    syncTheoryUi();

    if (theoryMessage) {
      speak(theoryMessage);
      setStatus(theoryMessage);
    }

    if (!selected) {
      if (game.isGameOver() || game.moves().length === 0) {
        setPlayTurn('finished', true);
        return;
      }
      const st = opponentRef.current?.getTrainingState() ?? 'playingTheory';
      const next = playTurnAfterEmptyOpponentPick(st);
      setPlayTurn(next, game.isGameOver());
      if (next === 'error') {
        logOpponentMoveDebug({
          mode: 'opening',
          reason: 'empty',
          fen: game.fen(),
          requestId: myGen,
        });
        setStatus(tMsg('game.opponentFailed'));
      }
      return;
    }

    try {
      const played = game.move({
        from: selected.from,
        to: selected.to,
        promotion: selected.promotion || 'q',
      }) as Move;

      setLastMove({ from: played.from, to: played.to });
      syncState();

      const announcement = gameStateAnnouncement(game, verbalMove(played));
      if (game.isGameOver()) {
        setPlayTurn('finished', true);
      } else {
        setPlayTurn('waitingForUser');
      }
      setStatus(announcement);
      speak(announcement);
    } catch {
      setPlayTurn('error');
      setStatus(tMsg('game.opponentFailed'));
    }
  }, [
    gameRef,
    moveGenerationRef,
    setPlayTurn,
    syncTheoryUi,
    speak,
    setStatus,
    setLastMove,
    syncState,
  ]);

  opponentMoveRef.current = opponentMove;

  const finishPlayerMove = useCallback(
    (played: Move, beforeFen: string, source: MoveInputSource) => {
      setLastMove({ from: played.from, to: played.to });
      setHeardText('');
      syncState();
      if (shouldEmitMoveRecognizedFeedback(source)) {
        emitEvent('success', source);
      }

      const game = gameRef.current;
      const fullHistory = game.history();
      const plyAfter = fullHistory.length;
      const historyBefore = fullHistory.slice(0, -1);
      const theoryMsg =
        opponentRef.current?.onPlayerMove(beforeFen, played, plyAfter, historyBefore) ?? null;
      syncTheoryUi();
      const altSwitch = opponentRef.current?.getLastAlternateSwitch() ?? null;
      // Valid repertoire bifurcation: never markError; keep one attempt.
      let switchBanner: string | null = null;
      if (altSwitch) {
        switchBanner = applyAlternateSwitch(altSwitch);
        opponentRef.current?.clearLastAlternateSwitch();
        clearAssistBoard();
      }
      const exit = opponentRef.current?.getTheoryExit();
      // Count the deviation once when leaving theory — never during Stockfish exploration.
      if (theoryMsg && exit?.kind === 'player-deviation') {
        if (!reviewAttemptRef.current) resetReviewAttempt();
        reviewAttemptRef.current?.markError(exit.ply, played.san);
        scoreRef.current?.observe('wrong', { ply: exit.ply, san: played.san });
        bumpReviewStats();
      } else if (!theoryMsg && opponentRef.current?.getTrainingState() !== 'engineContinuation') {
        scoreRef.current?.observe('progress', { ply: plyAfter - 1, san: played.san });
      }

      const playerAnnouncement = gameStateAnnouncement(game, verbalMove(played));
      speechService.cancel('move');

      if (theoryMsg) {
        // Left theory — pause; do not call the engine until the user chooses.
        speak(playerAnnouncement);
        speak(theoryMsg);
        setStatus(theoryMsg);
        setPlayTurn('awaitingTheoryDecision');
        return;
      }

      speak(playerAnnouncement);
      setStatus(switchBanner ?? playerAnnouncement);

      if (game.isGameOver()) {
        setPlayTurn('finished', true);
      } else {
        setPlayTurn(
          opponentSearchTurn(
            opponentRef.current?.getTrainingState() ?? 'playingTheory',
          ),
        );
        opponentMoveRef.current();
      }
    },
    [
      setLastMove,
      setHeardText,
      syncState,
      emitEvent,
      gameRef,
      syncTheoryUi,
      speak,
      setStatus,
      setPlayTurn,
      opponentMoveRef,
      resetReviewAttempt,
      bumpReviewStats,
      applyAlternateSwitch,
      clearAssistBoard,
    ],
  );

  const undoMove = useCallback(() => {
    cancelPending();
    speechService.cancel('undo');

    const result = undoPlayerTurn(gameRef.current, playerColorRef.current);
    if (result.kind === 'noop') return;

    const kickoff = () => {
      const next = playTurnAfterUndo(result.needsOpponentKickoff);
      if (result.needsOpponentKickoff) {
        // Prefer repertoire reply if still in book after undo.
        const search = opponentSearchTurn(
          opponentRef.current?.getTrainingState() ?? 'playingTheory',
        );
        setPlayTurn(search);
        opponentMoveRef.current();
      } else {
        setPlayTurn(next);
      }
    };

    if (result.kind === 'undone-to-start') {
      opponentRef.current?.onUndo(0);
      syncTheoryUi();
      syncState();
      setLastMove(null);
      setHeardText('');
      setStatus(result.status);
      speak(result.speak);
      kickoff();
      return;
    }

    opponentRef.current?.onUndo(result.plyAfter);
    syncTheoryUi();
    syncState();
    setHeardText('');
    setLastMove(result.lastMove);
    setStatus(result.status);
    speak(result.speak);
    kickoff();
  }, [
    cancelPending,
    gameRef,
    playerColorRef,
    syncTheoryUi,
    syncState,
    setLastMove,
    setPlayTurn,
    setHeardText,
    setStatus,
    speak,
    opponentMoveRef,
  ]);

  const retryOpponentMove = useCallback(() => {
    if (gameRef.current.isGameOver()) return;
    const search = opponentSearchTurn(
      opponentRef.current?.getTrainingState() ?? 'engineContinuation',
    );
    setPlayTurn(search);
    opponentMoveRef.current();
  }, [gameRef, setPlayTurn, opponentMoveRef]);

  const applyUserMove = useCallback(
    (raw: string, source: MoveInputSource = 'voice') => {
      const result = applyUserMoveInput({
        raw,
        game: gameRef.current,
        mode: 'opening',
        waitingForUser,
        isOpponentThinking,
        source,
      });

      if (result.kind === 'command') {
        if (result.command === 'repeat') repeatLast();
        else if (result.command === 'summarize') summarizeGameHistory();
        else if (result.command === 'undo') undoMove();
        return;
      }

      speechService.cancel('move');
      if (result.kind === 'ignored-busy') return;

      setHeardText(result.heardText);

      if (result.kind === 'unrecognized') {
        setStatus(tMsg('game.unrecognized'));
        if (result.emitError) emitEvent('error', source);
        return;
      }
      if (result.kind === 'ambiguous') {
        setStatus(tMsg('game.ambiguous'));
        emitEvent('error', source);
        return;
      }
      if (result.kind === 'illegal') {
        setStatus(tMsg('game.illegal'));
        emitEvent('error', source);
        return;
      }

      finishPlayerMove(result.played, result.beforeFen, source);
    },
    [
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
      if (!waitingForUser || isOpponentThinking || game.isGameOver()) return false;
      const beforeFen = game.fen();
      try {
        const played = game.move({ from, to, promotion: 'q' }) as Move;
        finishPlayerMove(played, beforeFen, 'touch');
        return true;
      } catch {
        return false;
      }
    },
    [gameRef, waitingForUser, isOpponentThinking, finishPlayerMove],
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
      opponentRef.current?.newGame();
      speechService.cancel('new-game');
      gameRef.current.reset();
      resetUiForNewGame();
      setPhase('book');
      setTrainingState('playingTheory');
      setTheoryExit(null);
      setAssistArrow(null);
      setAssistBoardFen(null);
      resetOpeningReviewRecordedFlag();
      resetReviewAttempt();
      syncState();

      if (color === 'b') {
        setPlayTurn('playingRepertoireReply');
        setStatus(tMsg('game.opponentPreparing'));
        scheduleOpponentKickoff(OPPONENT_KICKOFF_DELAY_MS);
      } else {
        setPlayTurn('waitingForUser');
        setStatus(tMsg('game.yourTurn'));
      }
    },
    [
      cancelPending,
      gameRef,
      resetUiForNewGame,
      syncState,
      setPlayTurn,
      setStatus,
      scheduleOpponentKickoff,
      resetReviewAttempt,
    ],
  );

  const newGame = useCallback(() => {
    scoreRef.current?.retry();
    resetForColor(playerColorRef.current);
  }, [resetForColor, playerColorRef]);

  const restartLine = useCallback(() => {
    scoreRef.current?.retry();
    resetForColor(playerColorRef.current);
  }, [resetForColor, playerColorRef]);

  const persistReviewResult = useCallback(async () => {
    const attempt = reviewAttemptRef.current;
    if (!attempt || !persistRef.current) return;
    await persistRef.current(attempt.snapshot());
  }, []);

  const nextLine = useCallback(() => {
    const go = () => {
      if (onRequestNextLine) {
        onRequestNextLine();
        return;
      }
      scoreRef.current?.retry();
      resetForColor(playerColorRef.current);
    };
    if (trainingStateRef.current === 'lineComplete') {
      void persistReviewResult().finally(go);
      return;
    }
    go();
  }, [onRequestNextLine, persistReviewResult, resetForColor, playerColorRef]);

  const continueVsEngine = useCallback(() => {
    const opp = opponentRef.current;
    if (!opp) return;
    scoreEvent('interrupt');
    // Leave pedagogical theory board — explore from the real deviation.
    setAssistBoardFen(null);
    setAssistArrow(null);
    opp.continueVsEngine();
    syncTheoryUi();
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      // eslint-disable-next-line no-console
      console.log(
        `[openings] continueVsEngine strengthBand=${strengthBandId} label=${strengthBandLabel}`,
      );
    }
    const game = gameRef.current;
    if (game.isGameOver()) {
      setPlayTurn('finished', true);
      setStatus(tMsg('openings.theoryCompleteContinuing'));
      return;
    }
    setStatus(tMsg('openings.theoryCompleteContinuing'));
    speak(tMsg('openings.theoryCompleteContinuing'));
    // If it's the opponent's turn after the user's off-book move (or line end),
    // kick Stockfish. If it's the user's turn, wait for them.
    const turn = game.turn();
    if (turn === playerColorRef.current) {
      setPlayTurn('waitingForUser');
    } else {
      setPlayTurn('waitingForEngine');
      opponentMoveRef.current();
    }
  }, [
    scoreEvent,
    syncTheoryUi,
    strengthBandId,
    strengthBandLabel,
    gameRef,
    playerColorRef,
    setPlayTurn,
    setStatus,
    speak,
    opponentMoveRef,
  ]);

  const undoAndThinkAgain = useCallback(() => {
    const exit = opponentRef.current?.getTheoryExit();
    if (!exit || exit.kind !== 'player-deviation') return;
    cancelPending();
    speechService.cancel('undo');
    const result = undoPlayerTurn(gameRef.current, playerColorRef.current);
    if (result.kind === 'noop') return;
    opponentRef.current?.returnToTheory();
    setAssistBoardFen(null);
    setAssistArrow(null);
    syncTheoryUi();
    syncState();
    setHeardText('');
    setPlayTurn('waitingForUser');
    setLastMove(result.kind === 'undone-to-start' ? null : result.lastMove);
    setStatus(tMsg('game.yourTurn'));
    speak(tMsg('game.yourTurn'));
  }, [
    cancelPending,
    gameRef,
    playerColorRef,
    syncTheoryUi,
    syncState,
    setHeardText,
    setPlayTurn,
    setLastMove,
    setStatus,
    speak,
  ]);

  const resolveBookExpected = useCallback((): {
    san: string;
    from: string;
    to: string;
    ply: number;
    pathSans: readonly string[] | null;
  } | null => {
    const opp = opponentRef.current;
    if (!opp) return null;
    const exit = opp.getTheoryExit();
    const pathSans = trainingPathRef.current;
    const history = gameRef.current.history();

    const materialize = (fen: string, san: string, ply: number) => {
      try {
        const probe = new Chess(fen);
        const played = probe.move(san);
        if (!played) return null;
        return {
          san: played.san,
          from: played.from,
          to: played.to,
          ply,
          pathSans,
        };
      } catch {
        return null;
      }
    };

    // After a deviation the board still holds the wrong move — resolve against
    // the pre-move FEN via exit analysis. Before any error, peek the current fen.
    if (exit?.kind === 'player-deviation') {
      const expected = exit.analysis?.availableMoves ?? [];
      if (!expected.length) return null;
      const preferredSan = pathSans?.[exit.ply];
      const chosen =
        (preferredSan
          ? expected.find((move) => move.san === preferredSan)
          : undefined) ?? expected[0]!;
      // Board still holds the off-book move — reconstruct the pre-move FEN.
      const probe = new Chess(gameRef.current.fen());
      probe.undo();
      const fromUci = chosen.uci?.slice(0, 2);
      const toUci = chosen.uci?.slice(2, 4);
      if (fromUci && toUci && fromUci.length === 2 && toUci.length === 2) {
        return {
          san: chosen.san,
          from: fromUci,
          to: toUci,
          ply: exit.ply,
          pathSans,
        };
      }
      return materialize(probe.fen(), chosen.san, exit.ply);
    }

    if (opp.getTrainingState() !== 'playingTheory') return null;
    const fen = gameRef.current.fen();
    const expected = opp.peekBookMoves(fen);
    if (!expected.length) return null;
    const ply = history.length;
    const preferredSan = pathSans?.[ply];
    const chosen =
      (preferredSan
        ? expected.find((move) => move.san === preferredSan)
        : undefined) ?? expected[0]!;
    return materialize(fen, chosen.san, ply);
  }, [gameRef]);

  const hintExpectedMove = useCallback((): {
    label: string;
    cue: string;
    from: string;
    to: string;
    comment: string | null;
  } | null => {
    const resolved = resolveBookExpected();
    if (!resolved) return null;
    const { san, from, to, ply, pathSans } = resolved;
    const notation = preferencesStore.getPreferences().chessNotation;
    const label = formatSanForDisplay(san, notation);
    if (!reviewAttemptRef.current) resetReviewAttempt();
    reviewAttemptRef.current?.markHint(ply);
    scoreRef.current?.observe('hint', { ply, detail: 'basic' });
    bumpReviewStats();
    const commentLine =
      pathSans && pathSans.length > ply
        ? pathSans.slice(0, ply + 1)
        : [...gameRef.current.history().slice(0, ply), san];
    const comment = resolvedCommentOnReviewedLinePly(
      sourcePgn,
      commentLine,
      ply,
      reviewFileId,
    );
    // Lot 04 level 1: piece only — no destination arrow.
    setAssistArrow(null);
    const pieceKey = assistPieceMessageKey(pieceKindFromSan(san));
    const cue = tMsg(pieceKey as 'openings.assistPiecePawn');
    setStatus(tMsg('openings.assistHintStatus', { cue }));
    return {
      label,
      cue,
      from,
      to,
      comment,
    };
  }, [
    bumpReviewStats,
    gameRef,
    resetReviewAttempt,
    resolveBookExpected,
    reviewFileId,
    setStatus,
    sourcePgn,
  ]);

  const showPreciseHint = useCallback((): {
    label: string;
    cue: string;
    from: string;
    to: string;
    comment: string | null;
  } | null => {
    const resolved = resolveBookExpected();
    if (!resolved) return null;
    const { san, from, to, ply, pathSans } = resolved;
    const notation = preferencesStore.getPreferences().chessNotation;
    const label = formatSanForDisplay(san, notation);
    if (!reviewAttemptRef.current) resetReviewAttempt();
    reviewAttemptRef.current?.markHint(ply);
    scoreRef.current?.observe('hint', { ply, detail: 'precise' });
    bumpReviewStats();
    const commentLine =
      pathSans && pathSans.length > ply
        ? pathSans.slice(0, ply + 1)
        : [...gameRef.current.history().slice(0, ply), san];
    const comment = resolvedCommentOnReviewedLinePly(
      sourcePgn,
      commentLine,
      ply,
      reviewFileId,
    );
    setAssistArrow({ from, to, kind: 'hint' });
    const pieceKey = assistPieceNameKey(pieceKindFromSan(san));
    const piece = tMsg(pieceKey as 'openings.assistPieceNamePawn');
    const cue = tMsg('openings.assistPreciseHintStatus', { piece, square: to });
    setStatus(cue);
    // Lot 04 L2: never put the exact SAN in the label (that is L3).
    return { label: '', cue, from, to, comment };
  }, [
    bumpReviewStats,
    gameRef,
    resetReviewAttempt,
    resolveBookExpected,
    reviewFileId,
    setStatus,
    sourcePgn,
  ]);

  const showExpectedMove = useCallback((): {
    label: string;
    from: string;
    to: string;
    comment: string | null;
  } | null => {
    const resolved = resolveBookExpected();
    if (!resolved) return null;
    const { san, from, to, ply, pathSans } = resolved;
    const notation = preferencesStore.getPreferences().chessNotation;
    const label = formatSanForDisplay(san, notation);
    if (!reviewAttemptRef.current) resetReviewAttempt();
    reviewAttemptRef.current?.markReveal(ply);
    scoreRef.current?.observe('reveal', { ply, detail: 'move' });
    bumpReviewStats();
    const commentLine =
      pathSans && pathSans.length > ply
        ? pathSans.slice(0, ply + 1)
        : [...gameRef.current.history().slice(0, ply), san];
    const comment = resolvedCommentOnReviewedLinePly(
      sourcePgn,
      commentLine,
      ply,
      reviewFileId,
    );
    setAssistArrow({ from, to, kind: 'reveal-move' });
    // Pedagogical board: always the theory position before the expected move
    // (undo the off-book ply when the live board still holds the error).
    try {
      const probe = new Chess(gameRef.current.fen());
      const exit = opponentRef.current?.getTheoryExit();
      if (exit?.kind === 'player-deviation') {
        probe.undo();
      }
      setAssistBoardFen(probe.fen());
    } catch {
      setAssistBoardFen(null);
    }
    setStatus(tMsg('openings.expectedMove', { move: label }));
    return { label, from, to, comment };
  }, [
    bumpReviewStats,
    gameRef,
    resetReviewAttempt,
    resolveBookExpected,
    reviewFileId,
    setStatus,
    sourcePgn,
  ]);

  const markContinuationRevealed = useCallback(() => {
    if (!reviewAttemptRef.current) resetReviewAttempt();
    reviewAttemptRef.current?.markContinuationRevealed();
    const ply = opponentRef.current?.getTheoryExit()?.ply ?? gameRef.current.history().length;
    scoreRef.current?.observe('reveal', { ply, detail: 'line' });
    bumpReviewStats();
  }, [bumpReviewStats, gameRef, resetReviewAttempt]);

  const restoreReviewAttempt = useCallback(
    (snap: Partial<OpeningReviewAttemptSnapshot>) => {
      if (!reviewAttemptRef.current) resetReviewAttempt();
      reviewAttemptRef.current?.restoreFromSnapshot(snap);
      bumpReviewStats();
    },
    [bumpReviewStats, resetReviewAttempt],
  );

  const getFinalLineComment = useCallback((): string | null => {
    const pathSans = trainingPathRef.current;
    if (!pathSans?.length) return null;
    return resolvedFinalLineComment(sourcePgn, pathSans, reviewFileId);
  }, [reviewFileId, sourcePgn]);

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
    const opening = identifyOpeningFromSans(game.history());
    const exit = opponentRef.current?.getTheoryExit() ?? null;
    const result = resultFromGame({
      isGameOver: game.isGameOver(),
      isCheckmate: game.isCheckmate(),
      turn: game.turn(),
      isDraw: game.isDraw(),
    });

    const whiteName = playerColorRef.current === 'w' ? 'Joueur' : repertoireName;
    const blackName = playerColorRef.current === 'b' ? 'Joueur' : repertoireName;

    return exportOpeningPlayedPgn({
      headers: {
        Event: tMsg('openings.pgnEvent'),
        White: whiteName,
        Black: blackName,
        Result: result,
        Opening: opening?.name ?? repertoireName,
        Eco: opening?.eco,
        Repertoire: repertoireName,
      },
      moves,
      sourcePgn,
      commentAfterPly: exit ? { ply: exit.ply, text: exit.pgnComment } : undefined,
    });
  }, [gameRef, playerColorRef, repertoireName, sourcePgn]);

  const exportPgn = useCallback(() => buildPgn(), [buildPgn]);
  const downloadPgn = useCallback(() => {
    return requestPgnExport(anyChessPgnFilename(), buildPgn());
  }, [buildPgn]);

  useEffect(() => {
    if (ready && repertoire) {
      resetForColor(playerColorRef.current);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, repertoire]);

  return (
    <OpeningGameContext.Provider
      value={{
        board,
        history,
        status,
        heardText,
        lastMove,
        isGameOver,
        waitingForUser,
        isOpponentThinking,
        playTurn,
        playerColor,
        moveEvent,
        isSpeaking,
        phase,
        trainingState,
        theoryExit,
        repertoireName,
        openingLabel,
        variantSwitchBanner,
        clearVariantSwitchBanner,
        strengthBandId,
        setStrengthBandId,
        strengthBandLabel,
        ready,
        loadError,
        applyUserMove,
        movePieceBySquare,
        getLegalDestinations,
        newGame,
        changeColor,
        repeatLast,
        summarizeGame: summarizeGameHistory,
        undoMove,
        retryOpponentMove,
        continueVsEngine,
        undoAndThinkAgain,
        hintExpectedMove,
        showPreciseHint,
        showExpectedMove,
        markContinuationRevealed,
        restoreReviewAttempt,
        assistArrow,
        assistBoardFen,
        clearAssistBoard,
        reviewStats,
        scoreEpisodeId,
        scoreLineRef: scoreTarget,
        getFinalLineComment,
        persistReviewResult,
        restartLine,
        nextLine,
        exportPgn,
        downloadPgn,
      }}
    >
      {children}
    </OpeningGameContext.Provider>
  );
}

export function useOpeningGame(): OpeningGameContextValue {
  const ctx = useContext(OpeningGameContext);
  if (!ctx) throw new Error('useOpeningGame must be used within OpeningGameProvider');
  return ctx;
}

