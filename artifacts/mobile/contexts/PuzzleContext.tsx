/**
 * React wrapper around PuzzleSession for visual / blind puzzle modes.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Chess } from 'chess.js';
import type { Move, Square } from 'chess.js';
import { verbalMove } from '@/lib/chessParser';
import { parseChessVoice } from '@/lib/voice';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { speechService } from '@/services/SpeechService';
import { audioSettings } from '@/services/AudioSettings';
import { preferencesStore } from '@/lib/preferences';
import {
  formatSanForDisplay,
  formatSanLineForDisplay,
} from '@/lib/chess/notation';
import { tMsg } from '@/lib/i18n';
import {
  DEFAULT_PUZZLE_FILTERS,
  DEFAULT_PUZZLE_RATING_BAND_ID,
  DEFAULT_PIECE_COUNT_BAND_ID,
  PIECE_COUNT_BANDS,
  PUZZLE_RATING_BANDS,
  PuzzleSession,
  type PuzzleSessionSnapshot,
  PuzzleSolutionReplay,
  narratePosition,
  narratePositionSpoken,
  puzzleAttemptStore,
  puzzleHistoryStorage,
  puzzleRepository,
  puzzleStreakStore,
  newPuzzleAttemptId,
  type PuzzleAttemptCommit,
  type PuzzleHistoryRecord,
  selectPuzzle,
  filterBoardPieces,
  type LocalPuzzle,
  type PuzzleAttemptOutcome,
  type PuzzleAttemptResult,
  type PuzzleAttemptStats,
  type PuzzleFilters,
  type PuzzleOrientation,
  type PuzzlePhase,
  type PuzzleReplayMove,
  type PuzzleSubmode,
  type PieceRevealFilter,
  isCleanPuzzleSolve,
} from '@/lib/puzzles';
import { puzzleStreakBandId } from '@/lib/puzzles/streakBand';
import { usePersistedActivity } from '@/hooks/usePersistedActivity';
import { useActiveSessionBack } from '@/hooks/useActiveSessionBack';

export type PuzzleSpokenResult =
  | PuzzleAttemptResult
  | 'command'
  | 'idle';

const DEFAULT_RATING_BAND_ID = DEFAULT_PUZZLE_RATING_BAND_ID;
const DEFAULT_PIECE_BAND_ID = DEFAULT_PIECE_COUNT_BAND_ID;

interface PuzzleContextValue {
  phase: PuzzlePhase;
  submode: PuzzleSubmode | null;
  filters: PuzzleFilters;
  ratingBandId: string;
  pieceCountBandId: string;
  streakBandId: string;
  currentStreak: number;
  puzzle: LocalPuzzle | null;
  stats: PuzzleAttemptStats | null;
  board: (BoardPiece | null)[][];
  displayBoard: (BoardPiece | null)[][];
  lastMove: LastMove | null;
  orientation: PuzzleOrientation;
  sideToMove: 'w' | 'b';
  /** Live FEN for chess-move keypad promotion detection. */
  currentFen: string;
  boardVisible: boolean;
  pieceRevealFilter: PieceRevealFilter;
  /** Blind toggles — board is mounted only when at least one is true. */
  whitePiecesShown: boolean;
  blackPiecesShown: boolean;
  isPreviewing: boolean;
  isReplaying: boolean;
  isSpeaking: boolean;
  lastFeedback: string | null;
  solutionLine: string | null;
  nextMoveHint: string | null;
  positionNarration: string | null;
  loadError: string | null;
  persistError: string | null;
  retryPersist: () => Promise<void>;
  setFilters: (partial: Partial<PuzzleFilters>) => void;
  setRatingBand: (bandId: string) => void;
  setPieceCountBand: (bandId: string) => void;
  selectSubmode: (m: PuzzleSubmode) => void;
  backToHub: () => void;
  backToSettings: () => void;
  startPuzzle: () => Promise<void>;
  nextPuzzle: () => Promise<void>;
  retry: () => void;
  revealSolution: () => void;
  revealNextMove: () => void;
  revealWhitePieces: () => void;
  revealBlackPieces: () => void;
  repeatPosition: () => void;
  getLegalDestinations: (square: string) => string[];
  attemptBoardMove: (from: string, to: string) => PuzzleAttemptResult | 'idle';
  applySpokenMove: (raw: string) => PuzzleSpokenResult;
}

const PuzzleContext = createContext<PuzzleContextValue | null>(null);

const PREVIEW_WRONG_MS = 1000;

function filtersFromBands(
  ratingBandId: string,
  pieceCountBandId: string,
  submode: PuzzleSubmode | null,
): PuzzleFilters {
  const rating =
    PUZZLE_RATING_BANDS.find((b) => b.id === ratingBandId) ??
    PUZZLE_RATING_BANDS.find((b) => b.id === DEFAULT_RATING_BAND_ID)!;
  const piece =
    PIECE_COUNT_BANDS.find((b) => b.id === pieceCountBandId) ??
    PIECE_COUNT_BANDS.find((b) => b.id === DEFAULT_PIECE_BAND_ID)!;

  const filters: PuzzleFilters = {
    ...DEFAULT_PUZZLE_FILTERS,
    ratingMin: rating.ratingMin,
    ratingMax: rating.ratingMax,
    pieceCountMin: null,
    pieceCountMax: null,
  };

  if (submode === 'blind' && piece.id !== 'all') {
    filters.pieceCountMin = piece.min;
    filters.pieceCountMax = piece.max;
  }

  return filters;
}

export function PuzzleProvider({ children }: { children: React.ReactNode }) {
  const params = useLocalSearchParams<{ sessionId?: string }>();
  const resumeSessionId =
    typeof params.sessionId === 'string' ? params.sessionId : undefined;
  const sessionIdRef = useRef('');
  const sessionRef = useRef(new PuzzleSession());
  const replayRef = useRef(new PuzzleSolutionReplay());
  const submodeRef = useRef<PuzzleSubmode | null>(null);
  const streakBandRef = useRef(DEFAULT_RATING_BAND_ID);
  const streakRecordedRef = useRef(false);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAttemptRef = useRef<{
    attempt: PuzzleAttemptCommit;
    commit: typeof puzzleAttemptStore.commit;
    previousIdReady: boolean;
  } | null>(null);
  const lastAttemptIdRef = useRef<string | null>(null);
  const persistTailRef = useRef(Promise.resolve());

  const [phase, setPhase] = useState<PuzzlePhase>('hub');
  const [submode, setSubmode] = useState<PuzzleSubmode | null>(null);
  const [ratingBandId, setRatingBandId] = useState(DEFAULT_RATING_BAND_ID);
  const [pieceCountBandId, setPieceCountBandId] = useState(DEFAULT_PIECE_BAND_ID);
  const [filters, setFiltersState] = useState<PuzzleFilters>(() =>
    filtersFromBands(DEFAULT_RATING_BAND_ID, DEFAULT_PIECE_BAND_ID, null),
  );
  const [currentStreak, setCurrentStreak] = useState(0);
  const [puzzle, setPuzzle] = useState<LocalPuzzle | null>(null);
  const [stats, setStats] = useState<PuzzleAttemptStats | null>(null);
  const [board, setBoard] = useState<(BoardPiece | null)[][]>(() =>
    new Chess().board() as (BoardPiece | null)[][],
  );
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [orientation, setOrientation] = useState<PuzzleOrientation>('w');
  const [sideToMove, setSideToMove] = useState<'w' | 'b'>('w');
  const [currentFen, setCurrentFen] = useState(() => new Chess().fen());
  const [boardVisible, setBoardVisible] = useState(true);
  const [pieceRevealFilter, setPieceRevealFilter] = useState<PieceRevealFilter>('all');
  const [whitePiecesShown, setWhitePiecesShown] = useState(false);
  const [blackPiecesShown, setBlackPiecesShown] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);
  const [solutionLine, setSolutionLine] = useState<string | null>(null);
  const [nextMoveHint, setNextMoveHint] = useState<string | null>(null);
  const [positionNarration, setPositionNarration] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [persistError, setPersistError] = useState<string | null>(null);

  const streakBandId = useMemo(
    () => puzzleStreakBandId(ratingBandId, pieceCountBandId, submode),
    [ratingBandId, pieceCountBandId, submode],
  );

  useEffect(() => {
    streakBandRef.current = streakBandId;
  }, [streakBandId]);

  const clearPreviewTimer = useCallback(() => {
    if (previewTimerRef.current != null) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  const resetPresentation = useCallback(() => {
    clearPreviewTimer();
    setIsPreviewing(false);
    setWhitePiecesShown(false);
    setBlackPiecesShown(false);
    setPieceRevealFilter('all');
  }, [clearPreviewTimer]);

  useEffect(() => {
    if (submode !== 'blind') return;
    if (whitePiecesShown && blackPiecesShown) {
      setPieceRevealFilter('all');
      setBoardVisible(true);
    } else if (whitePiecesShown) {
      setPieceRevealFilter('white');
      setBoardVisible(true);
    } else if (blackPiecesShown) {
      setPieceRevealFilter('black');
      setBoardVisible(true);
    } else {
      setPieceRevealFilter('hidden');
      setBoardVisible(false);
    }
  }, [submode, whitePiecesShown, blackPiecesShown]);

  const syncFromSession = useCallback(() => {
    const session = sessionRef.current;
    if (!session.isLoaded) return;
    setBoard(session.getChess().board() as (BoardPiece | null)[][]);
    setCurrentFen(session.getFen());
    setSideToMove(session.getSideToMove());
    setOrientation(session.getOrientation());
    setStats(session.getStats());
  }, []);

  const displayBoard = useMemo(() => {
    if (submode !== 'blind') return board;
    if (whitePiecesShown && blackPiecesShown) return board;
    if (whitePiecesShown) return filterBoardPieces(board, 'white');
    if (blackPiecesShown) return filterBoardPieces(board, 'black');
    return filterBoardPieces(board, 'hidden');
  }, [board, submode, whitePiecesShown, blackPiecesShown]);

  useEffect(() => {
    submodeRef.current = submode;
  }, [submode]);

  useEffect(() => {
    audioSettings.ensureLoaded().catch(() => {});
    const unsub = speechService.onSpeakingChange(setIsSpeaking);
    puzzleStreakStore
      .getSnapshot()
      .then((snap) => {
        setCurrentStreak(snap.currentByBand[streakBandRef.current] ?? 0);
      })
      .catch(() => {
        setPersistError(tMsg('puzzle.persistFailed'));
      });
    puzzleAttemptStore
      .getLastAttemptId()
      .then((id) => {
        lastAttemptIdRef.current = id;
      })
      .catch(() => {
        setPersistError(tMsg('puzzle.persistFailed'));
      });
    return () => {
      unsub();
      speechService.stop();
      replayRef.current.cancel();
      clearPreviewTimer();
    };
  }, [clearPreviewTimer]);

  useEffect(() => {
    puzzleStreakStore
      .getSnapshot()
      .then((snap) => {
        setCurrentStreak(snap.currentByBand[streakBandId] ?? 0);
      })
      .catch(() => {
        setPersistError(tMsg('puzzle.persistFailed'));
      });
  }, [streakBandId]);

  const markHelp = useCallback((key: keyof PuzzleAttemptStats['helps']) => {
    const session = sessionRef.current;
    if (!session.isLoaded) return;
    const next = session.getStats();
    if (next.helps[key]) return;
    next.helps[key] = true;
    session.setStats(next);
    setStats(session.getStats());
  }, []);

  const commitPendingAttempt = useCallback(async (): Promise<boolean> => {
    const pending = pendingAttemptRef.current;
    if (!pending) return true;
    try {
      if (!pending.previousIdReady) {
        lastAttemptIdRef.current = await puzzleAttemptStore.getLastAttemptId();
        pending.attempt.expectedPreviousAttemptId = lastAttemptIdRef.current;
        pending.previousIdReady = true;
      }
      const result = await pending.commit({
        ...pending.attempt,
        expectedPreviousAttemptId: lastAttemptIdRef.current,
      });
      lastAttemptIdRef.current = pending.attempt.attemptId;
      pendingAttemptRef.current = null;
      if (result.streak) setCurrentStreak(result.streak.current);
      try {
        const snap = await puzzleStreakStore.getSnapshot();
        setCurrentStreak(snap.currentByBand[streakBandRef.current] ?? result.streak?.current ?? 0);
      } catch {
        if (result.streak) setCurrentStreak(result.streak.current);
      }
      setPersistError(null);
      return true;
    } catch {
      setPersistError(tMsg('puzzle.persistFailed'));
      return false;
    }
  }, []);

  const waitForPuzzlePersist = useCallback(async (): Promise<boolean> => {
    await persistTailRef.current;
    return commitPendingAttempt();
  }, [commitPendingAttempt]);

  const retryPersist = useCallback(async () => {
    await waitForPuzzlePersist();
  }, [waitForPuzzlePersist]);

  const persistFinishedAttempt = useCallback(
    (history: PuzzleHistoryRecord | null, solved: boolean | null) => {
      const run = persistTailRef.current.then(async () => {
        if (pendingAttemptRef.current && !(await commitPendingAttempt())) return;
        const puzzleId = history?.puzzleId ?? sessionRef.current.currentPuzzle?.id ?? null;
        pendingAttemptRef.current = {
          attempt: {
            attemptId: newPuzzleAttemptId(),
            recentId: puzzleId,
            history,
            streak: solved == null ? null : { bandId: streakBandRef.current, solved },
          },
          commit: puzzleAttemptStore.commit,
          previousIdReady: false,
        };
        await commitPendingAttempt();
      });
      persistTailRef.current = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    [commitPendingAttempt],
  );

  const recordStreak = useCallback(async (solved: boolean) => {
    if (streakRecordedRef.current) return;
    streakRecordedRef.current = true;
    await persistFinishedAttempt(null, solved);
  }, [persistFinishedAttempt]);

  const showWrongMovePreview = useCallback(
    (from: string, to: string) => {
      const session = sessionRef.current;
      if (!session.isLoaded) return;
      const clone = new Chess(session.getFen());
      try {
        const played = clone.move({ from, to, promotion: 'q' }) as Move;
        clearPreviewTimer();
        setIsPreviewing(true);
        setBoard(clone.board() as (BoardPiece | null)[][]);
        setCurrentFen(clone.fen());
        setLastMove({ from: played.from, to: played.to });
        previewTimerRef.current = setTimeout(() => {
          previewTimerRef.current = null;
          setIsPreviewing(false);
          setLastMove(null);
          syncFromSession();
        }, PREVIEW_WRONG_MS);
      } catch {
        syncFromSession();
      }
    },
    [clearPreviewTimer, syncFromSession],
  );

  const setFilters = useCallback((partial: Partial<PuzzleFilters>) => {
    setFiltersState((prev) => ({ ...prev, ...partial }));
  }, []);

  const setRatingBand = useCallback(
    (bandId: string) => {
      setRatingBandId(bandId);
      setFiltersState(filtersFromBands(bandId, pieceCountBandId, submodeRef.current));
      setLoadError(null);
    },
    [pieceCountBandId],
  );

  const setPieceCountBand = useCallback(
    (bandId: string) => {
      setPieceCountBandId(bandId);
      setFiltersState(filtersFromBands(ratingBandId, bandId, submodeRef.current));
      setLoadError(null);
    },
    [ratingBandId],
  );

  const selectSubmode = useCallback(
    (m: PuzzleSubmode) => {
      const prefs = preferencesStore.getPreferences();
      const defaultBand =
        m === 'visual'
          ? prefs.visualProblemDifficulty
          : prefs.blindProblemDifficulty;
      const bandId =
        PUZZLE_RATING_BANDS.some((b) => b.id === defaultBand)
          ? defaultBand
          : DEFAULT_PUZZLE_RATING_BAND_ID;

      submodeRef.current = m;
      setSubmode(m);
      setRatingBandId(bandId);
      setBoardVisible(m === 'visual');
      setLastFeedback(null);
      setLoadError(null);
      setFiltersState(filtersFromBands(bandId, pieceCountBandId, m));
      setPhase('settings');
    },
    [pieceCountBandId],
  );

  const backToSettings = useCallback(() => {
    speechService.stop();
    replayRef.current.cancel();
    resetPresentation();
    setIsReplaying(false);
    setPhase('settings');
    setPuzzle(null);
    setStats(null);
    setLastMove(null);
    setLastFeedback(null);
    setSolutionLine(null);
    setNextMoveHint(null);
    setPositionNarration(null);
    setLoadError(null);
  }, [resetPresentation]);

  const resetToHub = useCallback(() => {
    if (sessionRef.current.isLoaded && !streakRecordedRef.current) {
      void recordStreak(false);
    } else {
      void retryPersist();
    }
    speechService.stop();
    replayRef.current.cancel();
    resetPresentation();
    setIsReplaying(false);
    setSubmode(null);
    submodeRef.current = null;
    setPhase('hub');
    setPuzzle(null);
    setStats(null);
    setLastMove(null);
    setLastFeedback(null);
    setSolutionLine(null);
    setNextMoveHint(null);
    setPositionNarration(null);
    setLoadError(null);
    setBoardVisible(true);
    setBoard(new Chess().board() as (BoardPiece | null)[][]);
    setCurrentFen(new Chess().fen());
    setFiltersState(filtersFromBands(ratingBandId, pieceCountBandId, null));
  }, [recordStreak, resetPresentation, retryPersist, ratingBandId, pieceCountBandId]);

  const backToHub = useActiveSessionBack({
    sessionActive: phase === 'playing' || phase === 'solution-replay',
    kind: 'exercice',
    activityId: sessionIdRef.current,
    onLeave: resetToHub,
    onNavigateBack: resetToHub,
  });

  const announceBlindPosition = useCallback((fen: string, opts?: { flush?: boolean }) => {
    const text = narratePosition(fen);
    setPositionNarration(text);
    speechService.speak(narratePositionSpoken(fen), {
      flush: opts?.flush ?? true,
    });
  }, []);

  const refreshBlindNarrationSilent = useCallback((fen: string) => {
    if (submodeRef.current !== 'blind') return;
    setPositionNarration(narratePosition(fen));
  }, []);

  const finishSolved = useCallback(() => {
    const finalStats = sessionRef.current.getFinalStats();
    setStats(finalStats);
    // Results always show the full current position for review.
    setWhitePiecesShown(true);
    setBlackPiecesShown(true);
    setBoardVisible(true);
    setPieceRevealFilter('all');
    setPhase('results');
    const clean = isCleanPuzzleSolve(finalStats);
    const title = clean ? tMsg('puzzle.solved') : tMsg('puzzle.solvedWithHelp');
    setLastFeedback(title);
    speechService.speak(title, { flush: true });
    // Assisted solve: keep current streak (neither increment nor reset).
    streakRecordedRef.current = true;

    const p = sessionRef.current.currentPuzzle;
    void persistFinishedAttempt(
      p
        ? {
            puzzleId: p.id,
            playedAt: new Date().toISOString(),
            solved: finalStats.solved,
            solvedWithoutHelp: finalStats.solvedWithoutHelp,
            firstAttemptSuccess: finalStats.firstAttemptSuccess,
            wrongChessMoves: finalStats.wrongChessMoves,
            recognitionFailures: finalStats.recognitionFailures,
            solutionRequested: finalStats.solutionRequested,
            themes: p.themes,
            rating: p.rating,
          }
        : null,
      clean ? true : null,
    );
  }, [persistFinishedAttempt]);

  const applyOutcome = useCallback(
    (outcome: PuzzleAttemptOutcome, preview?: { from: string; to: string }) => {
      const { result, userMove, opponentMove } = outcome;

      if (result === 'illegal') {
        const msg = tMsg('puzzle.illegal');
        setLastFeedback(msg);
        speechService.speak(msg, { flush: true });
        return;
      }
      if (result === 'wrong-legal') {
        const msg = tMsg('puzzle.incorrect');
        setLastFeedback(msg);
        speechService.speak(msg, { flush: true });
        if (preview && submodeRef.current === 'visual' && !isPreviewing) {
          showWrongMovePreview(preview.from, preview.to);
        } else {
          syncFromSession();
        }
        return;
      }

      syncFromSession();
      if (result === 'correct' || result === 'complete') {
        setNextMoveHint(null);
        const notation = preferencesStore.getPreferences().chessNotation;
        const userSan = userMove
          ? formatSanForDisplay(userMove.san, notation)
          : null;
        const opponentSan = opponentMove
          ? formatSanForDisplay(opponentMove.san, notation)
          : null;

        if (userMove) setLastMove({ from: userMove.from, to: userMove.to });

        if (opponentMove && userMove && userSan && opponentSan) {
          setLastMove({ from: opponentMove.from, to: opponentMove.to });
          const announce = tMsg('puzzle.plyAnnounce', {
            user: userSan,
            opponent: opponentSan,
          });
          setLastFeedback(announce);
          speechService.speak(
            tMsg('puzzle.plyAnnounce', {
              user: verbalMove(userMove),
              opponent: verbalMove(opponentMove),
            }),
            { flush: true },
          );
        } else if (userMove && userSan) {
          const announce = tMsg('puzzle.plyAnnounceNoReply', { user: userSan });
          setLastFeedback(
            result === 'complete' ? tMsg('puzzle.solved') : announce,
          );
          if (userMove) {
            speechService.speak(
              tMsg('puzzle.plyAnnounceNoReply', {
                user: verbalMove(userMove),
              }),
              { flush: true },
            );
          }
        } else {
          setLastFeedback(
            result === 'complete' ? tMsg('puzzle.solved') : tMsg('puzzle.correct'),
          );
        }

        // Blind narration always mirrors the live session FEN (single source of truth).
        refreshBlindNarrationSilent(sessionRef.current.getFen());

        if (result === 'complete') finishSolved();
      }
    },
    [
      finishSolved,
      isPreviewing,
      showWrongMovePreview,
      syncFromSession,
      refreshBlindNarrationSilent,
    ],
  );

  const beginPuzzle = useCallback(
    async (chosen: LocalPuzzle) => {
      streakRecordedRef.current = false;
      speechService.stop();
      replayRef.current.cancel();
      resetPresentation();
      setIsReplaying(false);
      setLoadError(null);
      setSolutionLine(null);
      setNextMoveHint(null);
      setLastFeedback(null);

      try {
        const snap = sessionRef.current.load(chosen);
        setPuzzle(chosen);
        setLastMove(null);
        syncFromSession();
        setPhase('playing');

        const mode = submodeRef.current;
        if (mode === 'blind') {
          setWhitePiecesShown(false);
          setBlackPiecesShown(false);
          setBoardVisible(false);
          setPieceRevealFilter('hidden');
          const camp =
            snap.orientation === 'w'
              ? tMsg('puzzle.youPlayWhite')
              : tMsg('puzzle.youPlayBlack');
          setLastFeedback(camp);
          speechService.speak(camp, { flush: true });
          // Queue position after camp so both are heard (no second flush).
          announceBlindPosition(snap.startFen, { flush: false });
        } else {
          setWhitePiecesShown(false);
          setBlackPiecesShown(false);
          setBoardVisible(true);
          setPieceRevealFilter('all');
          setPositionNarration(null);
          const turn =
            snap.sideToMove === 'w'
              ? tMsg('puzzle.sideWhite')
              : tMsg('puzzle.sideBlack');
          setLastFeedback(turn);
          speechService.speak(turn, { flush: true });
        }

        await puzzleHistoryStorage.pushRecentId(chosen.id);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
        setPhase('hub');
      }
    },
    [announceBlindPosition, resetPresentation, syncFromSession],
  );

  const startPuzzle = useCallback(async () => {
    if (!submodeRef.current) return;
    if (!(await waitForPuzzlePersist())) return;
    setLoadError(null);
    const recent = await puzzleHistoryStorage.getRecentIds();
    const chosen = selectPuzzle({
      filters,
      excludeIds: recent,
      repository: puzzleRepository,
    });
    if (!chosen) {
      setLoadError(tMsg('puzzle.noMatch'));
      return;
    }
    await beginPuzzle(chosen);
  }, [filters, beginPuzzle, waitForPuzzlePersist]);

  const nextPuzzle = useCallback(async () => {
    if (!(await waitForPuzzlePersist())) return;
    await startPuzzle();
  }, [waitForPuzzlePersist, startPuzzle]);

  const retry = useCallback(() => {
    const p = sessionRef.current.currentPuzzle;
    if (!p) return;
    void waitForPuzzlePersist().then((saved) => {
      if (!saved) return;
      streakRecordedRef.current = false;
      speechService.stop();
      replayRef.current.cancel();
      resetPresentation();
      setIsReplaying(false);
      setSolutionLine(null);
      setNextMoveHint(null);
      setLastFeedback(null);
      beginPuzzle(p).catch(() => {});
    });
  }, [beginPuzzle, waitForPuzzlePersist, resetPresentation]);

  const repeatPosition = useCallback(() => {
    const session = sessionRef.current;
    if (!session.isLoaded || phase !== 'playing') return;
    // Free action — tracked for analytics only; never an index / streak penalty.
    markHelp('positionRepeat');
    announceBlindPosition(session.getFen());
    setLastFeedback(tMsg('puzzle.repeated'));
  }, [announceBlindPosition, markHelp, phase]);

  const togglePieceReveal = useCallback(
    (color: 'white' | 'black') => {
      if (submodeRef.current !== 'blind' || phase !== 'playing') return;
      const session = sessionRef.current;
      if (!session.isLoaded) return;
      const key = color === 'white' ? 'whiteReveal' : 'blackReveal';
      // First activation counts as one index; re-toggles do not.
      markHelp(key);
      if (color === 'white') setWhitePiecesShown((prev) => !prev);
      else setBlackPiecesShown((prev) => !prev);
    },
    [markHelp, phase],
  );

  const revealWhitePieces = useCallback(() => togglePieceReveal('white'), [togglePieceReveal]);
  const revealBlackPieces = useCallback(() => togglePieceReveal('black'), [togglePieceReveal]);

  const revealNextMove = useCallback(() => {
    const session = sessionRef.current;
    if (!session.isLoaded || phase !== 'playing') return;
    const next = session.peekNextMove();
    if (!next) return;
    const current = session.getStats();
    current.helps.nextMove = true;
    current.nextMoveUses = (current.nextMoveUses ?? 0) + 1;
    session.setStats(current);
    setStats(session.getStats());
    const { chessNotation } = preferencesStore.getPreferences();
    const displaySan = formatSanForDisplay(next.san, chessNotation);
    const hint = tMsg('puzzle.nextMove', { san: displaySan });
    setNextMoveHint(hint);
    setLastFeedback(hint);
    speechService.speak(tMsg('puzzle.nextMove', { san: next.verbal }), {
      flush: true,
    });
  }, [phase]);

  const revealSolution = useCallback(() => {
    const session = sessionRef.current;
    if (!session.isLoaded) return;
    if (phase !== 'playing' && phase !== 'results') return;

    speechService.stop();
    replayRef.current.cancel();
    resetPresentation();
    markHelp('solution');
    setNextMoveHint(null);

    const line = session.requestSolution();
    const fullLine = session.getUserFacingSolutionLine();
    const solutionText = fullLine || line;
    setSolutionLine(solutionText);
    setStats(session.getStats());
    const { chessNotation } = preferencesStore.getPreferences();
    const displayLine = formatSanLineForDisplay(solutionText, chessNotation);
    setLastFeedback(`${tMsg('puzzle.solution')}:\n${displayLine}`);

    session.resetToStart();
    setLastMove(null);
    syncFromSession();
    setWhitePiecesShown(true);
    setBlackPiecesShown(true);
    setBoardVisible(true);
    setPieceRevealFilter('all');
    setPhase('solution-replay');
    setIsReplaying(true);

    const moves = session.buildSolutionReplayMoves();
    const game = session.getChess();

    replayRef.current.start(moves, {
      onMove: (m: PuzzleReplayMove) => {
        try {
          const played = game.move({
            from: m.from,
            to: m.to,
            promotion: m.promotion || 'q',
          }) as Move;
          setLastMove({ from: played.from, to: played.to });
          setBoard(game.board() as (BoardPiece | null)[][]);
          setCurrentFen(game.fen());
          setSideToMove(game.turn());
          speechService.speak(m.verbal, { flush: false });
        } catch {
          /* ignore */
        }
      },
      onComplete: () => {
        setIsReplaying(false);
        setPhase('results');
        setStats(session.getFinalStats());
        setLastFeedback(tMsg('puzzle.unsolved'));
        streakRecordedRef.current = true;
        const p = session.currentPuzzle;
        const finalStats = session.getFinalStats();
        void persistFinishedAttempt(
          p
            ? {
                puzzleId: p.id,
                playedAt: new Date().toISOString(),
                solved: false,
                solvedWithoutHelp: false,
                firstAttemptSuccess: false,
                wrongChessMoves: finalStats.wrongChessMoves,
                recognitionFailures: finalStats.recognitionFailures,
                solutionRequested: true,
                themes: p.themes,
                rating: p.rating,
              }
            : null,
          false,
        );
      },
    });
  }, [markHelp, persistFinishedAttempt, phase, resetPresentation, syncFromSession]);

  const attemptBoardMove = useCallback(
    (from: string, to: string): PuzzleAttemptResult | 'idle' => {
      if (phase !== 'playing' || isReplaying || isPreviewing) return 'idle';
      const session = sessionRef.current;
      if (!session.isLoaded || session.isComplete()) return 'idle';

      // Promotion hint is only used when from/to do not match the expected
      // squares; attemptMove canonicalizes matching squares via expected UCI.
      const outcome = session.attemptMove(from, to, 'q');
      applyOutcome(outcome, { from, to });
      return outcome.result;
    },
    [phase, isReplaying, isPreviewing, applyOutcome],
  );

  const applySpokenMove = useCallback(
    (raw: string): PuzzleSpokenResult => {
      if (phase !== 'playing' || isReplaying || isPreviewing) return 'idle';
      const session = sessionRef.current;
      if (!session.isLoaded || session.isComplete()) return 'idle';

      const parsed = parseChessVoice(raw, session.getChess(), { mode: 'puzzle' });

      if (parsed.type === 'command') {
        if (parsed.command === 'solution') {
          revealSolution();
          return 'command';
        }
        if (parsed.command === 'repeat_position') {
          repeatPosition();
          return 'command';
        }
        return 'idle';
      }

      if (parsed.type === 'unrecognized' || parsed.type === 'ambiguous') {
        session.recordRecognitionFailure();
        setStats(session.getStats());
        setLastFeedback(
          parsed.type === 'ambiguous'
            ? tMsg('openings.ambiguousRetry')
            : tMsg('openings.unrecognizedRetry'),
        );
        return 'recognition-failure';
      }

      if (parsed.type === 'illegal') {
        session.recordRecognitionFailure();
        setStats(session.getStats());
        setLastFeedback(
          tMsg('puzzle.illegalHere', { detail: parsed.intendedDescription ?? '?' }),
        );
        return 'recognition-failure';
      }

      const outcome = session.attemptFromChessMove(parsed.move);
      if (outcome.result === 'wrong-legal' && submodeRef.current === 'visual') {
        applyOutcome(outcome, { from: parsed.move.from, to: parsed.move.to });
      } else {
        applyOutcome(outcome);
      }
      return outcome.result;
    },
    [phase, isReplaying, isPreviewing, revealSolution, repeatPosition, applyOutcome],
  );

  const getLegalDestinations = useCallback(
    (square: string): string[] => {
      if (phase !== 'playing' || isReplaying || isPreviewing) return [];
      if (submodeRef.current === 'blind' && pieceRevealFilter === 'hidden') return [];
      const game = sessionRef.current.getChess();
      const piece = game.get(square as Square);
      if (!piece || piece.color !== game.turn()) return [];
      try {
        const moves = game.moves({ verbose: true, square: square as Square }) as Move[];
        return [...new Set(moves.map((m) => m.to))];
      } catch {
        return [];
      }
    },
    [phase, isReplaying, isPreviewing, pieceRevealFilter],
  );

  const { sessionId } = usePersistedActivity<{
    session: PuzzleSessionSnapshot;
    submode: PuzzleSubmode;
    ratingBandId: string;
    pieceCountBandId: string;
  }>({
    kind: 'puzzles-tactical',
    modeId: 'puzzles',
    resumeSessionId,
    title: tMsg('modes.puzzles.title'),
    summary: puzzle ? `${puzzle.id} · ${puzzle.rating}` : '',
    routeFor: (id) => `/puzzles?sessionId=${encodeURIComponent(id)}`,
    enabled: (phase === 'playing' || phase === 'solution-replay') && !!puzzle,
    revision: `${currentFen}|${puzzle?.id ?? ''}|${phase}`,
    capture: () => {
      if (!sessionRef.current.isLoaded || !submode) return null;
      return {
        session: sessionRef.current.snapshot(),
        submode,
        ratingBandId,
        pieceCountBandId,
      };
    },
    apply: (payload) => {
      sessionRef.current.restore(payload.session);
      setSubmode(payload.submode);
      submodeRef.current = payload.submode;
      setRatingBandId(payload.ratingBandId);
      setPieceCountBandId(payload.pieceCountBandId);
      setPuzzle(payload.session.puzzle);
      setPhase('playing');
      syncFromSession();
    },
  });
  sessionIdRef.current = sessionId;

  return (
    <PuzzleContext.Provider
      value={{
        phase,
        submode,
        filters,
        ratingBandId,
        pieceCountBandId,
        streakBandId,
        currentStreak,
        puzzle,
        stats,
        board,
        displayBoard,
        lastMove,
        orientation,
        sideToMove,
        currentFen,
        boardVisible,
        pieceRevealFilter,
        whitePiecesShown,
        blackPiecesShown,
        isPreviewing,
        isReplaying,
        isSpeaking,
        lastFeedback,
        solutionLine,
        nextMoveHint,
        positionNarration,
        loadError,
        persistError,
        retryPersist,
        setFilters,
        setRatingBand,
        setPieceCountBand,
        selectSubmode,
        backToHub,
        backToSettings,
        startPuzzle,
        nextPuzzle,
        retry,
        revealSolution,
        revealNextMove,
        revealWhitePieces,
        revealBlackPieces,
        repeatPosition,
        getLegalDestinations,
        attemptBoardMove,
        applySpokenMove,
      }}
    >
      {children}
    </PuzzleContext.Provider>
  );
}

export function usePuzzle(): PuzzleContextValue {
  const ctx = useContext(PuzzleContext);
  if (!ctx) throw new Error('usePuzzle must be used within PuzzleProvider');
  return ctx;
}
