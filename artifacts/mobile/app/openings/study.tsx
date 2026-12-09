import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Chess } from 'chess.js';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import { ChessBoard } from '@/components/ChessBoard';
import { ChessBoardSection } from '@/components/game/ChessBoardSection';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GameReaderNavControls } from '@/components/gameReader/GameReaderNavControls';
import { OpeningStudyBranchPicker } from '@/components/openings/OpeningStudyBranchPicker';
import { OpeningStudyCommentText } from '@/components/openings/OpeningStudyCommentText';
import { OpeningStudyNotation } from '@/components/openings/OpeningStudyNotation';
import { OpeningLineMasteryRow } from '@/components/openings/OpeningLineMasteryRow';
import { useOpeningMastery } from '@/hooks/useOpeningMastery';
import { usePedagogicalMastery } from '@/hooks/usePedagogicalMastery';
import {
  describeOpeningPgnPedagogy,
  pedagogyViewAsLegacyMastery,
} from '@/lib/openingPedagogy';
import {
  annotationsToBoardArrows,
  annotationsToSquareColors,
  openingMasteryStore,
  parseOpeningBoardAnnotations,
  pgnFileDisplayName,
  pickUnmasteredLearningPath,
  repertoireService,
  reviewLineDisplayName,
  setEphemeralOpeningSession,
  shouldShowOpeningBoardAnnotations,
  shouldShowOpeningComments,
  stripBoardAnnotationDirectives,
  trainingPathsForPgn,
  openingFolderSheetStore,
  candidateFromStudyPosition,
  repertoireSideToOrientation,
  isUnfiledOpeningFolder,
  isLineActivatedForReview,
  openingReviewLineActivationStore,
  sideToPlayerColor,
} from '@/lib/repertoire';
import { CreateVariantAction } from '@/components/openings/CreateVariantAction';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import { parseReaderPgn } from '@/lib/gameReader';
import {
  annotatePlayableCommentTokens,
  beginCommentExploration,
  commentsForCurrentPosition,
  combinedCommentText,
  createOpeningStudyState,
  currentStudyFen,
  studyCommentFens,
  currentStudyNode,
  formatNags,
  lastMoveFromSans,
  lineSansToLeaf,
  activeLineSans,
  mainLinePlyForNode,
  preferredStudyTab,
  returnToCourse,
  selectStudyBranch,
  studyCanGoBack,
  studyCanGoForward,
  studyGoEnd,
  studyGoNext,
  studyGoPrev,
  studyGoStart,
  tryPlaySanSequence,
  seekOpeningStudyState,
  type OpeningStudyState,
} from '@/lib/openingStudy';
import { peekParkedOpeningExerciseAttempt } from '@/lib/openingExerciseNav';
import { formatSanForDisplay } from '@/lib/chess/notation';
import {
  computeBoardSize,
  fitBoardSizeToViewport,
} from '@/lib/game/boardSize';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { DesignTokens } from '@/constants/designTokens';
import {
  hasUsableFrenchTranslation,
  resolvePgnComment,
  type CommentDisplayMode,
} from '@/lib/pgnComments';
import { usePgnCommentTranslations } from '@/hooks/usePgnCommentTranslations';

const STUDY_CHROME = 260;

const BOARD_DIRECTIVE_RE = /\[%\s*(?:cal|csl)\s/i;

/** Board arrows / squares live in %cal / %csl directives — never show them as prose. */
function hideBoardDirectives(text: string): string {
  return BOARD_DIRECTIVE_RE.test(text) ? stripBoardAnnotationDirectives(text) : text;
}

function boardFromFen(fen: string): (BoardPiece | null)[][] {
  return new Chess(fen).board() as (BoardPiece | null)[][];
}

export default function OpeningStudyScreen() {
  const colors = useColors();
  const { t, language } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const router = useRouter();
  const { showCoordinates } = useBoardCoordinates();
  const { chessNotation } = usePreferences();
  const {
    fileId,
    pathId: pathIdParam,
    nodeId: nodeIdParam,
    ply: plyParam,
    returnTo: returnToParam,
    from: fromParam,
  } = useLocalSearchParams<{
    fileId: string;
    pathId?: string;
    nodeId?: string;
    ply?: string;
    returnTo?: string;
    from?: string;
  }>();
  const pathId = Array.isArray(pathIdParam) ? pathIdParam[0] : pathIdParam;
  const nodeId = Array.isArray(nodeIdParam) ? nodeIdParam[0] : nodeIdParam;
  const plyRaw = Array.isArray(plyParam) ? plyParam[0] : plyParam;
  const focusPly =
    plyRaw != null && plyRaw !== '' && Number.isFinite(Number(plyRaw))
      ? Math.max(0, Math.floor(Number(plyRaw)))
      : null;
  const returnTo = Array.isArray(returnToParam) ? returnToParam[0] : returnToParam;
  const fromExercise =
    (Array.isArray(fromParam) ? fromParam[0] : fromParam) === 'exercise' ||
    returnTo === 'play' ||
    returnTo === 'continue';
  usePgnCommentTranslations();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [side, setSide] = useState<'white' | 'black'>('white');
  const [sourcePgn, setSourcePgn] = useState('');
  const [state, setState] = useState<OpeningStudyState | null>(null);
  const [tab, setTab] = useState<'comments' | 'notation'>('notation');
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const lastAutoTabNodeId = useRef<string | null>(null);
  const mastery = useOpeningMastery();

  const boardSize = useMemo(() => {
    const wide = computeBoardSize(windowWidth, 'wide');
    return fitBoardSizeToViewport(
      wide,
      windowHeight,
      STUDY_CHROME + contentTop + contentBottom,
    );
  }, [windowWidth, windowHeight, contentTop, contentBottom]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!fileId) {
        setError(t('errors.pgnNotFound'));
        setLoading(false);
        return;
      }
      try {
        await repertoireService.ensureLoaded();
        const file = repertoireService.getFile(fileId);
        if (!file) {
          setError(t('errors.pgnNotFound'));
          setLoading(false);
          return;
        }
        const folder = repertoireService.getFolder(file.folderId);
        const parsed = parseReaderPgn(file.pgnText, {
          rawPgn: file.pgnText,
          fileName: file.filename,
        });
        if (!parsed.ok) {
          setError(parsed.error);
          setLoading(false);
          return;
        }
        if (cancelled) return;
        setTitle(pgnFileDisplayName(file));
        setFolderId(file.folderId);
        setSide(folder?.side === 'black' ? 'black' : 'white');
        setSourcePgn(file.pgnText);

        const parked = peekParkedOpeningExerciseAttempt();
        const paths = trainingPathsForPgn(file.pgnText);
        const pathFromId = pathId
          ? paths.find((p) => p.id === pathId) ?? null
          : null;
        const parkedMatch = parked?.fileId === fileId ? parked : null;
        const seekPathSans =
          (parkedMatch && parkedMatch.pathSans.length > 0
            ? parkedMatch.pathSans
            : null) ??
          pathFromId?.sans ??
          null;
        const seekNodeId =
          (nodeId && parsed.game.nodesById[nodeId] ? nodeId : null) ??
          parkedMatch?.nodeId ??
          null;
        const seekPly =
          focusPly ?? parkedMatch?.focusPly ?? null;

        let nextState = createOpeningStudyState(parsed.game);
        if (seekNodeId || seekPathSans || seekPly != null) {
          nextState = seekOpeningStudyState({
            game: parsed.game,
            nodeId: seekNodeId,
            pathSans: seekPathSans,
            ply: seekPly,
          });
        }
        setState(nextState);
        if (pathId) setSelectedPathId(pathId);
        else if (parkedMatch?.pathId) setSelectedPathId(parkedMatch.pathId);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [fileId, focusPly, nodeId, pathId, t]);

  useEffect(() => {
    lastAutoTabNodeId.current = null;
  }, [fileId]);

  useEffect(() => {
    if (!state || state.exploringSans) return;
    const id = state.currentNodeId ?? '__start__';
    if (lastAutoTabNodeId.current === id) return;
    lastAutoTabNodeId.current = id;
    setTab(preferredStudyTab(hideBoardDirectives(combinedCommentText(state))));
  }, [state]);

  const fen = state ? currentStudyFen(state) : null;
  const board = useMemo(() => (fen ? boardFromFen(fen) : []), [fen]);
  const node = state ? currentStudyNode(state) : null;
  const lastMove: LastMove | null = useMemo(() => {
    if (!state) return null;
    if (state.exploringSans && state.exploringStartFen) {
      return lastMoveFromSans(state.exploringStartFen, state.exploringSans);
    }
    if (!node?.from || !node.to) return null;
    return { from: node.from, to: node.to };
  }, [node, state]);

  const showBoardAnnotations = shouldShowOpeningBoardAnnotations('study');
  const boardAnnotations = useMemo(
    () =>
      showBoardAnnotations && state && !state.exploringSans
        ? parseOpeningBoardAnnotations(node?.comment)
        : null,
    [node?.comment, showBoardAnnotations, state],
  );
  const boardArrows = useMemo(
    () => (boardAnnotations ? annotationsToBoardArrows(boardAnnotations) : []),
    [boardAnnotations],
  );
  const boardSquareColors = useMemo(
    () => (boardAnnotations ? annotationsToSquareColors(boardAnnotations) : undefined),
    [boardAnnotations],
  );

  const [commentMode, setCommentMode] = useState<CommentDisplayMode>('auto');
  const comment = useMemo(() => {
    if (!state) return '';
    if (!shouldShowOpeningComments('study')) return '';
    if (!fileId) return hideBoardDirectives(combinedCommentText(state));
    const parts = commentsForCurrentPosition(state);
    const nodeId = state.currentNodeId ?? state.game.rootIds[0] ?? 'n1';
    const before = parts.before
      ? resolvePgnComment(
          { source: 'repertoire', fileId, gameIndex: 0, nodeId, slot: 'before' },
          parts.before,
          language,
          commentMode,
        ).text
      : '';
    const after = parts.after
      ? resolvePgnComment(
          { source: 'repertoire', fileId, gameIndex: 0, nodeId, slot: 'after' },
          parts.after,
          language,
          commentMode,
        ).text
      : '';
    return [before, after].map(hideBoardDirectives).filter(Boolean).join('\n\n');
  }, [commentMode, fileId, language, state]);
  const canToggleCommentLanguage = useMemo(() => {
    if (!state || !fileId) return false;
    const parts = commentsForCurrentPosition(state);
    const nodeId = state.currentNodeId ?? state.game.rootIds[0] ?? 'n1';
    return Boolean(
      (parts.before &&
        hasUsableFrenchTranslation(
          { source: 'repertoire', fileId, gameIndex: 0, nodeId, slot: 'before' },
          parts.before,
        )) ||
        (parts.after &&
          hasUsableFrenchTranslation(
            { source: 'repertoire', fileId, gameIndex: 0, nodeId, slot: 'after' },
            parts.after,
          )),
    );
  }, [fileId, state]);
  const tokens = useMemo(
    () => (state ? annotatePlayableCommentTokens(comment, studyCommentFens(state)) : []),
    [comment, state],
  );

  const studyFiles = useMemo(() => {
    if (!fileId) return [];
    const file = repertoireService.getFile(fileId);
    return file ? [file] : [];
  }, [fileId, sourcePgn, mastery.tick]);
  const pedagogy = usePedagogicalMastery(studyFiles);

  const masteryView = useMemo(() => {
    void mastery.tick;
    void pedagogy.tick;
    if (!fileId) return null;
    const file = repertoireService.getFile(fileId);
    if (!file) return null;
    return pedagogyViewAsLegacyMastery(
      describeOpeningPgnPedagogy(file, pedagogy.states),
    );
  }, [fileId, mastery.tick, pedagogy.states, pedagogy.tick, sourcePgn]);

  const moveLabel = useMemo(() => {
    if (!state) return '';
    if (state.exploringSans?.length) {
      const last = state.exploringSans[state.exploringSans.length - 1]!;
      return t('openings.currentMove', { move: formatSanForDisplay(last, chessNotation) });
    }
    if (!node) return t('openings.startLine');
    return t('openings.currentMove', {
      move: `${node.color === 'white' ? `${node.moveNumber}.` : `${node.moveNumber}...`}${formatSanForDisplay(node.san, chessNotation)}${formatNags(node.nags)}`,
    });
  }, [chessNotation, node, state, t]);

  const playCommentSans = useCallback(
    (sans: string[], startFen?: string) => {
      if (!state) return;
      const fens = startFen ? [startFen] : studyCommentFens(state);
      let played = null;
      let usedFen = fens[0]!;
      for (const fen of fens) {
        played = tryPlaySanSequence(fen, sans);
        if (played) {
          usedFen = fen;
          break;
        }
      }
      if (!played) return;
      setState(beginCommentExploration(state, played.legalSans, played.fenAfter, usedFen));
    },
    [state],
  );

  const launchLine = useCallback(
    (mode: 'play' | 'continue', options?: { autoUnmastered?: boolean; sans?: string[]; pathId?: string }) => {
      if (!state || !fileId || !folderId) return;
      const selected = masteryView?.paths.find((p) => p.id === selectedPathId);
      const sans = options?.sans ?? selected?.sans ?? lineSansToLeaf(state);
      if (sans.length === 0) return;
      const matched =
        masteryView?.paths.find((p) => p.id === options?.pathId) ??
        masteryView?.paths.find((p) => p.sans.join(' ') === sans.join(' ')) ??
        selected;
      setEphemeralOpeningSession({
        fileId,
        folderId,
        pathSans: sans,
        pathId: matched?.id ?? options?.pathId ?? sans.join(' '),
        sourcePgn,
        displayName: title,
        lineName: reviewLineDisplayName({
          pathLabel: matched?.sourceLabel,
          fileDisplayName: title,
        }),
        side,
        origin: 'study',
        autoUnmastered: options?.autoUnmastered === true,
      });
      const color = sideToPlayerColor(side);
      if (mode === 'play') {
        const band = getStrengthBand(
          preferencesStore.getPreferences().stockfishStrengthBandId || '',
        ).id;
        router.push(
          `/openings/play?folderId=${encodeURIComponent(folderId)}&fileId=${encodeURIComponent(fileId)}&color=${color}&band=${encodeURIComponent(band)}&from=study` as Href,
        );
        return;
      }
      router.push(
        `/openings/continue?folderId=${encodeURIComponent(folderId)}&fileId=${encodeURIComponent(fileId)}&from=study` as Href,
      );
    },
    [fileId, folderId, masteryView, router, selectedPathId, side, sourcePgn, state, title],
  );

  const [activationTick, setActivationTick] = useState(0);
  useEffect(() => {
    void openingReviewLineActivationStore.ensureLoaded().then(() => {
      setActivationTick((n) => n + 1);
    });
    return openingReviewLineActivationStore.subscribe(() => {
      setActivationTick((n) => n + 1);
    });
  }, []);
  const selectedLineActivated = useMemo(() => {
    void activationTick;
    if (!fileId || !selectedPathId) return false;
    return isLineActivatedForReview(
      openingReviewLineActivationStore.getSnapshot(),
      fileId,
      selectedPathId,
    );
  }, [activationTick, fileId, selectedPathId]);
  const toggleSelectedLineReview = useCallback(() => {
    if (!fileId || !selectedPathId) return;
    const next = !selectedLineActivated;
    void (async () => {
      try {
        await repertoireService.setReviewLineActivated(fileId, selectedPathId, next);
        setActivationTick((n) => n + 1);
      } catch (err) {
        presentAppDialog({
          title: next ? t('openings.activateInReview') : t('openings.deactivateFromReview'),
          message: err instanceof Error ? err.message : t('cloud.errorLocalStorage'),
          variant: 'info',
          confirmLabel: t('common.confirm'),
        });
      }
    })();
  }, [fileId, selectedLineActivated, selectedPathId, t]);

  const launchUnmastered = useCallback(() => {
    if (!fileId || !masteryView) return;
    // Q5=C: treat non-acquired pedagogical lines as the Learning queue.
    const unacquired = masteryView.lines.filter((l) => !l.mastered).map((l) => l.path);
    const pick =
      unacquired.length > 0
        ? unacquired[Math.floor(Math.random() * unacquired.length)]!
        : pickUnmasteredLearningPath(fileId, masteryView.paths, (key) =>
            openingMasteryStore.historyByKey(key),
          );
    if (!pick) return;
    setSelectedPathId(pick.id);
    launchLine('play', { autoUnmastered: true, sans: pick.sans, pathId: pick.id });
  }, [fileId, launchLine, masteryView]);

  const addPositionToFolderSheet = useCallback(() => {
    if (!state || !fileId || !folderId) return;
    const folder = repertoireService.getFolder(folderId);
    if (!folder || isUnfiledOpeningFolder(folder)) {
      presentAppDialog({
        title: t('openings.folderSheet'),
        message: t('openings.folderSheetUnfiledBlocked'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }
    const fen = currentStudyFen(state);
    const sans = activeLineSans(state);
    const ply = state.exploringSans
      ? sans.length
      : mainLinePlyForNode(state.game, state.currentNodeId) ?? sans.length;
    const node = currentStudyNode(state);
    const candidate = candidateFromStudyPosition({
      fileId,
      fileName: title,
      nodeId: state.exploringSans ? null : state.currentNodeId,
      sanPath: sans,
      ply,
      fen,
      orientation: repertoireSideToOrientation(side),
      annotationComment: node?.comment,
      note: comment.trim() || undefined,
    });
    if (!candidate) {
      presentAppDialog({
        title: t('openings.folderSheet'),
        message: t('errors.invalidStartFen'),
        variant: 'info',
        actions: [{ label: t('common.close'), onPress: () => {} }],
      });
      return;
    }
    void (async () => {
      await openingFolderSheetStore.ensureSheet(folderId);
      const sheet = openingFolderSheetStore.getSheet(folderId)!;
      const sectionId =
        sheet.sections.find((s) => s.kind === 'keyPositions')?.id ??
        (await openingFolderSheetStore.addSection(folderId, 'keyPositions')).id;
      const added = await openingFolderSheetStore.addBlock(folderId, sectionId, {
        text: candidate.text,
        source: 'manual',
        sourceLabel: candidate.sourceLabel,
        link: candidate.link,
        position: candidate.position,
      });
      presentAppDialog({
        title: t('openings.folderSheet'),
        message: added
          ? t('openings.folderSheetAddedFromStudy')
          : t('openings.folderSheetDuplicateSkipped'),
        variant: 'info',
        actions: [
          {
            label: t('openings.folderSheetOpen'),
            onPress: () => {
              router.push(`/openings/folder-sheet?folderId=${encodeURIComponent(folderId)}` as Href);
            },
          },
          { label: t('common.close'), onPress: () => {} },
        ],
      });
    })();
  }, [comment, fileId, folderId, router, side, state, t, title]);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (error || !state) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader title={t('openings.learn')} />
        <Text style={{ color: colors.destructive, paddingHorizontal: 16 }}>{error}</Text>
      </View>
    );
  }

  const pending = state.pendingChoices && state.pendingChoices.length > 1 ? state.pendingChoices : null;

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
      <ScreenHeader title={title} />

      {fromExercise ? (
        <Pressable
          onPress={() => {
            if (returnTo === 'play' || returnTo === 'continue') {
              router.back();
              return;
            }
            router.back();
          }}
          style={[styles.returnExerciseBtn, { backgroundColor: colors.primary }]}
          accessibilityRole="button"
          testID="opening-study-return-exercise"
        >
          <Text style={[styles.returnLabel, { color: colors.primaryForeground }]}>
            {t('openings.returnToExercise')}
          </Text>
        </Pressable>
      ) : null}

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: contentBottom + 12 }]}
        keyboardShouldPersistTaps="handled"
        testID="opening-study-scroll"
      >
      <ChessBoardSection boardSize={boardSize} testID="opening-study-board">
        <ChessBoard
          board={board}
          lastMove={lastMove}
          isFlipped={side === 'black'}
          showCoordinates={showCoordinates}
          sizeMode="wide"
          size={boardSize}
          arrows={boardArrows}
          squareColors={boardSquareColors}
        />
      </ChessBoardSection>

      <Text style={[styles.moveStatus, { color: colors.foreground }]} testID="opening-study-move">
        {moveLabel}
      </Text>

      <GameReaderNavControls
        canGoBack={studyCanGoBack(state)}
        canGoForward={studyCanGoForward(state)}
        onStart={() => setState(studyGoStart(state))}
        onPrev={() => setState(studyGoPrev(state))}
        onNext={() => setState(studyGoNext(state))}
        onEnd={() => setState(studyGoEnd(state))}
        labels={{
          start: t('parties.start'),
          prev: t('parties.prev'),
          next: t('parties.next'),
          end: t('parties.end'),
        }}
        testID="opening-study-nav"
      />

      <View style={styles.actions}>
        <Pressable
          onPress={() => launchLine('play')}
          style={styles.actionBtn}
          accessibilityRole="button"
          testID="opening-study-play-line"
        >
          <Ionicons name="play-outline" size={16} color={colors.primary} />
          <Text style={[styles.actionLabel, { color: colors.primary }]}>
            {t('openings.playThisLine')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => launchLine('continue')}
          style={styles.actionBtn}
          accessibilityRole="button"
          testID="opening-study-continue-line"
        >
          <Ionicons name="mic-outline" size={16} color={colors.foreground} />
          <Text style={[styles.actionLabel, { color: colors.foreground }]}>
            {t('openings.continueThisLine')}
          </Text>
        </Pressable>
        <Pressable
          onPress={toggleSelectedLineReview}
          style={styles.actionBtn}
          accessibilityRole="button"
          testID="opening-study-toggle-review-activation"
        >
          <Ionicons
            name={selectedLineActivated ? 'checkbox' : 'square-outline'}
            size={16}
            color={
              selectedLineActivated
                ? colors.masteryAcquired ?? '#53BA90'
                : colors.foreground
            }
          />
          <Text style={[styles.actionLabel, { color: colors.foreground }]}>
            {selectedLineActivated
              ? t('openings.activatedInReview')
              : t('openings.activateInReview')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => {
            void (async () => {
              if (!sourcePgn.trim() || !state) {
                presentAppDialog({
                  title: t('openings.analyzeCourse'),
                  message: t('errors.generic'),
                  variant: 'info',
                  confirmLabel: t('common.confirm'),
                });
                return;
              }
              try {
                const { openCourseLineInAnalyzer } = await import(
                  '@/lib/openingExerciseNav'
                );
                const opened = await openCourseLineInAnalyzer({
                  pgnText: sourcePgn,
                  fileName: `${title || 'opening'}.pgn`,
                  displayName: title,
                  nodeId: state.currentNodeId,
                  flipped: side === 'black',
                });
                if (!opened) {
                  presentAppDialog({
                    title: t('openings.analyzeCourse'),
                    message: t('errors.generic'),
                    variant: 'info',
                    confirmLabel: t('common.confirm'),
                  });
                  return;
                }
                router.push(opened.href as Href);
              } catch (err) {
                presentAppDialog({
                  title: t('openings.analyzeCourse'),
                  message:
                    err instanceof Error ? err.message : t('errors.generic'),
                  variant: 'info',
                  confirmLabel: t('common.confirm'),
                });
              }
            })();
          }}
          style={styles.actionBtn}
          accessibilityRole="button"
          testID="opening-study-analyze"
        >
          <Ionicons name="analytics-outline" size={16} color={colors.foreground} />
          <Text style={[styles.actionLabel, { color: colors.foreground }]}>
            {t('openings.analyzeCourse')}
          </Text>
        </Pressable>
        {fileId ? (
          <Pressable
            onPress={() => {
              const nodeId = state.currentNodeId
                ? `&nodeId=${encodeURIComponent(state.currentNodeId)}`
                : '';
              router.push(
                `/openings/annotate?fileId=${encodeURIComponent(fileId)}${nodeId}` as Href,
              );
            }}
            style={styles.actionBtn}
            accessibilityRole="button"
            testID="opening-study-annotate"
          >
            <Ionicons name="create-outline" size={16} color={colors.foreground} />
            <Text style={[styles.actionLabel, { color: colors.foreground }]}>
              {t('openings.annotateThisPgn')}
            </Text>
          </Pressable>
        ) : null}
        {fileId && folderId ? (
          <Pressable
            onPress={addPositionToFolderSheet}
            style={styles.actionBtn}
            accessibilityRole="button"
            testID="opening-study-add-folder-sheet"
          >
            <Ionicons name="book-outline" size={16} color={colors.primary} />
            <Text style={[styles.actionLabel, { color: colors.primary }]}>
              {t('openings.folderSheetAddFromStudy')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {fileId ? (
        <View style={styles.variantRow}>
          <CreateVariantAction
            fileId={fileId}
            plyCount={
              state.exploringSans ? null : mainLinePlyForNode(state.game, state.currentNodeId)
            }
            baseName={title}
            testID="opening-study-create-variant"
          />
        </View>
      ) : null}

      {state.exploringSans ? (
        <Pressable
          onPress={() => setState(returnToCourse(state))}
          style={[styles.returnBtn, { backgroundColor: colors.primary }]}
          testID="opening-study-return"
        >
          <Text style={[styles.returnLabel, { color: colors.primaryForeground }]}>
            {t('openings.returnToCourse')}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.tabs}>
        <Pressable
          onPress={() => setTab('comments')}
          style={[
            styles.tab,
            {
              borderColor: tab === 'comments' ? colors.primary : colors.border,
              backgroundColor: tab === 'comments' ? colors.secondary : colors.card,
            },
          ]}
          testID="opening-study-tab-comments"
        >
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
            {t('openings.tabComments')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setTab('notation')}
          style={[
            styles.tab,
            {
              borderColor: tab === 'notation' ? colors.primary : colors.border,
              backgroundColor: tab === 'notation' ? colors.secondary : colors.card,
            },
          ]}
          testID="opening-study-tab-notation"
        >
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
            {t('openings.tabNotation')}
          </Text>
        </Pressable>
      </View>

      {tab === 'comments' ? (
        <View testID="opening-study-comments">
          {comment.trim() && canToggleCommentLanguage ? (
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
              <Pressable
                onPress={() => setCommentMode('original')}
                testID="opening-study-comment-original"
              >
                <Text style={{ color: colors.primary }}>{t('pgn.commentOriginal')}</Text>
              </Pressable>
              <Pressable
                onPress={() => setCommentMode('french')}
                testID="opening-study-comment-french"
              >
                <Text style={{ color: colors.primary }}>{t('pgn.commentFrench')}</Text>
              </Pressable>
            </View>
          ) : null}
          <OpeningStudyCommentText
            tokens={tokens.length ? tokens : [{ kind: 'text', text: comment }]}
            emptyLabel={t('openings.noComment')}
            onPlaySans={playCommentSans}
          />
        </View>
      ) : (
        <OpeningStudyNotation
          game={state.game}
          currentNodeId={state.currentNodeId}
          onSelectNode={(id) => setState(selectStudyBranch(state, id))}
        />
      )}

      {masteryView ? (
        <View style={styles.lineList} testID="opening-study-lines">
          {masteryView.lines.map((line) => (
            <OpeningLineMasteryRow
              key={line.key}
              line={line}
              selected={selectedPathId === line.path.id}
              onPress={() => setSelectedPathId(line.path.id)}
              onOpenStats={() =>
                router.push(
                  `/openings/stats-line?fileId=${encodeURIComponent(masteryView.fileId)}&pathId=${encodeURIComponent(line.path.id)}&from=study` as Href,
                )
              }
              testID={`opening-study-line-${line.path.id}`}
            />
          ))}
          <Pressable
            onPress={launchUnmastered}
            disabled={!masteryView.lines.some((l) => !l.mastered)}
            style={[
              styles.trainBtn,
              {
                backgroundColor: colors.secondary,
                borderColor: colors.border,
                opacity: masteryView.lines.some((l) => !l.mastered) ? 1 : 0.45,
              },
            ]}
            testID="opening-study-train-unmastered"
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold', fontSize: 13 }}>
              {masteryView.lines.some((l) => !l.mastered)
                ? t('openings.trainUnmastered')
                : t('openings.noUnmasteredLines')}
            </Text>
          </Pressable>
        </View>
      ) : null}

      </ScrollView>

      <OpeningStudyBranchPicker
        visible={Boolean(pending)}
        choices={pending ?? []}
        onSelect={(nodeId) => setState(selectStudyBranch(state, nodeId))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12 },
  scroll: { flex: 1 },
  scrollContent: { gap: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  moveStatus: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
  returnBtn: {
    alignSelf: 'center',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  returnExerciseBtn: {
    marginHorizontal: 4,
    marginBottom: 4,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  returnLabel: { fontSize: 13, fontFamily: 'Inter_600SemiBold' },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: {
    flex: 1,
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  lineList: { gap: 8, marginTop: 4 },
  trainBtn: {
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  actionBtn: {
    minHeight: DesignTokens.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.xs,
    paddingHorizontal: DesignTokens.spacing.sm,
  },
  actionLabel: { fontSize: 13, flexShrink: 1, fontFamily: DesignTokens.typography.weightSemiBold },
  variantRow: { flexDirection: 'row', justifyContent: 'center' },

});
