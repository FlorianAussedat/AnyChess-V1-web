import { useWebNavigationGuard } from '@/hooks/useWebNavigationGuard';
import { useSmartBack } from '@/lib/navigation/useSmartBack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { usePreferences } from '@/hooks/usePreferences';
import { useTranslation } from '@/hooks/useTranslation';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { useBoardTouchSelection } from '@/hooks/useGameScreenInteraction';
import { ChessBoard } from '@/components/ChessBoard';
import { ChessBoardSection } from '@/components/game/ChessBoardSection';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { GameReaderNavControls } from '@/components/gameReader/GameReaderNavControls';
import { OpeningStudyNotation } from '@/components/openings/OpeningStudyNotation';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';
import {
  OPENING_ANNOTATION_COLORS,
  annotationsToBoardArrows,
  annotationsToSquareColors,
  findOpeningDuplicates,
  isChessContentChange,
  mergeCommentWithBoardAnnotations,
  parseOpeningBoardAnnotations,
  pgnFileDisplayName,
  reconcileAnnotationsAfterChessEdit,
  repertoireService,
  shouldPromptForDuplicates,
  shouldShowOpeningBoardAnnotations,
  stripBoardAnnotationDirectives,
  type OpeningAnnotationColorKey,
  type OpeningBoardAnnotations,
  type OpeningDuplicateMatch,
  type RepertoireFolder,
  type RepertoireSide,
} from '@/lib/repertoire';
import { confirmAction } from '@/lib/openings/confirmAction';
import { CreateVariantAction } from '@/components/openings/CreateVariantAction';
import { requestPgnExport } from '@/lib/files/presentChessExport';
import { formatSanForDisplay } from '@/lib/chess/notation';
import { computeBoardSize, fitBoardSizeToViewport } from '@/lib/game/boardSize';
import {
  EDITOR_NAG_CHOICES,
  createEmptyEditorSession,
  editorAppendMove,
  editorCanGoBack,
  editorCanGoForward,
  editorCanRedo,
  editorCanUndo,
  editorCurrentFen,
  editorCurrentNode,
  editorDeleteCurrentVariation,
  editorExportPgn,
  editorGoEnd,
  editorGoNext,
  editorGoParent,
  editorGoPrev,
  editorGoStart,
  editorLegalDestinations,
  editorMarkSaved,
  editorNodeComment,
  editorRedo,
  editorSelectNode,
  editorSetComment,
  editorSetDisplayName,
  editorToggleNag,
  editorTrySquareMove,
  editorUndo,
  formatNags,
  loadEditorSessionFromPgn,
  mainLinePlyForNode,
  openEditorPositionInAnalyzer,
  setParkedOpeningEditor,
  takeParkedOpeningEditor,
  EXTERNAL_OPENING_EDITOR_HANDOFF,
  type OpeningEditorSession,
} from '@/lib/openingStudy';
import { NameModal } from '@/components/openings/NameModal';
import { FolderPickModal } from '@/components/openings/FolderPickModal';
import { RepertoireSidePicker } from '@/components/RepertoireSidePicker';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { DesignTokens } from '@/constants/designTokens';

const EDITOR_CHROME = 340;

function boardFromFen(fen: string): (BoardPiece | null)[][] {
  return new Chess(fen).board() as (BoardPiece | null)[][];
}

const BOARD_DIRECTIVE_RE = /\[%\s*(?:cal|csl)\s/i;
const ANNOTATION_COLOR_KEYS: OpeningAnnotationColorKey[] = ['G', 'R', 'Y', 'B'];

/** Human-readable part of a node comment (board directives live outside the text box). */
function draftFromComment(comment: string | undefined | null): string {
  const text = comment ?? '';
  return BOARD_DIRECTIVE_RE.test(text) ? stripBoardAnnotationDirectives(text) : text;
}

function commentWithAnnotations(draft: string, existingComment: string | undefined | null): string {
  const annotations = parseOpeningBoardAnnotations(existingComment);
  if (annotations.arrows.length === 0 && annotations.squares.length === 0) return draft;
  return mergeCommentWithBoardAnnotations(draft, annotations);
}

function toggleArrow(
  annotations: OpeningBoardAnnotations,
  from: string,
  to: string,
  colorKey: OpeningAnnotationColorKey,
): OpeningBoardAnnotations {
  const existing = annotations.arrows.find((a) => a.from === from && a.to === to);
  const others = annotations.arrows.filter((a) => a !== existing);
  if (existing && existing.colorKey === colorKey) return { ...annotations, arrows: others };
  return { ...annotations, arrows: [...others, { from, to, colorKey }] };
}

function toggleSquare(
  annotations: OpeningBoardAnnotations,
  square: string,
  colorKey: OpeningAnnotationColorKey,
): OpeningBoardAnnotations {
  const existing = annotations.squares.find((a) => a.square === square);
  const others = annotations.squares.filter((a) => a !== existing);
  if (existing && existing.colorKey === colorKey) return { ...annotations, squares: others };
  return { ...annotations, squares: [...others, { square, colorKey }] };
}

type DuplicateChoice = 'consult' | 'save' | 'cancel';

function oneParam(value?: string | string[]): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default function OpeningAnnotateScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const access = usePersonalPgnAccess();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const router = useRouter();
  const goBack = useSmartBack();
  const { showCoordinates } = useBoardCoordinates();
  const { chessNotation } = usePreferences();
  const params = useLocalSearchParams<{
    fileId?: string;
    folderId?: string;
    name?: string;
    nodeId?: string;
    external?: string;
    intentionalDuplicate?: string;
  }>();
  const fileIdParam = oneParam(params.fileId);
  const folderIdParam = oneParam(params.folderId);
  const nameParam = oneParam(params.name);
  const nodeIdParam = oneParam(params.nodeId);
  const intentionalDuplicateParam = oneParam(params.intentionalDuplicate);
  const externalHandoff = oneParam(params.external)
    ? EXTERNAL_OPENING_EDITOR_HANDOFF
    : undefined;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<OpeningEditorSession | null>(null);
  const [side, setSide] = useState<'white' | 'black'>('white');
  const [commentDraft, setCommentDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingMove, setPendingMove] = useState<Move | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [folderPickOpen, setFolderPickOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [folders, setFolders] = useState<RepertoireFolder[]>([]);
  const [nameDraft, setNameDraft] = useState('');
  const [createSide, setCreateSide] = useState<RepertoireSide | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saveIntent, setSaveIntent] = useState<'save' | 'save-and-leave' | null>(null);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [annotationTool, setAnnotationTool] = useState<'arrow' | 'square'>('arrow');
  const [arrowFrom, setArrowFrom] = useState<string | null>(null);
  const [annotationColor, setAnnotationColor] = useState<OpeningAnnotationColorKey>('G');
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    matches: OpeningDuplicateMatch[];
    resolve: (choice: DuplicateChoice) => void;
  } | null>(null);
  const intentionalDuplicateRef = useRef(Boolean(intentionalDuplicateParam));
  useEffect(() => {
    intentionalDuplicateRef.current = Boolean(intentionalDuplicateParam);
  }, [intentionalDuplicateParam]);

  const boardSize = useMemo(() => {
    const wide = computeBoardSize(windowWidth, 'wide');
    return fitBoardSizeToViewport(
      wide,
      windowHeight,
      EDITOR_CHROME + contentTop + contentBottom,
    );
  }, [windowWidth, windowHeight, contentTop, contentBottom]);

  const restoreParked = useCallback((): boolean => {
    const parked = takeParkedOpeningEditor({
      fileId: fileIdParam,
      folderId: folderIdParam,
      handoff: externalHandoff,
    });
    if (!parked) return false;
    setSession(parked.session);
    setCommentDraft(draftFromComment(parked.commentDraft || editorNodeComment(parked.session)));
    setSide(parked.side);
    setError(null);
    setLoading(false);
    return true;
  }, [externalHandoff, fileIdParam, folderIdParam]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        if (restoreParked()) return;
        await repertoireService.ensureLoaded();
        if (cancelled) return;
        if (restoreParked()) return;
        if (fileIdParam) {
          const file = repertoireService.getFile(fileIdParam);
          if (!file) {
            setError(t('errors.pgnNotFound'));
            setLoading(false);
            return;
          }
          const folder = repertoireService.getFolder(file.folderId);
          const next = loadEditorSessionFromPgn({
            pgnText: file.pgnText,
            folderId: file.folderId,
            displayName: pgnFileDisplayName(file),
            fileId: file.id,
            focusNodeId: nodeIdParam,
          });
          if (cancelled) return;
          setSide(folder?.side === 'black' ? 'black' : 'white');
          setSession(next);
          setCommentDraft(draftFromComment(editorNodeComment(next)));
          setError(null);
          setLoading(false);
          return;
        }
        if (externalHandoff) {
          setError(t('errors.pgnNotFound'));
          setLoading(false);
          return;
        }
        if (!folderIdParam) {
          setError(t('openings.sideRequired'));
          setLoading(false);
          return;
        }
        const folder = repertoireService.getFolder(folderIdParam);
        if (!folder) {
          setError(t('errors.folderNotFound'));
          setLoading(false);
          return;
        }
        const displayName = nameParam?.trim() || t('openings.newStudyDefault');
        const next = createEmptyEditorSession({
          folderId: folderIdParam,
          displayName,
        });
        if (cancelled) return;
        setSide(folder.side === 'black' ? 'black' : 'white');
        setSession(next);
        setCommentDraft('');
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
  }, [externalHandoff, fileIdParam, folderIdParam, nameParam, nodeIdParam, restoreParked, t]);

  useFocusEffect(
    useCallback(() => {
      if (loading) return;
      restoreParked();
    }, [loading, restoreParked]),
  );

  const applySession = useCallback((next: OpeningEditorSession) => {
    setSession(next);
  }, []);

  const flushComment = useCallback(
    (current: OpeningEditorSession): OpeningEditorSession => {
      const node = editorCurrentNode(current);
      if (!node) return current;
      if (commentDraft === draftFromComment(node.comment)) return current;
      return editorSetComment(current, commentWithAnnotations(commentDraft, node.comment));
    },
    [commentDraft],
  );

  useEffect(() => {
    if (!session) return;
    setCommentDraft(draftFromComment(editorNodeComment(session)));
  }, [session?.snapshot.currentNodeId, session?.snapshot.game]);

  useEffect(() => {
    setArrowFrom(null);
  }, [session?.snapshot.currentNodeId, annotateMode]);

  const mutate = useCallback(
    (updater: (current: OpeningEditorSession) => OpeningEditorSession) => {
      setSession((prev) => {
        if (!prev) return prev;
        return updater(flushComment(prev));
      });
    },
    [flushComment],
  );

  const fen = session ? editorCurrentFen(session) : null;
  const board = useMemo(() => (fen ? boardFromFen(fen) : []), [fen]);
  const node = session ? editorCurrentNode(session) : null;
  const lastMove: LastMove | null = node?.from && node.to ? { from: node.from, to: node.to } : null;

  const showBoardAnnotations = shouldShowOpeningBoardAnnotations('annotate');
  const annotations = useMemo(
    () => parseOpeningBoardAnnotations(node?.comment),
    [node?.comment],
  );
  const boardArrows = useMemo(
    () => (showBoardAnnotations ? annotationsToBoardArrows(annotations) : []),
    [annotations, showBoardAnnotations],
  );
  const boardSquareColors = useMemo(
    () => (showBoardAnnotations ? annotationsToSquareColors(annotations) : undefined),
    [annotations, showBoardAnnotations],
  );
  const hasBoardAnnotations = annotations.arrows.length + annotations.squares.length > 0;

  const updateAnnotations = useCallback(
    (change: (current: OpeningBoardAnnotations) => OpeningBoardAnnotations) => {
      mutate((current) => {
        const currentNode = editorCurrentNode(current);
        if (!currentNode) return current;
        const next = change(parseOpeningBoardAnnotations(currentNode.comment));
        return editorSetComment(
          current,
          mergeCommentWithBoardAnnotations(draftFromComment(currentNode.comment), next),
        );
      });
    },
    [mutate],
  );

  const onAnnotateSquarePress = useCallback(
    (square: string) => {
      if (!node) return;
      if (annotationTool === 'square') {
        setArrowFrom(null);
        updateAnnotations((current) => toggleSquare(current, square, annotationColor));
        return;
      }
      if (arrowFrom == null) {
        setArrowFrom(square);
        return;
      }
      if (arrowFrom === square) {
        setArrowFrom(null);
        return;
      }
      const from = arrowFrom;
      setArrowFrom(null);
      updateAnnotations((current) => toggleArrow(current, from, square, annotationColor));
    },
    [annotationColor, annotationTool, arrowFrom, node, updateAnnotations],
  );

  /** Long-press remains a shortcut to color a square even in arrow tool. */
  const onAnnotateSquareLongPress = useCallback(
    (square: string) => {
      if (!node) return;
      setArrowFrom(null);
      updateAnnotations((current) => toggleSquare(current, square, annotationColor));
    },
    [annotationColor, node, updateAnnotations],
  );

  const clearPositionAnnotations = useCallback(() => {
    confirmAction(
      t('openings.clearPositionAnnotations'),
      t('openings.clearPositionAnnotationsBody'),
      () => {
        setArrowFrom(null);
        updateAnnotations(() => ({ arrows: [], squares: [] }));
      },
      { destructive: true },
    );
  }, [t, updateAnnotations]);

  const getLegalDestinations = useCallback(
    (square: string) => (session ? editorLegalDestinations(session, square) : []),
    [session],
  );

  const movePieceBySquare = useCallback(
    (from: string, to: string) => {
      if (!session) return false;
      const flushed = flushComment(session);
      const result = editorTrySquareMove(flushed, from, to);
      if (!result) return false;
      if (result.kind === 'confirm-variation') {
        setSession(flushed);
        setPendingMove(result.move);
        return true;
      }
      applySession(result.session);
      return true;
    },
    [applySession, flushComment, session],
  );

  const { touchSelected, legalDests, onSquarePress } = useBoardTouchSelection({
    canAct: Boolean(session) && !pendingMove && !busy && !annotateMode,
    getLegalDestinations,
    movePieceBySquare,
  });

  const moveLabel = useMemo(() => {
    if (!session) return '';
    if (!node) return t('openings.startLine');
    return t('openings.currentMove', {
      move: `${node.color === 'white' ? `${node.moveNumber}.` : `${node.moveNumber}...`}${formatSanForDisplay(node.san, chessNotation)}${formatNags(node.nags)}`,
    });
  }, [chessNotation, node, session, t]);

  const allowEditorRemoval = useWebNavigationGuard(
    Boolean(session && (session.dirty || flushComment(session) !== session)),
    () => requestLeave(),
  );
  const leaveEditor = useCallback(() => {
    allowEditorRemoval();
    goBack();
  }, [allowEditorRemoval, goBack]);

  const finishSaveIntent = useCallback(
    (ok: boolean) => {
      const intent = saveIntent;
      setSaveIntent(null);
      if (ok && intent === 'save-and-leave') {
        setLeaveOpen(false);
        leaveEditor();
      }
    },
    [leaveEditor, saveIntent],
  );

  const askDuplicateChoice = useCallback(
    (matches: OpeningDuplicateMatch[]) =>
      new Promise<DuplicateChoice>((resolve) => {
        setDuplicatePrompt({ matches, resolve });
      }),
    [],
  );

  const confirmAnnotationLoss = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        confirmAction(
          t('openings.saveToAnyChess'),
          t('openings.annotationsLostWarning'),
          () => resolve(true),
          { onCancel: () => resolve(false) },
        );
      }),
    [t],
  );

  const saveToLibrary = useCallback(
    async (folderIdOverride?: string): Promise<boolean> => {
      if (!session) return false;
      const flushed = flushComment(session);
      const pgn = editorExportPgn(flushed);
      const displayName = flushed.snapshot.displayName.trim() || t('openings.newStudyDefault');
      const folderId = folderIdOverride || flushed.folderId;
      if (!flushed.fileId && !folderId) {
        try {
          await repertoireService.ensureLoaded();
          setFolders(repertoireService.getFolders());
        } catch {
          setFolders([]);
        }
        setSaveIntent(leaveOpen ? 'save-and-leave' : 'save');
        setLeaveOpen(false);
        setFolderPickOpen(true);
        applySession(flushed);
        return false;
      }
      setBusy(true);
      try {
        await repertoireService.ensureLoaded();
        const previous = flushed.fileId ? repertoireService.getFile(flushed.fileId) : null;
        const chessChanged = !previous || isChessContentChange(previous.pgnText, pgn);
        if (previous && chessChanged) {
          const report = reconcileAnnotationsAfterChessEdit(previous.pgnText, pgn);
          if (report.lostAnnotations) {
            setLeaveOpen(false);
            if (!(await confirmAnnotationLoss())) {
              applySession(flushed);
              return false;
            }
          }
        }
        if (chessChanged && shouldPromptForDuplicates({ intentionalDuplicate: intentionalDuplicateRef.current })) {
          const targetFolderId = previous?.folderId ?? folderId;
          const folderSides = repertoireService.folderSideById();
          const matches = findOpeningDuplicates({
            pgnText: pgn,
            side: folderSides.get(targetFolderId) ?? null,
            excludeFileId: flushed.fileId ?? null,
            files: repertoireService.getAllFiles(),
            folderSideById: folderSides,
          });
          if (matches.length > 0) {
            setLeaveOpen(false);
            const choice = await askDuplicateChoice(matches);
            if (choice !== 'save') {
              applySession(flushed);
              if (choice === 'consult') {
                router.push(
                  `/openings/study?fileId=${encodeURIComponent(matches[0]!.file.id)}` as Href,
                );
              }
              return false;
            }
          }
        }
        if (flushed.fileId) {
          await repertoireService.replacePgn(flushed.fileId, pgn);
          intentionalDuplicateRef.current = false;
          const current = repertoireService.getFile(flushed.fileId);
          if (current && pgnFileDisplayName(current) !== displayName) {
            await repertoireService.renamePgnDisplayName(flushed.fileId, displayName);
          }
          applySession(
            editorMarkSaved({ ...flushed, snapshot: { ...flushed.snapshot, displayName } }, flushed.fileId),
          );
          return true;
        }
        const file = await repertoireService.importPgn(
          folderId,
          `${displayName}.pgn`,
          pgn,
          displayName,
        );
        intentionalDuplicateRef.current = false;
        applySession(
          editorMarkSaved(
            { ...flushed, folderId, snapshot: { ...flushed.snapshot, displayName } },
            file.id,
          ),
        );
        const folder = repertoireService.getFolder(folderId);
        if (folder?.side === 'black' || folder?.side === 'white') {
          setSide(folder.side);
        }
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setSession(flushed);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [
      applySession,
      askDuplicateChoice,
      confirmAnnotationLoss,
      flushComment,
      leaveOpen,
      router,
      session,
      t,
    ],
  );

  const saveIntoFolder = useCallback(
    async (folderId: string) => {
      setFolderPickOpen(false);
      const ok = await saveToLibrary(folderId);
      finishSaveIntent(ok);
    },
    [finishSaveIntent, saveToLibrary],
  );

  const submitCreateFolderForSave = useCallback(async () => {
    if (!createSide) {
      setFormError(t('openings.sideRequired'));
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      const folder = await repertoireService.createFolder(nameDraft, createSide, true);
      setFolders(repertoireService.getFolders());
      setCreateFolderOpen(false);
      await saveIntoFolder(folder.id);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [createSide, nameDraft, saveIntoFolder, t]);

  const exportPgn = useCallback(() => {
    if (!session) return;
    const flushed = flushComment(session);
    applySession(flushed);
    const name = flushed.snapshot.displayName.trim() || 'opening';
    void requestPgnExport(name.endsWith('.pgn') ? name : `${name}.pgn`, editorExportPgn(flushed));
  }, [applySession, flushComment, session]);

  const analyzePosition = useCallback(async () => {
    if (!session) return;
    const flushed = flushComment(session);
    applySession(flushed);
    setParkedOpeningEditor({
      session: flushed,
      commentDraft: editorNodeComment(flushed) || commentDraft,
      side,
      originNodeId: flushed.snapshot.currentNodeId,
      kind: 'analyze-return',
      handoff: externalHandoff,
    });
    const opened = await openEditorPositionInAnalyzer({
      fen: editorCurrentFen(flushed),
      flipped: side === 'black',
    });
    if (!opened) return;
    router.push(opened.href as Href);
  }, [applySession, commentDraft, externalHandoff, flushComment, router, session, side]);

  const requestLeave = useCallback(() => {
    if (!session) {
      leaveEditor();
      return;
    }
    const flushed = flushComment(session);
    if (flushed !== session) applySession(flushed);
    if (flushed.dirty) {
      setLeaveOpen(true);
      return;
    }
    leaveEditor();
  }, [applySession, flushComment, leaveEditor, session]);

  if (access.ready && access.locked) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader title={t('openings.annotatePgn')} />
        <GuestLibraryLock />
      </View>
    );
  }

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (error || !session) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader title={t('openings.annotatePgn')} />
        <Text style={{ color: colors.destructive, paddingHorizontal: 16 }}>{error}</Text>
      </View>
    );
  }

  const commentBefore = node?.commentBefore?.trim() ?? '';

  return (
    <KeyboardAvoidingView
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScreenHeader
        onBack={requestLeave}
        title={session.snapshot.displayName}
        subtitle={t('openings.annotatePgn')}
        backTestID="opening-annotate-back"
        trailing={
          <Pressable
            onPress={() => {
              void analyzePosition();
            }}
            disabled={busy}
            style={[
              styles.headerAnalyze,
              { borderColor: colors.primary, backgroundColor: colors.secondary, opacity: busy ? 0.6 : 1 },
            ]}
            testID="opening-annotate-analyze"
          >
            <Text
              style={{
                color: colors.primary,
                fontFamily: 'Inter_600SemiBold',
                fontSize: 12,
                textAlign: 'center',
              }}
            >
              {t('openings.analyzeThisPosition')}
            </Text>
          </Pressable>
        }
      />

      <TextInput
        value={session.snapshot.displayName}
        onChangeText={(text) => setSession(editorSetDisplayName(session, text))}
        placeholder={t('openings.newPgnNamePlaceholder')}
        placeholderTextColor={colors.mutedForeground}
        style={[
          styles.titleInput,
          { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.input },
        ]}
        testID="opening-annotate-title"
      />

      <ChessBoardSection boardSize={boardSize} testID="opening-annotate-board">
        <ChessBoard
          board={board}
          lastMove={lastMove}
          isFlipped={side === 'black'}
          showCoordinates={showCoordinates}
          sizeMode="wide"
          size={boardSize}
          selectedSquare={annotateMode ? arrowFrom : touchSelected}
          legalDots={annotateMode ? undefined : legalDests}
          onSquarePress={annotateMode ? onAnnotateSquarePress : onSquarePress}
          onSquareLongPress={annotateMode ? onAnnotateSquareLongPress : undefined}
          arrows={boardArrows}
          squareColors={boardSquareColors}
        />
      </ChessBoardSection>

      <Text style={[styles.moveStatus, { color: colors.foreground }]} testID="opening-annotate-move">
        {moveLabel}
      </Text>

      <GameReaderNavControls
        canGoBack={editorCanGoBack(session)}
        canGoForward={editorCanGoForward(session)}
        onStart={() => mutate(editorGoStart)}
        onPrev={() => mutate(editorGoPrev)}
        onNext={() => mutate(editorGoNext)}
        onEnd={() => mutate(editorGoEnd)}
        labels={{
          start: t('parties.start'),
          prev: t('parties.prev'),
          next: t('parties.next'),
          end: t('parties.end'),
        }}
        testID="opening-annotate-nav"
      />

      <ScrollView
        style={styles.scrollFlex}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >

        <View style={styles.rowWrap}>
          <Pressable
            onPress={() => setAnnotateMode((on) => !on)}
            accessibilityRole="button"
            accessibilityState={{ selected: annotateMode }}
            style={[
              styles.chip,
              {
                borderColor: annotateMode ? colors.primary : colors.border,
                backgroundColor: annotateMode ? colors.secondary : colors.card,
              },
            ]}
            testID="opening-annotate-mode-toggle"
          >
            <Text style={[styles.chipLabel, { color: annotateMode ? colors.primary : colors.foreground }]}>
              {annotateMode ? t('openings.playMode') : t('openings.annotationMode')}
            </Text>
          </Pressable>
          <CreateVariantAction
            fileId={session.fileId}
            plyCount={mainLinePlyForNode(session.snapshot.game, session.snapshot.currentNodeId)}
            baseName={session.snapshot.displayName}
            disabled={busy}
            beforeCreate={async () => {
              if (!session.dirty && flushComment(session) === session) return true;
              return saveToLibrary();
            }}
            testID="opening-annotate-create-variant"
          />
        </View>

        {annotateMode ? (
          <View style={styles.annotateTools}>
            <View style={styles.rowWrap}>
              <Pressable
                onPress={() => {
                  setAnnotationTool('arrow');
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: annotationTool === 'arrow' }}
                style={[
                  styles.chip,
                  {
                    borderColor: annotationTool === 'arrow' ? colors.primary : colors.border,
                    backgroundColor: annotationTool === 'arrow' ? colors.secondary : colors.card,
                  },
                ]}
                testID="opening-annotate-tool-arrow"
              >
                <Text
                  style={[
                    styles.chipLabel,
                    { color: annotationTool === 'arrow' ? colors.primary : colors.foreground },
                  ]}
                >
                  {t('openings.annotationToolArrow')}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setAnnotationTool('square');
                  setArrowFrom(null);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: annotationTool === 'square' }}
                style={[
                  styles.chip,
                  {
                    borderColor: annotationTool === 'square' ? colors.primary : colors.border,
                    backgroundColor: annotationTool === 'square' ? colors.secondary : colors.card,
                  },
                ]}
                testID="opening-annotate-tool-square"
              >
                <Text
                  style={[
                    styles.chipLabel,
                    { color: annotationTool === 'square' ? colors.primary : colors.foreground },
                  ]}
                >
                  {t('openings.annotationToolSquare')}
                </Text>
              </Pressable>
            </View>
            <View style={styles.rowWrap}>
              {ANNOTATION_COLOR_KEYS.map((key) => {
                const active = annotationColor === key;
                return (
                  <Pressable
                    key={key}
                    onPress={() => setAnnotationColor(key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={key}
                    hitSlop={6}
                    style={[
                      styles.colorDot,
                      {
                        backgroundColor: OPENING_ANNOTATION_COLORS[key],
                        borderColor: active ? colors.foreground : colors.border,
                        borderWidth: active ? 3 : 1,
                      },
                    ]}
                    testID={`opening-annotate-color-${key}`}
                  />
                );
              })}
              <Pressable
                onPress={clearPositionAnnotations}
                disabled={!hasBoardAnnotations}
                style={[
                  styles.chip,
                  {
                    borderColor: colors.destructive,
                    backgroundColor: colors.card,
                    opacity: hasBoardAnnotations ? 1 : 0.5,
                  },
                ]}
                testID="opening-annotate-clear-annotations"
              >
                <Text style={[styles.chipLabel, { color: colors.destructive }]}>
                  {t('openings.clearPositionAnnotations')}
                </Text>
              </Pressable>
            </View>
            <Text style={[styles.hint, { color: colors.mutedForeground }]} testID="opening-annotate-tool-hint">
              {node
                ? annotationTool === 'square'
                  ? t('openings.annotationSquareHint')
                  : t('openings.annotationArrowHint')
                : t('openings.commentNeedMove')}
            </Text>
          </View>
        ) : null}

        <Text style={[styles.hint, { color: colors.mutedForeground }]}>
          {t('openings.createVariationHint')}
        </Text>

        <OpeningStudyNotation
          game={session.snapshot.game}
          currentNodeId={session.snapshot.currentNodeId}
          onSelectNode={(id) => mutate((current) => editorSelectNode(current, id))}
        />

        {commentBefore ? (
          <Text style={[styles.beforeComment, { color: colors.mutedForeground }]}>
            {commentBefore}
          </Text>
        ) : null}

        <TextInput
          value={commentDraft}
          onChangeText={setCommentDraft}
          placeholder={
            node ? t('openings.commentPlaceholder') : t('openings.commentNeedMove')
          }
          placeholderTextColor={colors.mutedForeground}
          multiline
          editable={Boolean(node)}
          style={[
            styles.commentInput,
            { color: colors.foreground, borderColor: colors.border, backgroundColor: colors.input },
          ]}
          testID="opening-annotate-comment"
        />

        <View style={styles.rowWrap}>
          <Pressable
            onPress={() => mutate((current) => current)}
            disabled={!node}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-save-comment"
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>
              {draftFromComment(node?.comment).trim() ? t('openings.editComment') : t('openings.addComment')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setCommentDraft('');
              mutate((current) =>
                editorSetComment(
                  current,
                  commentWithAnnotations('', editorNodeComment(current)),
                ),
              );
            }}
            disabled={!draftFromComment(node?.comment).trim()}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-delete-comment"
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>
              {t('openings.deleteComment')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => mutate(editorGoParent)}
            disabled={!node?.parentId}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-parent"
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>
              {t('openings.goParentLine')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => mutate(editorDeleteCurrentVariation)}
            disabled={!node}
            style={[styles.chip, { borderColor: colors.destructive, backgroundColor: colors.card }]}
            testID="opening-annotate-delete-variation"
          >
            <Text style={[styles.chipLabel, { color: colors.destructive }]}>
              {t('openings.deleteVariation')}
            </Text>
          </Pressable>
        </View>

        <Text style={[styles.sectionLabel, { color: colors.mutedForeground }]}>
          {t('openings.addAnnotation')}
        </Text>
        <View style={styles.rowWrap}>
          {EDITOR_NAG_CHOICES.map((choice) => {
            const active = Boolean(node?.nags?.includes(choice.nag));
            return (
              <Pressable
                key={choice.nag}
                onPress={() => mutate((current) => editorToggleNag(current, choice.nag))}
                disabled={!node}
                style={[
                  styles.nag,
                  {
                    borderColor: active ? colors.primary : colors.border,
                    backgroundColor: active ? colors.secondary : colors.card,
                  },
                ]}
                testID={`opening-annotate-nag-${choice.glyph}`}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {choice.glyph}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.rowWrap}>
          <Pressable
            onPress={() => {
              if (!session) return;
              applySession(editorUndo(session));
            }}
            disabled={!editorCanUndo(session)}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-undo"
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>{t('openings.undoEdit')}</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              if (!session) return;
              applySession(editorRedo(session));
            }}
            disabled={!editorCanRedo(session)}
            style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-redo"
          >
            <Text style={[styles.chipLabel, { color: colors.foreground }]}>{t('openings.redoEdit')}</Text>
          </Pressable>
        </View>

        <View style={styles.actions}>
          <Pressable
            onPress={() => {
              void saveToLibrary();
            }}
            disabled={busy}
            style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}
            testID="opening-annotate-save"
          >
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.saveToAnyChess')}
            </Text>
          </Pressable>
          <Pressable
            onPress={exportPgn}
            style={[styles.secondaryBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="opening-annotate-export"
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.exportPgn')}
            </Text>
          </Pressable>
        </View>
      </ScrollView>

      <OpeningChoiceModal
        visible={pendingMove != null}
        title={t('openings.confirmVariationTitle')}
        body={t('openings.confirmVariationBody', {
          move: pendingMove ? formatSanForDisplay(pendingMove.san, chessNotation) : '',
        })}
        testID="opening-confirm-variation"
        actions={[
          {
            label: t('common.confirm'),
            testID: 'opening-confirm-variation-ok',
            primary: true,
            onPress: () => {
              if (!pendingMove || !session) return;
              const next = editorAppendMove(session, pendingMove);
              setPendingMove(null);
              applySession(next);
            },
          },
          {
            label: t('common.cancel'),
            testID: 'opening-confirm-variation-cancel',
            onPress: () => setPendingMove(null),
          },
        ]}
      />

      <OpeningChoiceModal
        visible={leaveOpen}
        title={t('openings.unsavedTitle')}
        body={t('openings.unsavedBody')}
        testID="opening-unsaved-modal"
        actions={[
          {
            label: t('openings.saveToAnyChess'),
            testID: 'opening-unsaved-save',
            primary: true,
            onPress: () => {
              void (async () => {
                const ok = await saveToLibrary();
                if (ok) {
                  setLeaveOpen(false);
                  leaveEditor();
                }
              })();
            },
          },
          {
            label: t('openings.leaveWithoutSaving'),
            testID: 'opening-unsaved-leave',
            destructive: true,
            onPress: () => {
              setLeaveOpen(false);
              leaveEditor();
            },
          },
          {
            label: t('common.cancel'),
            testID: 'opening-unsaved-cancel',
            onPress: () => setLeaveOpen(false),
          },
        ]}
      />

      <OpeningChoiceModal
        visible={duplicatePrompt != null}
        title={t('openings.duplicatesTitle')}
        body={t('openings.duplicatesFound', {
          names: duplicatePrompt
            ? duplicatePrompt.matches
                .slice(0, 3)
                .map((m) => m.displayName)
                .join(', ') +
              (duplicatePrompt.matches.length > 3 ? '…' : '')
            : '',
        })}
        testID="opening-duplicates-modal"
        actions={[
          {
            label: t('openings.duplicatesConsult'),
            testID: 'opening-duplicates-consult',
            onPress: () => {
              duplicatePrompt?.resolve('consult');
              setDuplicatePrompt(null);
            },
          },
          {
            label: t('openings.duplicatesSaveAnyway'),
            testID: 'opening-duplicates-save',
            primary: true,
            onPress: () => {
              duplicatePrompt?.resolve('save');
              setDuplicatePrompt(null);
            },
          },
          {
            label: t('openings.duplicatesCancel'),
            testID: 'opening-duplicates-cancel',
            onPress: () => {
              duplicatePrompt?.resolve('cancel');
              setDuplicatePrompt(null);
            },
          },
        ]}
      />

      <FolderPickModal
        visible={folderPickOpen}
        folders={folders}
        busy={busy}
        onSelect={(folderId) => {
          void saveIntoFolder(folderId);
        }}
        onCreateFolder={() => {
          setFolderPickOpen(false);
          setNameDraft('');
          setCreateSide(null);
          setFormError(null);
          setCreateFolderOpen(true);
        }}
        onCancel={() => {
          setFolderPickOpen(false);
          setSaveIntent(null);
        }}
      />

      <NameModal
        visible={createFolderOpen}
        title={t('openings.newRepertoire')}
        placeholder={t('openings.namePlaceholder')}
        value={nameDraft}
        onChangeText={setNameDraft}
        onCancel={() => {
          setCreateFolderOpen(false);
          setFolderPickOpen(true);
        }}
        onSubmit={() => {
          void submitCreateFolderForSave();
        }}
        busy={busy}
        error={formError}
        submitLabel={t('openings.create')}
      >
        <View style={{ gap: 8, marginBottom: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontFamily: 'Inter_500Medium' }}>
            {t('openings.setSide')}
          </Text>
          <RepertoireSidePicker value={createSide} onChange={setCreateSide} />
        </View>
      </NameModal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scrollFlex: { flex: 1 },
  scroll: { gap: 10, paddingBottom: 32 },
  titleInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 16,
    fontFamily: 'Inter_600SemiBold',
  },
  moveStatus: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
  hint: { fontSize: 12, fontFamily: 'Inter_400Regular', textAlign: 'center' },
  beforeComment: { fontSize: 12, fontFamily: 'Inter_400Regular', fontStyle: 'italic' },
  commentInput: {
    minHeight: 88,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlignVertical: 'top',
  },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  annotateTools: { gap: 6 },
  colorDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2 },
  chip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  chipLabel: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
  nag: {
    minWidth: 40,
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
  },
  actions: { gap: 8, paddingTop: 4 },
  headerAnalyze: {
    maxWidth: 150,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  primaryBtn: {
    alignItems: 'center',
    borderRadius: 10,
    paddingVertical: 12,
  },
  secondaryBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
  },
});
