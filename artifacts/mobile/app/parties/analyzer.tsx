import { PgnGameSelectModal } from '@/components/parties/PgnGameSelectModal';
import { preparePgnSource, selectedPgnSlices, type PreparedPgnSource } from '@/lib/pgnImport/preparePgnLoad';
import { MAX_PGN_FILE_BYTES } from '@/lib/files/readPgnFile';
import { transferChessText } from '@/lib/files/chessFileTransfer';
import { exportResultKey } from '@/lib/files/presentChessExport';
import { useSmartBack } from '@/lib/navigation/useSmartBack';
/**
 * Unified game workspace — Partie + Analyse tabs on one ReaderGame state.
 * Old Lecteur route `/parties/[gameId]` redirects here.
 * Stockfish observes the same FEN; tab switches never reload PGN.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Chess } from 'chess.js';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  AnyLyseurExportMenu,
  AnyLyseurToolbar,
  EngineLinesPanel,
  EvalBalanceBar,
  EvalCurve,
  SelectedMovePanel,
  type EvalCurvePoint,
} from '@/components/analysis';
import { ChessScreenScaffold } from '@/components/game/ChessScreenScaffold';
import { SharedGameReaderView } from '@/components/gameReader';
import { DesignTokens } from '@/constants/designTokens';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { useColors } from '@/hooks/useColors';
import { useBoardTouchSelection } from '@/hooks/useGameScreenInteraction';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import {
  buildLiveFocus,
  buildSelectedMoveReview,
  collectActiveLineNodes,
  collectMainLineNodes,
  exportEnrichedPgn,
  resolveBoardPresentation,
  sameChessPosition,
  useAnyLyseurAnalysis,
  type AnalysisProfileId,
  type PositionAnalysis,
} from '@/lib/analysis';
import { formatSanForDisplay } from '@/lib/chess/notation';
import {
  anyChessPgnFilename,
  downloadPgnFile,
  downloadFenFile,
} from '@/lib/pgn/PgnExporter';
import {
  computeBoardSize,
  fitBoardSizeToViewport,
} from '@/lib/game/boardSize';
import {
  gameHasUsableName,
  gameLibraryTitle,
  getActiveGameLibraryStore,
  saveReaderGameToLibrary,
} from '@/lib/gameLibrary';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import {
  ANALYZER_DRAFT_HANDOFF,
  takeParkedAnalyzerDraft,
} from '@/lib/gameLibrary/parkedAnalyzerDraft';
import { validateAnalysisFen } from '@/lib/gameLibrary/validateAnalysisFen';
import {
  emptyReaderGame,
  captureSharedGameSessionStore,
  flushSharedGameSessionOnUnmount,
  loadSharedGameSession,
  parseReaderPgn,
  readerGameFromImported,
  reportSharedGameSessionFailure,
  saveSharedGameSession,
  useGameReader,
  type ReaderGame,
} from '@/lib/gameReader';
import {
  OPENING_EDITOR_ANALYZER_SOURCE,
  analyzedLineSans,
  graftAnalyzedLineOntoParkedEditor,
  setParkedOpeningEditor,
} from '@/lib/openingStudy';
import { CreateOpeningStudyModal } from '@/components/openings/CreateOpeningStudyModal';
import { ReaderCommentEditor } from '@/components/gameReader/ReaderCommentEditor';
import { editableGameLibrary } from '@/lib/gameLibrary/gameContent';
import {
  bindSavedReaderGame,
  hasUnsavedReaderEdits,
  libraryReaderGame,
  resumeLibraryReaderGame,
  saveReaderComment,
  stampLibraryReaderGame,
  updateReaderGameInLibrary,
} from '@/lib/gameLibrary/saveReaderGameToLibrary';
import { setReaderNodeComment } from '@/lib/gameReader/readerEdits';
import { usePersistedActivity } from '@/hooks/usePersistedActivity';

const RESERVED_CHROME = 340;

type TabId = 'game' | 'analysis';

export default function GameWorkspaceScreen() {
  const router = useRouter();
  const goBack = useSmartBack();
  const params = useLocalSearchParams<{
    gameId?: string;
    nodeId?: string;
    flipped?: string;
    tab?: string;
    source?: string;
    sessionId?: string;
    draft?: string;
    blank?: string;
  }>();
  const gameId = typeof params.gameId === 'string' ? params.gameId : '';
  const isDraft = params.draft === ANALYZER_DRAFT_HANDOFF || params.draft === '1';
  const isBlankStart = params.blank === '1' || (!gameId && !isDraft);
  const paramNodeId =
    typeof params.nodeId === 'string' && params.nodeId.length > 0
      ? params.nodeId
      : null;
  const paramFlipped = params.flipped === '1';
  // Extra UI only — must not change click / legality / coordinates / selection.
  const fromOpeningEditor = params.source === OPENING_EDITOR_ANALYZER_SOURCE;
  const fromLiveWorkflow = fromOpeningEditor || params.source === 'live';
  const initialTab: TabId =
    params.tab === 'analysis' ? 'analysis' : 'game';

  const colors = useColors();
  const { t } = useTranslation();
  const { chessNotation } = usePreferences();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { showCoordinates } = useBoardCoordinates();

  const [pgnDraft, setPgnDraft] = useState('');
  const [game, setGame] = useState<ReaderGame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>(initialTab);
  const [inlinePgn, setInlinePgn] = useState<PreparedPgnSource | null>(null);
  const [inlineSelected, setInlineSelected] = useState<Set<string>>(new Set());
  const exportLock = useRef(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [includeEvals, setIncludeEvals] = useState(true);
  const [showPaste, setShowPaste] = useState(false);
  const [restoreNodeId, setRestoreNodeId] = useState<string | null>(
    paramNodeId,
  );
  const [restoreFlipped, setRestoreFlipped] = useState(paramFlipped);
  const [restoreOrigin, setRestoreOrigin] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [studyOpen, setStudyOpen] = useState(false);
  const [savedLibraryId, setSavedLibraryId] = useState<string | null>(
    gameId || null,
  );
  const [saveNameDraft, setSaveNameDraft] = useState<string | null>(null);

  useEffect(() => {
    const store = captureSharedGameSessionStore();
    return () => {
      flushSharedGameSessionOnUnmount(store);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadBlank = () => {
      setGame(emptyReaderGame());
      setShowPaste(false);
      setRestoreFlipped(false);
      setTab(params.tab === 'game' ? 'game' : 'analysis');
      setSessionReady(true);
    };
    if (gameId) {
      void (async () => {
        try {
          // Must use the injected published store on Rehearsal — the historical
          // singleton cannot read SQLite-backed fixture games.
          const library = getActiveGameLibraryStore();
          const present = library.capturePresentation();
          const [imported, session] = await Promise.all([
            library.getGame(gameId),
            loadSharedGameSession(gameId),
          ]);
          await present(() => {
            if (cancelled) return;
            const editable = editableGameLibrary(library) != null;
            if (session && session.gameId === gameId) {
              const resumed = editable && imported ? resumeLibraryReaderGame(session.game, imported) : session.game;
              setPgnDraft(
                resumed.rawPgn?.trim() ||
                  resumed.source?.rawPgn?.trim() ||
                  '',
              );
              setError(null);
              setGame(resumed);
              setShowPaste(false);
              setSavedLibraryId(gameId);
              setRestoreNodeId(paramNodeId ?? session.currentNodeId);
              setRestoreFlipped(paramFlipped || session.boardFlipped);
              setRestoreOrigin(session.explorationOriginNodeId);
            } else if (imported) {
              setPgnDraft(imported.source.rawPgn?.trim() || '');
              setError(null);
              setGame(
                editable ? libraryReaderGame(imported) : readerGameFromImported({
                  id: imported.id,
                  fingerprint: imported.fingerprint,
                  headers: imported.headers,
                  initialFen: imported.initialFen,
                  moves: imported.moves,
                  hasVariations: imported.hasVariations,
                  rawPgn: imported.source.rawPgn,
                  source: imported.source,
                }),
              );
              setShowPaste(false);
              setSavedLibraryId(gameId);
              if (paramNodeId) setRestoreNodeId(paramNodeId);
              if (paramFlipped) setRestoreFlipped(true);
            } else {
              // Lot 13C bis: never look like a successful open when the id is missing.
              setError(t('parties.importFailed'));
              setShowPaste(true);
              setSessionReady(true);
              return;
            }
            setSessionReady(true);
          });
        } catch {
          if (cancelled) return;
          setError(t('errors.generic'));
          loadBlank();
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (isDraft) {
      const parked = takeParkedAnalyzerDraft();
      if (parked?.fen) {
        const checked = validateAnalysisFen(parked.fen);
        if (!checked.ok) {
          setError(t('parties.fenInvalid'));
          loadBlank();
          return () => {
            cancelled = true;
          };
        }
        setError(null);
        setGame(emptyReaderGame(checked.fen));
        setShowPaste(false);
        setRestoreFlipped(false);
        setTab(parked.tab === 'game' ? 'game' : 'analysis');
        setSessionReady(true);
        return () => {
          cancelled = true;
        };
      }
      if (parked?.pgnText) {
        const result = parseReaderPgn(parked.pgnText, { allowEmptyMoves: true });
        if (!result.ok) {
          setError(t('parties.pgnInvalid'));
          loadBlank();
          return () => {
            cancelled = true;
          };
        }
        setError(null);
        setPgnDraft(parked.pgnText);
        setGame(result.game);
        setShowPaste(false);
        const draftNode =
          (parked.nodeId && result.game.nodesById[parked.nodeId]
            ? parked.nodeId
            : null) ?? paramNodeId;
        if (draftNode) setRestoreNodeId(draftNode);
        setRestoreFlipped(Boolean(parked.flipped) || paramFlipped);
        setTab(parked.tab === 'game' ? 'game' : 'analysis');
        setSessionReady(true);
        return () => {
          cancelled = true;
        };
      }
    }

    loadBlank();
    return () => {
      cancelled = true;
    };
  }, [gameId, isDraft, isBlankStart, paramNodeId, paramFlipped, params.tab, t]);

  const reader = useGameReader({
    game: sessionReady ? game : null,
    initialNodeId: restoreNodeId,
    initialFlipped: restoreFlipped,
    initialExplorationOriginNodeId: restoreOrigin,
    autosaveSession: Boolean(game),
    analysisProfileId: undefined,
  });

  const analyzerGameId = gameId || game?.id || '';
  const resumeSessionId =
    typeof params.sessionId === 'string'
      ? params.sessionId
      : analyzerGameId
        ? `parties_${analyzerGameId}`
        : undefined;
  usePersistedActivity({
    kind: 'parties-analyzer',
    modeId: 'parties',
    resumeSessionId,
    title: t('parties.workspace'),
    summary: game
      ? game.headers.opening ||
        [game.headers.white, game.headers.black].filter(Boolean).join(' – ')
      : '',
    routeFor: (id) => {
      const qs = new URLSearchParams();
      if (analyzerGameId) qs.set('gameId', analyzerGameId);
      qs.set('sessionId', id);
      if (tab === 'analysis') qs.set('tab', 'analysis');
      return `/parties/analyzer?${qs.toString()}`;
    },
    enabled: !!game && !showPaste && !fromLiveWorkflow,
    revision: `${analyzerGameId}|${reader?.currentNodeId ?? ''}|${tab}`,
    capture: () => ({ gameId: analyzerGameId, tab }),
  });

  const {
    state: analysis,
    setProfile,
    reanalyze,
    setArrowsEnabled,
    retryEngine,
    lookupPosition,
  } = useAnyLyseurAnalysis({
    game: reader?.game ?? game,
    currentFen: reader?.currentFen ?? null,
    currentNodeId: reader?.currentNodeId ?? null,
    activeLineNodeIds: reader?.activeLineNodeIds ?? [],
  });

  // "Analysée" is session-cache only — do not persist a disk flag.
  const analysisProgressLabel = useMemo(() => {
    if (!analysis?.gameProgress.running) return null;
    const done = String(analysis.gameProgress.done);
    const total = String(analysis.gameProgress.total);
    if (analysis.gameProgress.phase === 'variants') {
      return t('parties.anyliseurProgressVariants', { done, total });
    }
    if (analysis.gameProgress.phase === 'main') {
      return t('parties.anyliseurProgressMain', { done, total });
    }
    return t('parties.anyliseurProgress', { done, total });
  }, [analysis?.gameProgress, t]);

  const boardSize = useMemo(() => {
    const wide = computeBoardSize(windowWidth, 'wide');
    return fitBoardSizeToViewport(
      wide,
      windowHeight,
      Math.max(220, RESERVED_CHROME + contentTop + contentBottom),
    );
  }, [windowWidth, windowHeight, contentTop, contentBottom]);

  const showEngineUi = tab === 'analysis';
  const replayMode = tab === 'game';

  const currentNode =
    reader?.currentNodeId && game
      ? game.nodesById[reader.currentNodeId]
      : null;

  const positionFor = useCallback(
    (fen: string | null | undefined): PositionAnalysis | null => {
      if (!fen || !analysis) return null;
      const live = analysis.position;
      if (
        live &&
        live.evalPerspective === 'white' &&
        live.profileId === analysis.profileId &&
        sameChessPosition(live.fen, fen)
      ) {
        return live;
      }
      const cached = lookupPosition(fen);
      if (!cached || cached.profileId !== analysis.profileId) return null;
      if (!sameChessPosition(cached.fen, fen)) return null;
      return cached;
    },
    [analysis, lookupPosition],
  );

  const displayPosition =
    showEngineUi && reader?.currentFen
      ? positionFor(reader.currentFen)
      : null;

  const beforeAnalysis = currentNode ? positionFor(currentNode.fenBefore) : null;
  const afterAnalysis = currentNode ? positionFor(currentNode.fenAfter) : null;

  const review = currentNode
    ? buildSelectedMoveReview({
        fenBefore: currentNode.fenBefore,
        fenAfter: currentNode.fenAfter,
        playedSan: currentNode.san,
        playedUci:
          currentNode.from && currentNode.to
            ? `${currentNode.from}${currentNode.to}${currentNode.promotion ?? ''}`
            : null,
        before: beforeAnalysis,
        after: afterAnalysis,
      })
    : null;

  const liveFocus =
    showEngineUi && reader?.currentFen
      ? buildLiveFocus(reader.currentFen, displayPosition)
      : null;

  const evalValue = liveFocus?.evaluation ?? null;

  const curvePoints = useMemo((): EvalCurvePoint[] => {
    if (!game || !reader) return [];
    const active = collectActiveLineNodes(game, reader.activeLineNodeIds);
    const line = active.length > 0 ? active : collectMainLineNodes(game);
    return line.map((node) => {
      const stored = analysis?.gameNodes[node.nodeId];
      const trusted =
        stored &&
        stored.evalPerspective === 'white' &&
        sameChessPosition(stored.fen, node.fen)
          ? stored
          : null;
      return {
        nodeId: node.nodeId,
        fen: node.fen,
        moveNumber: node.moveNumber,
        plyColor: node.color === 'white' ? 'w' : 'b',
        analysis: trusted,
      };
    });
  }, [game, reader, analysis]);

  const boardPresentation = resolveBoardPresentation({
    mode: replayMode ? 'replay' : 'live',
    arrowsEnabled: analysis?.arrowsEnabled ?? true,
    liveFen: reader?.currentFen ?? game?.initialFen ?? '',
    selected: currentNode
      ? {
          fenBefore: currentNode.fenBefore,
          fenAfter: currentNode.fenAfter,
          san: currentNode.san,
        }
      : null,
  });

  const arrows = useMemo(() => {
    if (!(analysis?.arrowsEnabled ?? true)) return [];
    if (replayMode) {
      if (!boardPresentation.preview || !beforeAnalysis || !currentNode) return [];
      const arrow = review?.arrow;
      if (!arrow) return [];
      return [{ from: arrow.from, to: arrow.to, color: colors.primary }];
    }
    const arrow = liveFocus?.arrow;
    if (!arrow || !displayPosition) return [];
    return [{ from: arrow.from, to: arrow.to, color: colors.primary }];
  }, [
    analysis?.arrowsEnabled,
    replayMode,
    boardPresentation.preview,
    beforeAnalysis,
    currentNode,
    review?.arrow,
    liveFocus?.arrow,
    displayPosition,
    colors.primary,
  ]);

  const persistPosition = useCallback(() => {
    if (!game || !reader) return;
    void saveSharedGameSession({
      gameId: reader.game.id,
      game: reader.game,
      currentNodeId: reader.currentNodeId,
      activeLineNodeIds: reader.activeLineNodeIds,
      boardFlipped: reader.boardFlipped,
      explorationOriginNodeId: reader.explorationOriginNodeId,
      analysisProfileId: analysis?.profileId,
      analysisCacheSummary: analysis
        ? {
            analyzedNodeCount: Object.keys(analysis.gameNodes).length,
            lastFen: reader.currentFen,
            profileId: analysis.profileId,
          }
        : undefined,
    }).catch(reportSharedGameSessionFailure);
  }, [game, reader, analysis]);

  const returnToOpeningEditor = useCallback(() => {
    persistPosition();
    goBack();
  }, [persistPosition, goBack]);

  const addAnalyzedLineToPgn = useCallback(() => {
    if (!reader) return;
    graftAnalyzedLineOntoParkedEditor(
      reader.game,
      reader.explorationOriginNodeId,
      reader.currentNodeId,
    );
    persistPosition();
    goBack();
  }, [persistPosition, reader, goBack]);

  const loadInlinePgn = (text: string) => {
    const result = parseReaderPgn(text, { allowEmptyMoves: true });
    if (!result.ok) { setError(t('files.invalidPgn')); return; }
    setError(null); setGame(result.game); setShowPaste(false);
  };
  const onLoad = () => {
    const draft = pgnDraft.trim();
    if (!draft) { setError(t('parties.analyzerEmpty')); return; }
    if (draft.length > MAX_PGN_FILE_BYTES) { setError(t('files.tooLarge')); return; }
    if (/^[prnbqkPRNBQK1-8/]+\s/.test(draft) && draft.includes('/')) {
      try {
        const position = new Chess(draft);
        setError(null); setGame(emptyReaderGame(position.fen())); setShowPaste(false);
        setExportStatus(t('parties.anyliseurFenLoaded')); return;
      } catch { setError(t('parties.fenInvalid')); return; }
    }
    const source = preparePgnSource(draft);
    if (source.entries.length > 1) { setInlinePgn(source); setInlineSelected(new Set()); return; }
    loadInlinePgn(draft);
  };

  const buildExportPgn = useCallback(() => {
    const g = reader?.game ?? game;
    if (!g) return '';
    return exportEnrichedPgn({
      game: g,
      nodes: analysis?.gameNodes ?? {},
      includeEvals,
      includeBest: includeEvals,
    });
  }, [reader?.game, game, analysis?.gameNodes, includeEvals]);

  const runExport = async (action: 'file' | 'copy' | 'share', format: 'pgn' | 'fen') => {
    if (exportLock.current) return;
    const text = format === 'pgn' ? buildExportPgn() : boardPresentation.fen;
    if (!text) return;
    exportLock.current = true;
    setExportBusy(true);
    try {
      const result = action === 'file'
        ? await (format === 'pgn' ? downloadPgnFile(anyChessPgnFilename(), text) : downloadFenFile('position.fen', text))
        : await transferChessText(action, format === 'pgn' ? anyChessPgnFilename() : 'position.fen', text, format);
      const key = exportResultKey(result);
      if (key) setExportStatus(t(key));
      if (!['failed', 'unavailable', 'busy'].includes(result.kind)) setExportMenuOpen(false);
    } finally { exportLock.current = false; setExportBusy(false); }
  };
  const onCopyPgn = () => runExport('copy', 'pgn');
  const onDownloadPgn = () => { void runExport('file', 'pgn'); };
  const onCopyFen = () => runExport('copy', 'fen');
  const onDownloadFen = () => { void runExport('file', 'fen'); };

  const onImport = useCallback(async () => {
    persistPosition();
    router.push('/parties/import' as Href);
  }, [persistPosition, router]);

  const editableLibrary = fromLiveWorkflow ? null : editableGameLibrary(getActiveGameLibraryStore());
  const saveLock = useRef(false);
  const readerRef = useRef(reader);
  readerRef.current = reader;

  const reportSaveError = useCallback((e: unknown) => {
    const message = e instanceof Error ? e.message : '';
    setExportStatus(message.includes('sqlitepreview_game_changed') ? t('parties.saveConflict') : message || t('errors.generic'));
  }, [t]);

  useEffect(() => {
    if (!editableLibrary || !savedLibraryId) return;
    const library = getActiveGameLibraryStore();
    return editableLibrary.subscribeChanges(() => {
      void library.getGame(savedLibraryId).then((stored) => {
        const live = readerRef.current;
        if (!stored || !live || saveLock.current || hasUnsavedReaderEdits(live.game)) return;
        const next = resumeLibraryReaderGame(live.game, stored);
        if (next !== live.game) live.replaceGame(next);
      }).catch(() => undefined);
    });
  }, [editableLibrary, savedLibraryId]);

  const onCommitComment = useCallback(async (nodeId: string, comment: string) => {
    const live = readerRef.current;
    if (!live || saveLock.current) return;
    const edited = setReaderNodeComment(live.game, nodeId, comment);
    if (edited === live.game) return;
    live.replaceGame(edited);
    if (!savedLibraryId) return;
    saveLock.current = true;
    try {
      const outcome = await saveReaderComment({ gameId: savedLibraryId, game: live.game, nodeId, comment });
      if (!outcome) return;
      const now = readerRef.current;
      if (now) now.replaceGame(stampLibraryReaderGame(now.game, outcome.game, libraryReaderGame(outcome.game)));
      if (outcome.changed) setExportStatus(t('parties.savedChanges', { name: gameLibraryTitle(outcome.game) }));
    } catch (e) {
      reportSaveError(e);
    } finally {
      saveLock.current = false;
    }
  }, [reportSaveError, savedLibraryId, t]);

  const commitSaveToLibrary = useCallback(
    async (displayName?: string) => {
      const current = reader?.game ?? game;
      if (!current) return;
      if (savedLibraryId) {
        if (!editableLibrary) {
          setExportStatus(t('parties.alreadySaved'));
          return;
        }
        if (saveLock.current) return;
        saveLock.current = true;
        try {
          const outcome = await updateReaderGameInLibrary({ gameId: savedLibraryId, game: current });
          if (!outcome) {
            setExportStatus(t('parties.importFailed'));
            return;
          }
          const now = readerRef.current;
          if (now) now.replaceGame(bindSavedReaderGame(now.game, outcome.game) ?? stampLibraryReaderGame(now.game, outcome.game, libraryReaderGame(outcome.game)));
          setExportStatus(outcome.changed ? t('parties.savedChanges', { name: gameLibraryTitle(outcome.game) }) : t('parties.alreadySaved'));
        } catch (e) {
          reportSaveError(e);
        } finally {
          saveLock.current = false;
        }
        return;
      }
      try {
        const saved = await saveReaderGameToLibrary({
          game: current,
          displayName: displayName?.trim() || undefined,
        });
        if (saved) {
          setSavedLibraryId(saved.id);
          const now = readerRef.current;
          if (editableLibrary && now) {
            const stamped = bindSavedReaderGame(now.game, saved);
            // An existing duplicate with other content is never bound for later overwrites.
            if (stamped) now.replaceGame(stamped);
            else setSavedLibraryId(null);
          }
          const title = gameLibraryTitle(saved);
          setExportStatus(
            t('parties.savedNamedToUnfiled', { name: title }),
          );
          presentAppDialog({
            title: t('parties.saveAnalysis'),
            message: t('parties.savedNamedToUnfiled', { name: title }),
            variant: 'info',
            actions: [{ label: t('common.close'), onPress: () => {} }],
          });
        } else {
          setExportStatus(t('parties.pgnInvalid'));
        }
      } catch (e) {
        setExportStatus(e instanceof Error ? e.message : t('errors.generic'));
      }
    },
    [editableLibrary, game, reader?.game, reportSaveError, savedLibraryId, t],
  );

  const onSaveToLibrary = useCallback(async () => {
    const current = reader?.game ?? game;
    if (!current) return;
    if (savedLibraryId) {
      if (editableLibrary) await commitSaveToLibrary();
      else setExportStatus(t('parties.alreadySaved'));
      return;
    }
    if (!gameHasUsableName(current.headers)) {
      setSaveNameDraft(
        gameLibraryTitle({ headers: current.headers, displayName: undefined }),
      );
      return;
    }
    await commitSaveToLibrary();
  }, [commitSaveToLibrary, editableLibrary, game, reader?.game, savedLibraryId, t]);

  const onProfileChange = useCallback(
    (id: AnalysisProfileId) => {
      setProfile(id);
      void reanalyze(id);
    },
    [setProfile, reanalyze],
  );

  const getLegalDestinations = useCallback(
    (square: string) => {
      if (!reader) return [];
      try {
        const chess = new Chess(reader.currentFen);
        return chess
          .moves({ square: square as never, verbose: true })
          .map((m) => m.to);
      } catch {
        return [];
      }
    },
    [reader?.currentFen],
  );

  const movePieceBySquare = useCallback(
    (from: string, to: string) => {
      if (!reader) return false;
      try {
        const chess = new Chess(reader.currentFen);
        const matches = chess
          .moves({ square: from as never, verbose: true })
          .filter((m) => m.to === to);
        if (matches.length === 0) return false;
        const promo = matches.find((m) => m.promotion)?.promotion;
        reader.playMove(from, to, promo);
        return true;
      } catch {
        return false;
      }
    },
    [reader],
  );

  // Same selection hook as Classic / editor — opening-editor source is not an input.
  const { touchSelected, legalDests, onSquarePress } = useBoardTouchSelection({
    canAct: Boolean(reader),
    getLegalDestinations,
    movePieceBySquare,
  });

  const canReturnToOrigin = Boolean(
    reader &&
      reader.explorationOriginNodeId != null &&
      (reader.explorationOriginNodeId === ''
        ? reader.currentNodeId != null
        : reader.currentNodeId !== reader.explorationOriginNodeId),
  );

  const toolbar = reader ? (
    <AnyLyseurToolbar
      onFlip={() => reader.flipBoard()}
      arrowsEnabled={analysis?.arrowsEnabled ?? true}
      onToggleArrows={() =>
        setArrowsEnabled(!(analysis?.arrowsEnabled ?? true))
      }
      profileId={analysis?.profileId ?? 'fast'}
      onProfileChange={onProfileChange}
      onImport={onImport}
      onExport={() => { setExportStatus(null); setExportMenuOpen(true); }}
      showEngineControls={showEngineUi}
      canReturnToOrigin={canReturnToOrigin}
      onReturnToOrigin={() => reader.returnToExplorationOrigin()}
    />
  ) : null;

  const engineUnavailable =
    analysis?.engineStatus === 'unavailable' ||
    analysis?.engineStatus === 'error';

  const reviewStatus: 'pending' | 'ready' | 'unavailable' | 'terminal' | 'incomplete' =
    beforeAnalysis?.terminalOutcome
      ? 'terminal'
      : beforeAnalysis &&
          !review?.bestSan &&
          (beforeAnalysis.lines.length === 0 ||
            (beforeAnalysis.mate != null || beforeAnalysis.evaluation != null))
        ? 'incomplete'
        : beforeAnalysis
          ? 'ready'
          : engineUnavailable
            ? 'unavailable'
            : 'pending';

  const liveStatus: 'pending' | 'ready' | 'unavailable' | 'terminal' | 'incomplete' =
    liveFocus?.terminal
      ? 'terminal'
      : displayPosition && liveFocus && liveFocus.possibilities.length === 0
        ? 'incomplete'
        : displayPosition
          ? 'ready'
          : engineUnavailable
            ? 'unavailable'
            : 'pending';

  const statusLine = (
    <Text style={[styles.status, { color: colors.mutedForeground }]}>
      {engineUnavailable
        ? t('parties.anyliseurUnavailable')
        : analysis?.engineStatus === 'analyzing'
          ? t('parties.anyliseurAnalyzing')
          : analysis?.engineStatus === 'initializing'
            ? t('parties.anyliseurInitializing')
            : t('parties.anyliseurReady')}
      {analysisProgressLabel ? ` · ${analysisProgressLabel}` : ''}
    </Text>
  );

  const retryButton = engineUnavailable ? (
    <Pressable
      testID="anyliseur-retry-engine"
      onPress={() => void retryEngine()}
      style={[
        styles.chip,
        { borderColor: colors.border, backgroundColor: colors.card },
      ]}
    >
      <Text style={[styles.chipLabel, { color: colors.primary }]}>
        {t('parties.anyliseurRetry')}
      </Text>
    </Pressable>
  ) : null;

  const curve = (
    <EvalCurve
      points={curvePoints}
      activeNodeId={reader?.currentNodeId ?? null}
      onSelectNode={(nodeId) => reader?.goToNode(nodeId)}
    />
  );

  const reviewPanel = (
    <View style={styles.analysisPanel} testID="anyliseur-review-panel">
      {statusLine}
      {retryButton}
      {review && currentNode ? (
        <SelectedMovePanel
          review={review}
          notation={chessNotation}
          linesFen={currentNode.fenBefore}
          lines={beforeAnalysis?.lines ?? []}
          status={reviewStatus}
        />
      ) : (
        <Text
          style={{ color: colors.mutedForeground, fontSize: 13 }}
          testID="anyliseur-select-move"
        >
          {t('parties.anyliseurSelectMove')}
        </Text>
      )}
      {curve}
      {exportStatus ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
          {exportStatus}
        </Text>
      ) : null}
    </View>
  );

  const analysisPanel = (
    <View style={styles.analysisPanel} testID="anyliseur-analysis-panel">
      {statusLine}
      {retryButton}
      <EngineLinesPanel
        fen={reader?.currentFen ?? game?.initialFen ?? ''}
        lines={displayPosition?.lines ?? []}
        notation={chessNotation}
        title={t('parties.anyliseurLiveMoves')}
        emptyLabel={
          liveStatus === 'pending'
            ? t('parties.anyliseurAnalyzing')
            : liveStatus === 'terminal'
              ? t('parties.anyliseurTerminal')
              : liveStatus === 'incomplete'
                ? t('parties.anyliseurEvalIncomplete')
                : t('parties.anyliseurEvalMissing')
        }
        testID="anyliseur-live-lines"
      />
      {exportStatus ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
          {exportStatus}
        </Text>
      ) : null}
    </View>
  );

  return (
    <ChessScreenScaffold
      title={t('parties.workspace')}
      subtitle={t('parties.workspaceSubtitle')}
      onBack={() => {
        persistPosition();
        goBack();
      }}
      trailing={
        game && !fromOpeningEditor ? (
          <Pressable
            testID="anyliseur-save"
            onPress={() => void onSaveToLibrary()}
            accessibilityRole="button"
            accessibilityLabel={t('parties.saveAnalysis')}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          >
            <Text
              style={{
                color: colors.primary,
                fontFamily: DesignTokens.typography.weightSemiBold,
                fontSize: 14,
              }}
            >
              {t('parties.saveAnalysis')}
            </Text>
          </Pressable>
        ) : undefined
      }
      testID="game-workspace"
    >
      {!game || showPaste ? (
        <View style={styles.importPanel} testID="anyliseur-import-panel">
          <Pressable
            testID="anyliseur-import-file"
            onPress={() => void onImport()}
            style={({ pressed }) => [
              styles.loadBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={styles.loadText}>{t('parties.anyliseurImportFile')}</Text>
          </Pressable>
          <Pressable
            testID="anyliseur-import-library"
            onPress={() => router.push('/parties' as Href)}
            style={({ pressed }) => [
              styles.chip,
              {
                borderColor: colors.border,
                backgroundColor: colors.card,
                opacity: pressed ? 0.85 : 1,
                alignItems: 'center',
                paddingVertical: 12,
              },
            ]}
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>
              {t('parties.anyliseurImportLibrary')}
            </Text>
          </Pressable>
          <Text
            style={[styles.empty, { color: colors.mutedForeground }]}
          >
            {t('parties.anyliseurImportPaste')}
          </Text>
          <TextInput
            testID="game-analyzer-pgn-input"
            value={pgnDraft}
            onChangeText={setPgnDraft}
            multiline
            placeholder={t('parties.analyzerPaste')}
            placeholderTextColor={colors.mutedForeground}
            style={[
              styles.input,
              {
                color: colors.foreground,
                borderColor: colors.border,
                backgroundColor: colors.card,
              },
            ]}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable
            testID="game-analyzer-load"
            onPress={onLoad}
            style={({ pressed }) => [
              styles.loadBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={styles.loadText}>{t('parties.analyzerLoad')}</Text>
          </Pressable>
          {game ? (
            <Pressable
              testID="anyliseur-import-cancel"
              onPress={() => setShowPaste(false)}
              style={{ alignItems: 'center', paddingVertical: 8 }}
            >
              <Text style={{ color: colors.mutedForeground }}>
                {t('common.cancel')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {error ? (
        <Text style={styles.error} testID="game-analyzer-error">
          {error}
        </Text>
      ) : null}

      {game && !showPaste && reader ? (
        <View style={styles.readerWrap}>
          <View style={styles.tabs} testID="anyliseur-tabs">
            <Pressable
              testID="anyliseur-tab-game"
              accessibilityRole="button"
              accessibilityState={{ selected: tab === 'game' }}
              onPress={() => setTab('game')}
              style={[
                styles.tab,
                {
                  backgroundColor:
                    tab === 'game' ? colors.primary : colors.card,
                  borderColor: colors.border,
                  cursor: 'pointer' as const,
                },
              ]}
            >
              <Text
                style={{
                  color:
                    tab === 'game'
                      ? colors.primaryForeground
                      : colors.foreground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                }}
              >
                {t('parties.anyliseurTabGame')}
              </Text>
            </Pressable>
            <Pressable
              testID="anyliseur-tab-analysis"
              accessibilityRole="button"
              accessibilityState={{ selected: tab === 'analysis' }}
              onPress={() => setTab('analysis')}
              style={[
                styles.tab,
                {
                  backgroundColor:
                    tab === 'analysis' ? colors.primary : colors.card,
                  borderColor: colors.border,
                  cursor: 'pointer' as const,
                },
              ]}
            >
              <Text
                style={{
                  color:
                    tab === 'analysis'
                      ? colors.primaryForeground
                      : colors.foreground,
                  fontFamily: DesignTokens.typography.weightSemiBold,
                }}
              >
                {t('parties.anyliseurTabAnalysis')}
              </Text>
            </Pressable>
          </View>

          {/* Single board instance — tab switch never remounts reader state */}
          <SharedGameReaderView
            reader={reader}
            boardSize={boardSize}
            showCoordinates={showCoordinates}
            pgnComment={
              gameId
                ? { source: 'gameLibrary', fileId: gameId }
                : undefined
            }
            showPlayers
            showNotation={tab === 'game'}
            showToolbar={false}
            toolbarSlot={toolbar}
            arrows={arrows}
            boardFen={boardPresentation.preview ? boardPresentation.fen : null}
            previewLabel={
              boardPresentation.preview && boardPresentation.previewSan
                ? t('parties.anyliseurBestPreview', {
                    move: formatSanForDisplay(
                      boardPresentation.previewSan,
                      chessNotation,
                    ),
                  })
                : null
            }
            onSquarePress={boardPresentation.preview ? undefined : onSquarePress}
            selectedSquare={boardPresentation.preview ? null : touchSelected}
            legalDots={boardPresentation.preview ? [] : legalDests}
            topSlot={
              showEngineUi ? (
                <EvalBalanceBar
                  value={evalValue}
                  depth={displayPosition?.depth}
                  loading={
                    analysis?.engineStatus === 'analyzing' && !displayPosition
                  }
                />
              ) : null
            }
            bottomSlot={
              showEngineUi && analysisProgressLabel ? (
                <Text
                  style={{ color: colors.mutedForeground, fontSize: 12 }}
                  testID="anyliseur-progress"
                >
                  {analysisProgressLabel}
                </Text>
              ) : null
            }
          />
          {editableLibrary && reader.currentNodeId && reader.game.nodesById[reader.currentNodeId] ? (
            <ReaderCommentEditor
              nodeId={reader.currentNodeId}
              comment={reader.game.nodesById[reader.currentNodeId]!.comment ?? ''}
              onCommit={(nodeId, comment) => void onCommitComment(nodeId, comment)}
            />
          ) : null}
          {fromOpeningEditor ? (
            <View style={styles.openingActions} testID="anyliseur-opening-editor-actions">
              <Pressable
                testID="anyliseur-return-editor"
                onPress={returnToOpeningEditor}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.card,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text style={[styles.chipLabel, { color: colors.foreground }]}>
                  {t('openings.returnToEditor')}
                </Text>
              </Pressable>
              <Pressable
                testID="anyliseur-add-analyzed-line"
                onPress={addAnalyzedLineToPgn}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    borderColor: colors.primary,
                    backgroundColor: colors.secondary,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text style={[styles.chipLabel, { color: colors.primary }]}>
                  {t('openings.addAnalyzedLine')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.openingActions} testID="anyliseur-create-study-actions">
              <Pressable
                testID="anyliseur-create-opening-study"
                onPress={() => setStudyOpen(true)}
                disabled={!reader}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    borderColor: colors.primary,
                    backgroundColor: colors.secondary,
                    opacity: pressed || !reader ? 0.6 : 1,
                  },
                ]}
              >
                <Text style={[styles.chipLabel, { color: colors.primary }]}>
                  {t('openings.createStudyFromHere')}
                </Text>
              </Pressable>
            </View>
          )}
          {replayMode ? reviewPanel : null}
          {showEngineUi ? analysisPanel : null}
        </View>
      ) : null}

      <PgnGameSelectModal
        visible={inlinePgn != null}
        candidates={inlinePgn?.entries.map(entry => ({ ...entry, id: `g-${entry.index}` })) ?? []}
        selected={inlineSelected}
        onChangeSelected={setInlineSelected}
        onCancel={() => setInlinePgn(null)}
        maxSelection={1}
        onConfirm={() => {
          if (!inlinePgn || inlineSelected.size !== 1) return;
          const selected = [...inlineSelected].map(id => Number(id.replace(/^g-/, '')));
          const item = selectedPgnSlices(inlinePgn, selected)[0];
          if (item) loadInlinePgn(item.pgnText);
          setInlinePgn(null);
        }}
      />
      <AnyLyseurExportMenu
        visible={exportMenuOpen}
        busy={exportBusy}
        status={exportStatus}
        onSharePgn={() => { void runExport('share', 'pgn'); }}
        onShareFen={() => { void runExport('share', 'fen'); }}
        onClose={() => setExportMenuOpen(false)}
        includeEvals={includeEvals}
        onIncludeEvalsChange={setIncludeEvals}
        onCopyPgn={() => void onCopyPgn()}
        onDownloadPgn={onDownloadPgn}
        onCopyFen={() => void onCopyFen()}
        onDownloadFen={onDownloadFen}
      />

      {!fromOpeningEditor ? (
        <CreateOpeningStudyModal
          visible={studyOpen}
          initialFen={reader?.game.initialFen ?? game?.initialFen ?? ''}
          currentFen={reader?.currentFen ?? game?.initialFen ?? ''}
          sansFromStart={
            reader
              ? analyzedLineSans({
                  game: reader.game,
                  explorationOriginNodeId: null,
                  currentNodeId: reader.currentNodeId,
                })
              : []
          }
          onCancel={() => setStudyOpen(false)}
          onCreated={(session, side) => {
            setParkedOpeningEditor({
              session,
              commentDraft: '',
              side,
              originNodeId: session.snapshot.currentNodeId,
              kind: 'new-study',
            });
            setStudyOpen(false);
            persistPosition();
            router.push(
              `/openings/annotate?folderId=${encodeURIComponent(session.folderId)}&name=${encodeURIComponent(session.snapshot.displayName)}` as Href,
            );
          }}
        />
      ) : null}

      <Modal
        visible={saveNameDraft != null}
        transparent
        animationType="fade"
        onRequestClose={() => setSaveNameDraft(null)}
      >
        <View style={styles.saveNameBackdrop}>
          <View
            style={[
              styles.saveNameCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            testID="anyliseur-save-name"
          >
            <Text
              style={{
                color: colors.foreground,
                fontFamily: DesignTokens.typography.weightSemiBold,
                fontSize: 16,
              }}
            >
              {t('parties.saveNameTitle')}
            </Text>
            <Text style={{ color: colors.mutedForeground, fontSize: 13 }}>
              {t('parties.saveNameHint')}
            </Text>
            <TextInput
              testID="anyliseur-save-name-input"
              value={saveNameDraft ?? ''}
              onChangeText={setSaveNameDraft}
              placeholder={t('parties.gameNamePlaceholder')}
              placeholderTextColor={colors.mutedForeground}
              style={[
                styles.saveNameInput,
                {
                  color: colors.foreground,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                },
              ]}
              autoFocus
            />
            <View style={styles.saveNameActions}>
              <Pressable
                testID="anyliseur-save-name-cancel"
                onPress={() => setSaveNameDraft(null)}
                style={[styles.saveNameBtn, { borderColor: colors.border }]}
              >
                <Text style={{ color: colors.foreground }}>{t('common.cancel')}</Text>
              </Pressable>
              <Pressable
                testID="anyliseur-save-name-confirm"
                onPress={() => {
                  const name = saveNameDraft?.trim() ?? '';
                  setSaveNameDraft(null);
                  if (!name || name === '?' || name === '? – ?' || name === '? - ?') {
                    setExportStatus(t('parties.saveNameHint'));
                    return;
                  }
                  void commitSaveToLibrary(name);
                }}
                style={[styles.saveNameBtnPrimary, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: '#fff' }}>{t('common.save')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ChessScreenScaffold>
  );
}

const styles = StyleSheet.create({
  input: {
    width: '100%',
    minHeight: 110,
    maxHeight: 160,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 10,
    fontSize: 13,
    textAlignVertical: 'top',
  },
  loadBtn: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderRadius: DesignTokens.radius.md,
  },
  loadText: {
    color: '#fff',
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  error: {
    color: '#c44',
    fontSize: 13,
    lineHeight: 18,
    width: '100%',
    textAlign: 'center',
  },
  empty: {
    marginTop: 12,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  importPanel: {
    gap: 10,
    width: '100%',
    marginBottom: 8,
  },
  readerWrap: { width: '100%', gap: 8, alignItems: 'center' },
  tabs: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    maxWidth: 560,
  },
  tab: {
    flex: 1,
    minHeight: 40,
    borderRadius: DesignTokens.radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipLabel: {
    fontSize: 12,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  analysisPanel: {
    width: '100%',
    maxWidth: 560,
    gap: 10,
    alignItems: 'center',
  },
  openingActions: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  status: {
    fontSize: 12,
    textAlign: 'center',
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  saveNameBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  saveNameCard: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 16,
    gap: 10,
  },
  saveNameInput: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  saveNameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  saveNameBtn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  saveNameBtnPrimary: {
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  compareBox: {
    width: '100%',
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: DesignTokens.spacing.md,
    gap: 4,
  },
});
