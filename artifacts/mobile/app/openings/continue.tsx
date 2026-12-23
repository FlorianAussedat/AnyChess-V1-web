import { cachedTrainingPathsForPgn } from '@/lib/repertoire';
import { RevisionScoreEpisode, scoreLine } from '@/lib/openingScore/episode';
import { RevisionScoreBilan } from '@/components/openings/RevisionScore';
/**
 * Récite la ligne / Recite the line — recite a repertoire branch from move one.
 * Route kept as /openings/continue for deep-link and stack stability.
 * Query: /openings/continue?folderId=…
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  type AppStateStatus,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';
import { DesignTokens } from '@/constants/designTokens';
import { OpeningExerciseEndActions } from '@/components/openings/OpeningExerciseEndActions';
import {
  buildAssistanceActions,
  buildViewCourseHref,
  hasOtherStudyVariant,
  isOpeningExerciseParkedForCourse,
  parkOpeningExerciseAttempt,
  peekParkedOpeningExerciseAttempt,
  pickOtherStudyVariant,
  takeParkedOpeningExerciseAttempt,
} from '@/lib/openingExerciseNav';
import { classifyExerciseResult } from '@/lib/openingPedagogy';
import {
  resolvedCommentOnReviewedLinePly,
  resolvedFinalLineComment,
} from '@/lib/repertoire/reviewLineComment';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useCancelSpeechOnLeave } from '@/hooks/useCancelSpeechOnLeave';
import { ChessMoveInput } from '@/components/game/ChessMoveInput';
import { ScreenHeader } from '@/components/ScreenHeader';
import { NumberedSanRows } from '@/components/moves/NumberedSanRows';
import { ExpectedMoveAssistBlock } from '@/components/openings/ExpectedMoveAssistBlock';
import { sideLabel } from '@/components/RepertoireSidePicker';
import { useActiveSessionBack } from '@/hooks/useActiveSessionBack';
import { repertoireService, mixedTrainingKey, pickMixedLine, filterEntriesByReviewSide, ephemeralSessionForOrigin, getEphemeralOpeningSession, repertoireFromSans, leaveEphemeralOpeningExercise, applyReviewPick, pickReviewLineFromMemory, listReviewPoolEntries, openingReviewLineActivationStore, recordOpeningRevisionResult, setEphemeralOpeningSession, trainingPathsForPgn } from '@/lib/repertoire';
import { buildSameSideScopedExercise } from '@/lib/repertoire/sameSideExerciseScope';
import {
  emptyBifurcationAttribution,
  mayWriteFullReviewSuccess,
  recordBifurcation,
  serializeBifurcationAttribution,
  type BifurcationAttribution,
} from '@/lib/repertoire/alternateContinuations';
import {
  pickReviewLineRespectingSessionScope,
  resolveNextReviewPickLive,
  requeueFailedOpeningLine,
} from '@/lib/openingRevision';
import type { ReviewSideFilter } from '@/lib/repertoire';
import { getOpeningDisplayName } from '@/lib/openings';
import { formatSanForDisplay } from '@/lib/chess/notation';
import { usePreferences } from '@/hooks/usePreferences';
import { sanToVerbal } from '@/lib/chessParser';
import { parseChessVoice } from '@/lib/voice';
import {
  ContinueLineSession,
  type ContinueLineSessionSnapshot,
} from '@/lib/continueLine';
import { continueLineRecentStorage } from '@/lib/continueLine/recentStore';
import { persistReciteOpeningStats, newOpeningStatsId, openingStatsStore, getOpeningStatsStore, reciteSummaryToStatsRecords } from '@/lib/openingStats';
import { openingEnrichmentStore, getOpeningEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import type { OpeningStatsStore } from '@/lib/openingStats/OpeningStatsStore';
import type { OpeningEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { useSpeechInput } from '@/services/SpeechRecognitionService';
import { speechService } from '@/services/SpeechService';
import { useAudioSettings } from '@/hooks/useAudioSettings';
import { ReciteEndPanel } from '@/components/openings/ReciteEndPanel';
import { ChessBoard } from '@/components/ChessBoard';
import { boardFromFen } from '@/lib/chessCulture';
import type { OpeningExerciseFeeling } from '@/lib/openingStats/types';
import { presentAppDialog } from '@/lib/ui/appDialogStore';
import {
  assistPieceNameKey,
  pieceKindFromSan,
  resolveExpectedMoveInfo,
} from '@/lib/openingsAssistance';

function openingLabelFromRepertoire(rep: {
  headers: Array<Record<string, string>>;
}): string | null {
  return getOpeningDisplayName({ headersList: rep.headers });
}

export default function ContinueLineScreen() {
  useCancelSpeechOnLeave('/openings/continue');
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { soundEnabled } = useAudioSettings();
  const { chessNotation } = usePreferences();

  const { folderId, folderIds, fileId, gameIndex, side: sideParam, from } = useLocalSearchParams<{
    folderId?: string;
    fileId?: string;
    gameIndex?: string;
    folderIds?: string;
    side?: string;
    from?: string;
  }>();
  const fromOrigin = Array.isArray(from) ? from[0] : from;

  const reviewSide: ReviewSideFilter | null =
    sideParam === 'white' || sideParam === 'black' || sideParam === 'all'
      ? sideParam
      : null;

  const mixedFolderIds = folderIds
    ? folderIds.split(',').map((s) => s.trim()).filter(Boolean)
    : folderId
      ? [folderId]
      : [];
  const isMixed = mixedFolderIds.length > 1 || reviewSide === 'all';
  const recentKey = `${fileId ?? 'all'}:${gameIndex ?? 'all'}:` + (isMixed
    ? mixedTrainingKey(mixedFolderIds.length > 0 ? mixedFolderIds : [reviewSide ?? 'all'])
    : mixedFolderIds[0] ?? '');

  const historyScrollRef = useRef<ScrollView>(null);
  const sessionRef = useRef(new ContinueLineSession());
  const ephConsumedRef = useRef(false);
  const [snap, setSnap] = useState<ContinueLineSessionSnapshot>(
    () => sessionRef.current.snapshot(),
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [assistBlock, setAssistBlock] = useState<{
    level: 'hint' | 'reveal-move' | 'reveal-line';
    label: string;
    cue: string | null;
    comment: string | null;
    remainingSans?: string[];
    lineSans?: string[];
    expectedPlyIndex?: number;
  } | null>(null);
  /** Display-only seek into a revealed line (does not mutate recite stats). */
  const [lineSeekPly, setLineSeekPly] = useState<number | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [bilanShown, setBilanShown] = useState(false);
  const [endFeeling, setEndFeeling] = useState<OpeningExerciseFeeling | null>(null);
  /** Post-end board reveal only — never feeds stats / mastery. */
  const [boardRevealed, setBoardRevealed] = useState(false);
  /** Mid-exercise board on demand (L2/L3 arrows); display-only. */
  const [assistBoardVisible, setAssistBoardVisible] = useState(false);
  const [assistArrow, setAssistArrow] = useState<{ from: string; to: string } | null>(null);
  const [endEvents, setEndEvents] = useState<
    ReturnType<ContinueLineSession['getSummary']>['events']
  >([]);
  const [theorySans, setTheorySans] = useState<string[]>([]);
  const folderIdRef = useRef(mixedFolderIds[0]);
  const activeFolderIdRef = useRef<string | null>(null);
  const reviewLineRef = useRef<{
    fileId: string;
    pathId: string;
    folderId?: string;
    lineName?: string | null;
    side?: 'white' | 'black';
  } | null>(null);
  const bifurcationRef = useRef<BifurcationAttribution | null>(null);
  const learningContinuationRef = useRef(false);
  const reviewSideRef = useRef<'white' | 'black' | undefined>(undefined);
  const reviewRecordedRef = useRef(false);
  const statsSessionIdRef = useRef<string | null>(null);
  const statsLineRef = useRef<{
    fileId: string;
    pathId: string;
    folderId?: string;
    lineName?: string | null;
    side?: 'white' | 'black';
  } | null>(null);
  const statsPersistedRef = useRef(false);

  useEffect(() => {
    folderIdRef.current = mixedFolderIds[0];
  }, [mixedFolderIds.join(','), fileId, gameIndex]);

  useEffect(() => {
    const unsub = speechService.onSpeakingChange(setIsSpeaking);
    return () => {
      unsub();
      speechService.stop();
    };
  }, []);

  useEffect(() => {
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    }).catch(() => {});
  }, []);

  const speak = useCallback(
    (text: string) => {
      if (!soundEnabled) return;
      speechService.speak(text, { flush: true });
    },
    [soundEnabled],
  );

  const quitToRepertoire = useCallback(() => {
    leaveEphemeralOpeningExercise();
    router.replace(
      (isMixed
        ? '/openings'
        : activeFolderIdRef.current
          ? `/openings/${encodeURIComponent(activeFolderIdRef.current)}`
          : '/openings') as Href,
    );
  }, [isMixed, router]);

  const scoreRef = useRef<RevisionScoreEpisode | null>(null);
  const [scoreEpisodeId, setScoreEpisodeId] = useState<string>();
  const [scoreTarget, setScoreTarget] = useState<{ fileId: string; pathId: string } | null>(null);
  const startScore = useCallback((resumeId?: string, inferred?: { fileId: string; pathId: string }) => {
    const line = statsLineRef.current ?? inferred ?? null;
    setScoreTarget(line);
    const side = sessionRef.current.snapshot().trainingSide;
    const episode = new RevisionScoreEpisode('recite', scoreLine(line?.fileId, line?.pathId, side), resumeId);
    scoreRef.current = episode;
    void episode.ready.then(id => {
      if (scoreRef.current === episode) setScoreEpisodeId(id);
    });
  }, []);

  const statsStatusRef = useRef<'completed' | 'abandoned' | 'interrupted' | null>(
    null,
  );
  const statsStoreRef = useRef<OpeningStatsStore | null>(null);
  const enrichmentStoreRef = useRef<OpeningEnrichmentStore | null>(null);
  if (!statsStoreRef.current) {
    try {
      statsStoreRef.current = getOpeningStatsStore();
      enrichmentStoreRef.current = getOpeningEnrichmentStore();
    } catch {
      statsStoreRef.current = null;
      enrichmentStoreRef.current = null;
    }
  }

  const persistCurrentStats = useCallback(
    (status: 'completed' | 'abandoned' | 'interrupted') => {
      const line = statsLineRef.current ?? reviewLineRef.current;
      const sessionId = statsSessionIdRef.current;
      if (!line?.fileId || !line.pathId || !sessionId) return;
      const summary = sessionRef.current.getSummary({
        abandoned: status === 'abandoned' || status === 'interrupted',
      });
      const evaluated = summary.events.some(
        (e) =>
          e.outcome !== 'completed' &&
          e.outcome !== 'abandoned' &&
          e.outcome !== 'invalid-input',
      );
      // No ghost sessions: interrupt/abandon before any evaluated ply is a no-op.
      if (!evaluated && status !== 'completed') return;
      // Idempotent finalize; allow completed to supersede an earlier interrupt flush.
      if (statsPersistedRef.current) {
        if (!(statsStatusRef.current === 'interrupted' && status === 'completed')) {
          return;
        }
      }
      statsPersistedRef.current = true;
      statsStatusRef.current = status;
      const contentRevision =
        enrichmentStoreRef.current?.getFileMeta(line.fileId)?.contentRevision ?? null;
      const attr = bifurcationRef.current;
      if (attr) {
        attr.attemptId = sessionId;
      }
      const statsStore = statsStoreRef.current;
      if (!statsStore) return;
      void persistReciteOpeningStats({
        summary,
        fileId: line.fileId,
        pathId: line.pathId,
        contentRevision,
        sessionId,
        status,
        // Board presence follows modality (Recite), not the Review selection strategy.
        exerciseMode: 'recite-line',
        bifurcation: attr ? serializeBifurcationAttribution(attr) : null,
      }, statsStore).catch(() => {
        statsPersistedRef.current = false;
        statsStatusRef.current = null;
      });
    },
    [],
  );

  const showBilanIfNeeded = useCallback(
    (next: ContinueLineSessionSnapshot) => {
      if (next.phase !== 'completed' || bilanShown) return;
      setBilanShown(true);
      setBoardRevealed(false);
      setEndFeeling(null);
      const summary = sessionRef.current.getSummary({ abandoned: false });
      setEndEvents(summary.events);
      setTheorySans(sessionRef.current.getPath()?.sans.slice() ?? []);
      const path = sessionRef.current.getPath();
      if (next.lineCompleted && next.expectedUserMoves > 0) {
        scoreRef.current?.finish(path?.sans, next.recitedSans, bifurcationRef.current?.creditMode ?? 'full', path?.id);
      } else scoreRef.current?.event('interrupt');
      persistCurrentStats('completed');
      // Corrective requeue is EXTRA beyond the planned session length (bounded).
      if (
        fromOrigin === 'review' &&
        reviewLineRef.current &&
        (summary.revealedCount > 0 || summary.totalErrors >= 2)
      ) {
        requeueFailedOpeningLine(
          reviewLineRef.current.fileId,
          reviewLineRef.current.pathId,
        );
      }
      // In-screen ReciteEndPanel (Play-style) replaces the old dialog bilan.
    },
    [bilanShown, fromOrigin, persistCurrentStats],
  );

  const startExerciseRef = useRef<() => Promise<void>>(async () => {});

  const presentationRef = useRef(0);
  const startExercise = useCallback(async () => {
    const presentation = ++presentationRef.current;
    const replaced = () => presentation !== presentationRef.current;
    setLoading(true);
    setLoadError(null);
    setFeedback(null);
    setAssistBlock(null);
    setLineSeekPly(null);
    setBilanShown(false);
    setBoardRevealed(false);
    setEndEvents([]);
    setTheorySans([]);
    try {
      await repertoireService.ensureLoaded();
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
      await repertoireService.migrateReviewLineActivation().catch(() => {
        // Cold review stays empty until migration succeeds — never full legacy pool.
      });
      if (replaced()) return;
      reviewRecordedRef.current = false;
      reviewLineRef.current = null;
      statsPersistedRef.current = false;
      statsStatusRef.current = null;
      const parkedResume = peekParkedOpeningExerciseAttempt();
      const resumeParked =
        parkedResume?.mode === 'recite-line' ? parkedResume : null;
      statsSessionIdRef.current =
        resumeParked?.attemptId ??
        getEphemeralOpeningSession()?.resumeAttemptId ??
        newOpeningStatsId('osess');
      statsLineRef.current = null;
      scoreRef.current?.leave();
      scoreRef.current = null;
      const eph = ephemeralSessionForOrigin(fromOrigin);
      if (eph?.origin === 'study') {
        const scoped = buildSameSideScopedExercise(eph);
        const rep = scoped.repertoire;
        const path =
          rep.trainingPaths?.find((p) => p.id === eph.pathId) ??
          rep.trainingPaths?.find(
            (p) => p.sans.join(' ') === eph.pathSans.join(' '),
          ) ??
          null;
        if (!path) {
          setLoadError(t('openings.startFailed'));
          setLoading(false);
          return;
        }
        const session = sessionRef.current;
        session.setAlternateScope({
          index: scoped.alternateIndex,
          preferFileId: eph.fileId,
          preferFolderId: eph.folderId,
          targetFileId: eph.fileId,
          targetFolderId: eph.folderId,
          preferActivated: false,
        });
        activeFolderIdRef.current = eph.folderId;
        learningContinuationRef.current = false;
        bifurcationRef.current = emptyBifurcationAttribution({
          attemptId: statsSessionIdRef.current,
          fileId: eph.fileId,
          pathId: path.id,
          folderId: eph.folderId,
          lineName: eph.lineName ?? eph.displayName,
          trainingSide: eph.side,
          originMode: 'study',
        });
        statsLineRef.current = {
          fileId: eph.fileId,
          pathId: path.id,
          folderId: eph.folderId,
          lineName: eph.lineName ?? eph.displayName,
          side: eph.side,
        };
        session.start(rep, eph.displayName, {
          recentPathIds: [],
          sourceLabel: eph.lineName ?? eph.displayName,
          path,
          folderId: eph.folderId,
          trainingSide: eph.side,
        });
        let next = session.snapshot();
        if (next.phase === 'error') {
          setLoadError(next.errorMessage ?? t('openings.startFailed'));
          setLoading(false);
          setSnap(next);
          return;
        }
        if (
          resumeParked &&
          resumeParked.pathId === (path?.id ?? eph.pathId)
        ) {
          const taken = takeParkedOpeningExerciseAttempt(resumeParked.pathId);
          if (taken) {
            startScore(taken.scoreEpisodeId);
            const restored = session.restoreParkedProgress({
              playedSans: taken.playedSans,
              hintsUsed: taken.hintsUsed,
              revealedCount: taken.revealedMoveCount,
              fullSolutionRequested: taken.fullSolutionRequested,
              totalErrors: taken.totalErrors,
              courseConsulted: taken.courseConsulted,
            });
            setSnap(restored);
            if (taken.boardHidden) setBoardRevealed(false);
            setLoading(false);
            setFeedback(null);
            return;
          }
        }
        startScore();
        const begun = session.beginRecitation();
        setSnap(begun.snapshot);
        setLoading(false);
        setFeedback(null);
        if (soundEnabled) {
          const sideHint = begun.snapshot.trainingSide
            ? ` (${sideLabel(begun.snapshot.trainingSide)})`
            : '';
          speak(t('openings.continueFromStartSpeak', { side: sideHint }));
        }
        return;
      }

      if (fromOrigin === 'review') {
        const existing = eph && eph.origin === 'review' && !ephConsumedRef.current ? eph : null;
        ephConsumedRef.current = true;
        if (existing?.side) reviewSideRef.current = existing.side;
        const sessionData = existing
          ? eph!
          : await (async () => {
              const pick =
                (await resolveNextReviewPickLive({
                  folders: repertoireService.getFolders(),
                  files: repertoireService.getAllFiles(),
                  exerciseMode: 'recite-line',
                }).catch(() => null)) ??
                pickReviewLineRespectingSessionScope(
                  repertoireService.getFolders(),
                  repertoireService.getAllFiles(),
                  undefined,
                  reviewSideRef.current,
                );
              return !replaced() && pick ? applyReviewPick(pick, 'review') : null;
            })();
        if (replaced()) return;
        if (sessionData) {
          reviewSideRef.current = sessionData.side;
          const scoped = buildSameSideScopedExercise(sessionData);
          const rep = scoped.repertoire;
          const path =
            rep.trainingPaths?.find((p) => p.id === sessionData.pathId) ??
            rep.trainingPaths?.find(
              (p) => p.sans.join(' ') === sessionData.pathSans.join(' '),
            ) ??
            null;
          if (!path) {
            setLoadError(t('openings.startFailed'));
            setLoading(false);
            return;
          }
          const session = sessionRef.current;
          session.setAlternateScope({
            index: scoped.alternateIndex,
            preferFileId: sessionData.fileId,
            preferFolderId: sessionData.folderId,
            targetFileId: sessionData.fileId,
            targetFolderId: sessionData.folderId,
            preferActivated: true,
          });
          activeFolderIdRef.current = sessionData.folderId;
          learningContinuationRef.current = false;
          bifurcationRef.current = emptyBifurcationAttribution({
            attemptId: statsSessionIdRef.current,
            fileId: sessionData.fileId,
            pathId: path.id,
            folderId: sessionData.folderId,
            lineName: sessionData.lineName ?? sessionData.displayName,
            trainingSide: sessionData.side,
            originMode: 'review',
          });
          session.start(rep, sessionData.displayName, {
            path,
            folderId: sessionData.folderId,
            trainingSide: sessionData.side,
            sourceLabel: sessionData.lineName ?? sessionData.displayName,
          });
          reviewLineRef.current = {
            fileId: sessionData.fileId,
            pathId: path.id,
            folderId: sessionData.folderId,
            lineName: sessionData.lineName ?? sessionData.displayName,
            side: sessionData.side,
          };
          statsLineRef.current = { ...reviewLineRef.current };
          if (
            resumeParked &&
            resumeParked.pathId === reviewLineRef.current.pathId
          ) {
            const taken = takeParkedOpeningExerciseAttempt(resumeParked.pathId);
            if (taken) {
              startScore(taken.scoreEpisodeId);
              const restored = session.restoreParkedProgress({
                playedSans: taken.playedSans,
                hintsUsed: taken.hintsUsed,
                revealedCount: taken.revealedMoveCount,
                fullSolutionRequested: taken.fullSolutionRequested,
                totalErrors: taken.totalErrors,
                courseConsulted: taken.courseConsulted,
              });
              setSnap(restored);
              if (taken.boardHidden) setBoardRevealed(false);
              setLoading(false);
              return;
            }
          }
          startScore();
          const begun = session.beginRecitation();
          setSnap(begun.snapshot);
          setLoading(false);
          if (soundEnabled) {
            const sideHint = begun.snapshot.trainingSide
              ? ` (${sideLabel(begun.snapshot.trainingSide)})`
              : '';
            speak(t('openings.continueFromStartSpeak', { side: sideHint }));
          }
          return;
        }
      }

      if (mixedFolderIds.length === 0) {
        setLoadError(t('openings.folderIdMissing'));
        setLoading(false);
        return;
      }
      const entries = [];
      for (const id of mixedFolderIds) {
        const folder = repertoireService.getFolder(id);
        if (!folder) {
          setLoadError(t('openings.repertoireNotFound'));
          setLoading(false);
          return;
        }
        if (!folder.side) {
          setLoadError(t('openings.noSideAssigned', { name: folder.name }));
          setLoading(false);
          return;
        }
        const { repertoire: rep, fileCount, issues } =
          await repertoireService.buildFolderRepertoire(id, fileId, gameIndex === undefined ? undefined : Number(gameIndex));
        if (replaced()) return;
        if (fileCount === 0 || rep.positionCount === 0) {
          setLoadError(
            issues[0]?.message ??
              t('openings.noPlayablePositions', { name: folder.name }),
          );
          setLoading(false);
          return;
        }
        entries.push({ folder, repertoire: rep });
      }

      const pool = reviewSide
        ? filterEntriesByReviewSide(entries, reviewSide)
        : entries;
      if (pool.length === 0) {
        setLoadError(
          reviewSide === 'white'
            ? t('openings.noWhiteToReview')
            : reviewSide === 'black'
              ? t('openings.noBlackToReview')
              : t('openings.noToReview'),
        );
        setLoading(false);
        return;
      }

      const recent = await continueLineRecentStorage.getRecentPathIds(recentKey);
      if (replaced()) return;
      const session = sessionRef.current;
      const useMixed = isMixed || pool.length > 1;

      if (useMixed) {
        const pick = pickMixedLine(pool, { recentPathIds: recent });
        if (!pick) {
          setLoadError(t('openings.mixedPickFailed'));
          setLoading(false);
          return;
        }
        activeFolderIdRef.current = pick.folderId;
        session.start(pick.repertoire, pick.repertoireName, {
          recentPathIds: recent,
          sourceLabel: openingLabelFromRepertoire(pick.repertoire),
          path: pick.path,
          folderId: pick.folderId,
          trainingSide: pick.side,
        });
      } else {
        const folder = pool[0].folder;
        activeFolderIdRef.current = folder.id;
        session.start(pool[0].repertoire, folder.name, {
          recentPathIds: recent,
          sourceLabel: openingLabelFromRepertoire(pool[0].repertoire),
          folderId: folder.id,
          trainingSide: folder.side,
        });
      }

      let next = session.snapshot();
      if (next.phase === 'error') {
        setLoadError(next.errorMessage ?? t('openings.startFailed'));
        setLoading(false);
        setSnap(next);
        return;
      }

      const begun = session.beginRecitation();
      next = begun.snapshot;
      setSnap(next);

      const pathId = session.getPathId();
      const activeId = activeFolderIdRef.current;
      if (pathId && activeId) {
        const storageId = useMixed ? `${activeId}:${pathId}` : pathId;
        void continueLineRecentStorage.pushRecentPathId(recentKey, storageId).catch(() => {});
      }
      const paramFileId = Array.isArray(fileId) ? fileId[0] : fileId;
      if (paramFileId && pathId) {
        statsLineRef.current = { fileId: paramFileId, pathId };
      }
      let inferred;
      if (!statsLineRef.current && pathId && activeId) {
        const matches = repertoireService.getAllFiles().filter(f => f.folderId === activeId && f.enabled !== false &&
          cachedTrainingPathsForPgn(f.pgnText).some(p => p.id === pathId));
        if (matches.length === 1) inferred = { fileId: matches[0]!.id, pathId };
      }
      startScore(undefined, inferred);
      setLoading(false);

      const sideHint = next.trainingSide ? ` (${sideLabel(next.trainingSide)})` : '';
      setFeedback(null);
      if (soundEnabled) {
        speak(t('openings.continueFromStartSpeak', { side: sideHint }));
      }
    } catch (err) {
      if (replaced()) return;
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  }, [fileId, fromOrigin, gameIndex, mixedFolderIds, isMixed, recentKey, reviewSide, soundEnabled, speak, startScore, t]);

  startExerciseRef.current = startExercise;

  const retrySame = useCallback(async () => {
    if (mixedFolderIds.length === 0) return;
    setLoading(true);
    setFeedback(null);
    setAssistBlock(null);
    setLineSeekPly(null);
    setBilanShown(false);
    setBoardRevealed(false);
    setEndEvents([]);
    setTheorySans([]);
    // Fresh stats session — do not reopen the previous completed attempt.
    statsPersistedRef.current = false;
    statsStatusRef.current = null;
    statsSessionIdRef.current = newOpeningStatsId('osess');
    reviewRecordedRef.current = false;
    try {
      await repertoireService.ensureLoaded();
      const session = sessionRef.current;
      const path = session.getPath();
      const activeId = activeFolderIdRef.current ?? mixedFolderIds[0];
      const folder = repertoireService.getFolder(activeId);
      if (!folder) {
        setLoadError(t('openings.repertoireNotFound'));
        setLoading(false);
        return;
      }
      const { repertoire: rep } = await repertoireService.buildFolderRepertoire(activeId, fileId, gameIndex === undefined ? undefined : Number(gameIndex));
      if (!path) {
        await startExercise();
        return;
      }
      scoreRef.current?.retry();
      session.start(rep, folder.name, {
        path,
        folderId: folder.id,
        trainingSide: folder.side,
        sourceLabel: openingLabelFromRepertoire(rep),
      });
      const begun = session.beginRecitation();
      setSnap(begun.snapshot);
      setLoading(false);
      setFeedback(null);
      if (soundEnabled) {
        speak(t('openings.continueFromStartSpeak', { side: '' }));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  }, [fileId, gameIndex, mixedFolderIds, soundEnabled, speak, startExercise, t]);

  useEffect(() => {
    startExercise();
    return () => {
      presentationRef.current++;
      speechService.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixedFolderIds.join(','), fileId, gameIndex]);

  const maybeRecordReview = useCallback(
    (next: ContinueLineSessionSnapshot) => {
      if (
        fromOrigin !== 'review' ||
        learningContinuationRef.current ||
        reviewRecordedRef.current ||
        !reviewLineRef.current ||
        next.phase !== 'completed'
      ) {
        return;
      }
      const attr = bifurcationRef.current;
      if (attr && !mayWriteFullReviewSuccess(attr)) {
        reviewRecordedRef.current = true;
        return;
      }
      reviewRecordedRef.current = true;
      const perfect =
        next.totalErrors === 0 &&
        next.revealedCount === 0 &&
        next.lineCompleted &&
        (!attr || attr.creditMode === 'full');
      void recordOpeningRevisionResult(
        'review',
        attr?.creditFileId || reviewLineRef.current.fileId,
        attr?.creditPathId || reviewLineRef.current.pathId,
        perfect ? 'success' : 'failure',
      );
    },
    [fromOrigin],
  );

  const submitted = useRef<string | null>(null);
  const applyRaw = useCallback(
    (raw: string) => {
      const session = sessionRef.current;
      if (session.snapshot().phase !== 'reciting') return;

      const probe = new Chess(session.snapshot().currentFen);
      const parsed = parseChessVoice(raw, probe, { mode: 'opening' });

      if (parsed.type === 'command') {
        return;
      }
      if (parsed.type === 'unrecognized' || parsed.type === 'ambiguous') {
        session.recordRecognitionFailure();
        setFeedback(
          parsed.type === 'ambiguous'
            ? t('openings.ambiguousRetry')
            : t('openings.unrecognizedRetry'),
        );
        return;
      }
      if (parsed.type === 'illegal') {
        session.recordRecognitionFailure();
        setFeedback(t('openings.notPlayable'));
        return;
      }

      const move = parsed.move as Move;
      const submission = `${probe.fen()}:${move.san}`;
      if (submitted.current === submission) return;
      submitted.current = submission;
      queueMicrotask(() => {
        if (submitted.current === submission) submitted.current = null;
      });
      const before = session.snapshot();
      const result = session.applyChessMove(move);
      if (result.snapshot.totalErrors > before.totalErrors) {
        scoreRef.current?.observe('wrong', { ply: before.progressHalfMoves, san: move.san });
      }
      setSnap(result.snapshot);

      // Lot 04 reliability: refresh full continuation identity BEFORE bilan/stats.
      if (result.kind === 'correct' && result.alternateHit) {
        const hit = result.alternateHit;
        const identity = {
          fileId: hit.fileId,
          pathId: hit.pathId,
          folderId: hit.folderId,
          lineName: hit.lineName ?? hit.displayName,
          side: hit.trainingSide ?? statsLineRef.current?.side,
        };
        scoreRef.current?.switchLine(scoreLine(identity.fileId, identity.pathId, identity.side));
        setScoreTarget(identity);
        statsLineRef.current = identity;
        reviewLineRef.current = identity;
        activeFolderIdRef.current = hit.folderId || activeFolderIdRef.current;
        if (result.offReviewProgramme) {
          learningContinuationRef.current = true;
        }
        if (bifurcationRef.current) {
          bifurcationRef.current = recordBifurcation(bifurcationRef.current, {
            ply: hit.plyIndex,
            hit,
            offReviewProgramme: result.offReviewProgramme === true,
            leftTargetedScope: result.leftTargetedScope === true,
          });
        }
        const eph = getEphemeralOpeningSession();
        if (eph) {
          setEphemeralOpeningSession({
            ...eph,
            fileId: hit.fileId,
            folderId: hit.folderId || eph.folderId,
            pathId: hit.pathId,
            pathSans: [...hit.sans],
            lineName: hit.lineName ?? hit.displayName,
            origin: result.offReviewProgramme ? 'study' : eph.origin,
            autoUnmastered: result.offReviewProgramme ? true : eph.autoUnmastered,
          });
        }
      } else if (
        result.kind === 'correct' &&
        result.snapshot.lineId &&
        statsLineRef.current
      ) {
        statsLineRef.current = {
          ...statsLineRef.current,
          pathId: result.snapshot.lineId,
        };
      }

      if (result.kind === 'correct') scoreRef.current?.observe('progress', { ply: before.progressHalfMoves, san: move.san });
      maybeRecordReview(result.snapshot);

      if (result.kind === 'correct') {
        setAssistBlock(null);
        setLineSeekPly(null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        if (result.snapshot.phase === 'completed') {
          setFeedback(result.variantBanner ?? t('openings.lineComplete'));
          speak(t('openings.lineComplete'));
          showBilanIfNeeded(result.snapshot);
        } else {
          const opponent = result.autoPlayedSans?.[result.autoPlayedSans.length - 1];
          const ok = opponent
            ? `${t('openings.okMove', { san: formatSanForDisplay(move.san, chessNotation) })} · ${t('openings.reciteLastOpponent', { move: formatSanForDisplay(opponent, chessNotation) })}`
            : t('openings.okMove', { san: formatSanForDisplay(move.san, chessNotation) });
          setFeedback(result.variantBanner ? `${result.variantBanner} · ${ok}` : ok);
        }
        return;
      }

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      const played = formatSanForDisplay(result.snapshot.incorrectSan ?? '?', chessNotation);
      setFeedback(t('openings.reciteWrongRetry', { move: played }));
      if (soundEnabled) {
        speak(
          t('openings.incorrectSpeak', {
            move: sanToVerbal(result.snapshot.incorrectSan ?? ''),
            suite: '',
          }),
        );
      }
    },
    [chessNotation, maybeRecordReview, showBilanIfNeeded, soundEnabled, speak, t],
  );

  const onReveal = useCallback(() => {
    const session = sessionRef.current;
    if (session.snapshot().phase !== 'reciting') return;
    const expectedSan = session.snapshot().availableSans[0] ?? session.snapshot().validAlternatives[0];
    const line = statsLineRef.current ?? reviewLineRef.current;
    const file = line ? repertoireService.getFile(line.fileId) : null;
    const comment = resolvedCommentOnReviewedLinePly(
      file?.pgnText, session.getPath()?.sans ?? [], session.snapshot().progressHalfMoves, line?.fileId,
    );
    const ply = session.snapshot().progressHalfMoves;
    const result = session.revealExpectedMove();
    if (result.kind === 'revealed') scoreRef.current?.observe('reveal', { ply, detail: 'move' });
    setSnap(result.snapshot);
    maybeRecordReview(result.snapshot);
    setFeedback(null);
    setAssistBlock({ level: 'reveal-move', label: expectedSan ?? '', cue: null, comment });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    if (result.snapshot.phase === 'completed') {
      speak(t('openings.lineComplete'));
      showBilanIfNeeded(result.snapshot);
    } else if (soundEnabled) {
      speak(t('openings.reciteRevealedMove', { move: sanToVerbal(expectedSan ?? '') }));
    }
  }, [maybeRecordReview, showBilanIfNeeded, soundEnabled, speak, t]);

  const applyRef = useRef(applyRaw);
  useEffect(() => {
    applyRef.current = applyRaw;
  }, [applyRaw]);

  const finished = snap.phase === 'completed' || snap.phase === 'error';

  const courseLine = statsLineRef.current ?? reviewLineRef.current;
  const courseFile = courseLine ? repertoireService.getFile(courseLine.fileId) : null;
  const studySession = fromOrigin === 'study' ? ephemeralSessionForOrigin(fromOrigin) : null;
  const coursePaths = useMemo(
    () => finished && studySession && courseFile ? trainingPathsForPgn(courseFile.pgnText) : [],
    [courseFile, finished, studySession],
  );
  const result = useMemo(() => {
    if (snap.phase !== 'completed') return null;
    const records = reciteSummaryToStatsRecords({
      summary: sessionRef.current.getSummary({ abandoned: false }),
      fileId: courseLine?.fileId ?? 'local',
      pathId: courseLine?.pathId ?? 'local',
      sessionId: statsSessionIdRef.current ?? 'display',
    });
    return records ? classifyExerciseResult({
      session: records.session, requirePlyDetail: false, hasPlyEvents: records.events.length > 0,
    }) : null;
  }, [courseLine, snap]);
  const [activationTick, setActivationTick] = useState(0);
  useEffect(() => {
    void openingReviewLineActivationStore.ensureLoaded().then(() => {
      setActivationTick((n) => n + 1);
    });
  }, [courseLine?.fileId, courseLine?.pathId]);
  const lineActivated = useMemo(() => {
    void activationTick;
    if (!courseLine?.fileId || !courseLine?.pathId) return false;
    return openingReviewLineActivationStore.isActivated(courseLine.fileId, courseLine.pathId);
  }, [activationTick, courseLine?.fileId, courseLine?.pathId]);
  const canAddToReview =
    !!courseLine && fromOrigin !== 'review' && !lineActivated;
  const highlightAddToReview =
    canAddToReview &&
    (result?.category === 'perfect' || result?.category === 'corrected');

  const viewCourse = courseLine && courseFile ? () => {
    const eph = getEphemeralOpeningSession();
    const pathId = studySession?.pathId ?? courseLine.pathId;
    const pathSans =
      eph?.pathSans?.slice() ??
      sessionRef.current.getPath()?.sans.slice() ??
      [];
    const attemptId =
      eph?.resumeAttemptId ??
      statsSessionIdRef.current ??
      newOpeningStatsId('osess');
    statsSessionIdRef.current = attemptId;
    sessionRef.current.markCourseConsulted();
    setSnap(sessionRef.current.snapshot());
    if (eph) {
      setEphemeralOpeningSession({
        ...eph,
        resumeAttemptId: attemptId,
        focusPly: snap.progressHalfMoves,
      });
    }
    parkOpeningExerciseAttempt({
      scoreEpisodeId: scoreRef.current?.id,
      attemptId,
      mode: 'recite-line',
      origin:
        fromOrigin === 'review' || fromOrigin === 'study' ? fromOrigin : 'unknown',
      fileId: courseLine.fileId,
      folderId: activeFolderIdRef.current ?? eph?.folderId ?? '',
      pathId,
      pathSans,
      playedSans: snap.recitedSans.slice(),
      focusPly: snap.progressHalfMoves,
      nodeId: eph?.focusNodeId ?? null,
      side: snap.trainingSide === 'black' ? 'black' : 'white',
      attemptPersisted: statsPersistedRef.current,
      hintsUsed: snap.hintsUsed,
      revealedMoveCount: snap.revealedCount,
      fullSolutionRequested: true,
      totalErrors: snap.totalErrors,
      boardHidden: !boardRevealed,
      courseConsulted: true,
      parkedAtMs: Date.now(),
    });
    router.push(
      buildViewCourseHref({
        fileId: courseLine.fileId,
        folderId: activeFolderIdRef.current ?? undefined,
        pathId,
        ply: snap.progressHalfMoves,
        returnTo: 'continue',
      }) as Href,
    );
  } : undefined;

  const leaveContinue = useCallback(() => {
    scoreRef.current?.leave();
    if (snap.phase === 'reciting') {
      sessionRef.current.markAbandoned();
      persistCurrentStats('abandoned');
    } else if (snap.phase === 'completed') {
      persistCurrentStats('completed');
    }
    leaveEphemeralOpeningExercise();
    router.back();
  }, [persistCurrentStats, router, snap.phase]);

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

  const scoreLifetime = useRef<{ mounted: boolean } | null>(null);
  useEffect(() => {
    const lifetime = { mounted: true };
    scoreLifetime.current = lifetime;
    return () => {
      lifetime.mounted = false;
      queueMicrotask(() => {
        if (!scoreLifetime.current?.mounted && !isOpeningExerciseParkedForCourse()) scoreRef.current?.leave();
      });
    };
  }, []);

  // Background / unmount: flush observed attempts as interrupted without mutating
  // the live session (markAbandoned is reserved for explicit leave).
  // Skip when parked for “Voir le cours” so return reuses the same attempt.
  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      if (state !== 'background' && state !== 'inactive') return;
      if (isOpeningExerciseParkedForCourse()) return;
      if (sessionRef.current.snapshot().phase !== 'reciting') return;
      persistCurrentStats('interrupted');
    };
    const sub = AppState.addEventListener('change', onChange);
    return () => {
      sub.remove();
      if (isOpeningExerciseParkedForCourse()) return;
      if (sessionRef.current.snapshot().phase === 'reciting') {
        persistCurrentStats('interrupted');
      }
    };
  }, [persistCurrentStats]);

  // Return from course while the screen stayed mounted: clear park, keep state.
  useFocusEffect(
    useCallback(() => {
      const parked = peekParkedOpeningExerciseAttempt();
      if (!parked || parked.mode !== 'recite-line') return;
      if (sessionRef.current.snapshot().phase !== 'reciting') return;
      const taken = takeParkedOpeningExerciseAttempt(parked.pathId);
      if (!taken) return;
      statsSessionIdRef.current = taken.attemptId;
      if (taken.boardHidden) setBoardRevealed(false);
      const eph = getEphemeralOpeningSession();
      if (eph) {
        setEphemeralOpeningSession({
          ...eph,
          resumeAttemptId: taken.attemptId,
          focusPly: taken.focusPly,
        });
      }
      setSnap(sessionRef.current.snapshot());
    }, []),
  );
  const onBack = useActiveSessionBack({
    sessionActive: !loading && snap.phase === 'reciting',
    kind: 'exercice',
    onLeave: leaveContinue,
    onNavigateBack: leaveContinue,
    captureHardwareBack: true,
  });

  const continueOpeningLabel = useMemo(
    () =>
      getOpeningDisplayName({
        sourceLabel: snap.sourceLabel,
      }),
    [snap.sourceLabel],
  );
  const { micActive, isListening, status: micStatus, toggleMic } = useSpeechInput({
    deduplicateFinal: true,
    isSpeaking,
    forceOff: finished || loading,
    positionFen: snap.currentFen,
    onTranscript: (text) => applyRef.current(text),
  });

  const onPlayManual = useCallback((text: string) => {
    applyRef.current(text);
  }, []);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ActivityIndicator color={colors.primary} />
        <Text style={{ color: colors.mutedForeground, marginTop: 12 }}>{t('openings.preparing')}</Text>
      </View>
    );
  }

  if (loadError || snap.phase === 'error') {
    return (
      <View
        style={[
          styles.center,
          {
            backgroundColor: colors.background,
            paddingTop: contentTop,
            paddingHorizontal: 18,
          },
        ]}
      >
        <Text style={[styles.title, { color: colors.foreground }]}>{t('openings.continueLine')}</Text>
        <Text style={{ color: colors.mutedForeground, textAlign: 'center', marginTop: 8 }}>
          {loadError ?? snap.errorMessage}
        </Text>
        <Pressable
          onPress={() => {
            leaveEphemeralOpeningExercise();
            router.back();
          }}
          style={[styles.btn, { backgroundColor: colors.primary, marginTop: 20 }]}
        >
          <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
            {t('openings.returnToRepertoire')}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{
        paddingTop: contentTop,
        paddingBottom: contentBottom,
        paddingHorizontal: 18,
        gap: DesignTokens.spacing.sm,
      }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <ScreenHeader
        onBack={onBack}
        title={t('openings.continueLine')}
        subtitle={`${snap.repertoireName}${
          snap.trainingSide ? ` · ${sideLabel(snap.trainingSide)}` : ''
        }`}
        showSound
      />

      {!finished && !!continueOpeningLabel && continueOpeningLabel !== snap.repertoireName && (
        <Text
          testID="continue-opening-label"
          numberOfLines={2}
          style={{ color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold', fontSize: 12 }}
        >
          {continueOpeningLabel}
        </Text>
      )}

      {!finished ? (
        <View style={styles.turnRow}>
          <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
            {t('openings.reciteYourTurn')}
            {' · '}
            <Text testID="recite-move-number">
              {t('openings.reciteExpectedMoveNumber', { number: snap.expectedFullMoveNumber })}
            </Text>
          </Text>
          <Text style={{ color: colors.mutedForeground }} testID="recite-progress">
            {t('openings.reciteProgress', { done: snap.progressHalfMoves, total: snap.totalHalfMoves })}
          </Text>
        </View>
      ) : null}

      {!finished && (snap.recitedSans.length === 0 ? (
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="continue-start-empty"
        >
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_400Regular' }}>
            {t('openings.fromStart', {
              side: snap.trainingSide ? ` (${sideLabel(snap.trainingSide)})` : '',
            })}
          </Text>
        </View>
      ) : (
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="continue-position-reached"
        >
          <ScrollView
            ref={historyScrollRef}
            nestedScrollEnabled
            onContentSizeChange={() => historyScrollRef.current?.scrollToEnd({ animated: false })}
            style={{ maxHeight: 92 }}
            testID="recite-history-scroll"
          >
            <NumberedSanRows sans={snap.recitedSans} playerSide={snap.trainingSide} testID="continue-san-rows" />
          </ScrollView>
        </View>
      ))}

      {feedback && !finished ? (
        <Text accessibilityLiveRegion="polite" style={[styles.feedback, { color: colors.foreground }]} testID="continue-feedback">
          {feedback}
        </Text>
      ) : null}

      {assistBlock ? (
        <ExpectedMoveAssistBlock
          level={assistBlock.level}
          moveLabel={
            assistBlock.label
              ? formatSanForDisplay(assistBlock.label, chessNotation)
              : null
          }
          hintCue={assistBlock.cue}
          comment={assistBlock.comment}
          remainingSans={assistBlock.remainingSans?.map((san) => formatSanForDisplay(san, chessNotation))}
          lineSans={assistBlock.lineSans}
          expectedPlyIndex={assistBlock.expectedPlyIndex ?? 0}
          seekPly={lineSeekPly ?? assistBlock.expectedPlyIndex ?? 0}
          onSeekPly={
            assistBlock.level === 'reveal-line'
              ? (ply) => setLineSeekPly(Math.max(0, ply))
              : undefined
          }
          highlightIndex={0}
        />
      ) : null}

      {!finished && snap.phase === 'reciting' && assistBoardVisible ? (
        <View style={{ alignItems: 'center', marginBottom: 8 }} testID="recite-assist-board">
          <ChessBoard
            board={boardFromFen(snap.currentFen)}
            lastMove={null}
            isFlipped={snap.trainingSide === 'black'}
            selectedSquare={null}
            legalDots={[]}
            onSquarePress={() => {}}
            sizeMode="wide"
            arrows={assistArrow ? [{ from: assistArrow.from, to: assistArrow.to }] : []}
          />
        </View>
      ) : null}

      {!finished && snap.phase === 'reciting' ? (
        <OpeningExerciseEndActions
          testID="recite-assist-actions"
          primaryId={null}
          leading={[
            'hint',
            'precise-hint',
            'reveal-move',
            assistBoardVisible ? 'hide-board' : 'reveal-board',
            ...(assistBlock?.level === 'reveal-line' ? ['view-course' as const] : []),
          ]}
          actions={buildAssistanceActions({
            boardVisible: assistBoardVisible,
            offerBoardToggle: true,
          })
            .filter(({ id }) => id !== 'view-course' || !!viewCourse)
            .map((action) => ({
              ...action,
              testID: action.id === 'hint' ? 'recite-hint'
                : action.id === 'precise-hint' ? 'recite-precise-hint'
                : action.id === 'reveal-move' ? 'recite-reveal'
                : action.id === 'reveal-line' ? 'recite-reveal-line' : action.testID,
            }))}
          onAction={(id) => {
            if (id === 'hint') {
              const result = sessionRef.current.hintExpectedMove();
              setSnap(result.snapshot);
              setAssistArrow(null);
              if (result.cue) {
                scoreRef.current?.observe('hint', { ply: result.snapshot.progressHalfMoves, detail: 'basic' });
                setAssistBlock({ level: 'hint', label: '', cue: result.cue, comment: null });
              }
            }
            if (id === 'precise-hint') {
              const result = sessionRef.current.hintExpectedMove();
              setSnap(result.snapshot);
              const expected = result.expectedSan;
              if (expected) {
                const info = resolveExpectedMoveInfo({
                  fen: result.snapshot.currentFen,
                  san: expected,
                });
                if (info) {
                  scoreRef.current?.observe('hint', { ply: result.snapshot.progressHalfMoves, detail: 'precise' });
                  // Lot 04 L2: short piece name + destination — never the full SAN.
                  const piece = t(
                    assistPieceNameKey(pieceKindFromSan(expected)) as 'openings.assistPieceNamePawn',
                  );
                  setAssistArrow({ from: info.from, to: info.to });
                  setAssistBlock({
                    level: 'hint',
                    label: '',
                    cue: t('openings.assistPreciseHintStatus', {
                      piece,
                      square: info.to,
                    }),
                    comment: null,
                  });
                } else if (result.cue) {
                  scoreRef.current?.observe('hint', { ply: result.snapshot.progressHalfMoves, detail: 'basic' });
                  setAssistArrow(null);
                  setAssistBlock({ level: 'hint', label: '', cue: result.cue, comment: null });
                }
              }
            }
            if (id === 'reveal-move') {
              const expectedSan =
                sessionRef.current.snapshot().availableSans[0] ??
                sessionRef.current.snapshot().validAlternatives[0];
              if (expectedSan) {
                const info = resolveExpectedMoveInfo({
                  fen: sessionRef.current.snapshot().currentFen,
                  san: expectedSan,
                });
                if (info) setAssistArrow({ from: info.from, to: info.to });
              }
              onReveal();
            }
            if (id === 'reveal-line') {
              const result = sessionRef.current.revealRestOfLine();
              if (result.kind === 'line-revealed' && result.remainingSans.length) {
                scoreRef.current?.observe('reveal', { ply: result.snapshot.progressHalfMoves, detail: 'line' });
              }
              setSnap(result.snapshot);
              const path = sessionRef.current.getPath()?.sans ?? [];
              const expectedPly = result.snapshot.progressHalfMoves;
              setLineSeekPly(expectedPly);
              setAssistArrow(null);
              setAssistBlock({
                level: 'reveal-line',
                label: '',
                cue: null,
                comment: null,
                remainingSans: result.remainingSans,
                lineSans: path.slice(),
                expectedPlyIndex: expectedPly,
              });
            }
            if (id === 'reveal-board') setAssistBoardVisible(true);
            if (id === 'hide-board') setAssistBoardVisible(false);
            if (id === 'view-course') viewCourse?.();
          }}
        />
      ) : null}

      {!finished && (
        <>
          <Pressable
            onPress={toggleMic}
            testID="continue-mic"
            style={({ pressed }) => [
              styles.micBtn,
              {
                backgroundColor: micActive ? colors.destructive : colors.primary,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons
              name={isListening || micActive ? 'mic' : 'mic-outline'}
              size={22}
              color={colors.primaryForeground}
            />
            <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
              {micActive ? t('a11y.listening') : t('a11y.speak')}
            </Text>
          </Pressable>
          {micStatus.message ? (
            <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>{micStatus.message}</Text>
          ) : null}

          <ChessMoveInput
            inputType="chess-move"
            onSubmit={onPlayManual}
            fen={snap.currentFen}
            autoSubmit
            enabled={snap.phase === 'reciting'}
            persistFocus={snap.phase === 'reciting'}
            placeholder={t('openings.movePlaceholder')}
            testID="continue-move-input"
          />
        </>
      )}

      {finished && snap.phase === 'completed' ? (
        <>
        <RevisionScoreBilan episodeId={scoreEpisodeId} line={scoreTarget} />
        <ReciteEndPanel
          repertoireName={snap.repertoireName}
          sourceLabel={snap.sourceLabel}
          trainingSide={snap.trainingSide}
          startFen={snap.startFen}
          theorySans={theorySans}
          recitedSans={snap.recitedSans}
          events={endEvents}
          totalErrors={snap.totalErrors}
          category={result?.category ?? null}
          finalComment={resolvedFinalLineComment(
            courseFile?.pgnText,
            theorySans,
            courseLine?.fileId,
          )}
          launchContext={fromOrigin === 'study' || fromOrigin === 'review' ? fromOrigin : 'unknown'}
          onViewCourse={viewCourse}
          onReturnToCourse={fromOrigin === 'study' ? leaveContinue : undefined}
          onOtherVariant={studySession && hasOtherStudyVariant(coursePaths, studySession.pathId) ? () => {
            const otherVariant = pickOtherStudyVariant(coursePaths, studySession.pathId);
            if (!otherVariant) return;
            setEphemeralOpeningSession({ ...studySession, pathId: otherVariant.id, pathSans: otherVariant.sans });
            void startExercise();
          } : undefined}
          onOtherOpenings={fromOrigin === 'study' ? () => {
            leaveEphemeralOpeningExercise();
            router.navigate('/openings/review' as Href);
          } : undefined}
          boardRevealed={boardRevealed}
          onRevealBoard={() => setBoardRevealed(true)}
          onHideBoard={() => setBoardRevealed(false)}
          onRestart={() => {
            void retrySame();
          }}
          onNextLine={() => {
            setBilanShown(false);
            setBoardRevealed(false);
            void startExercise();
          }}
          canAddToReview={canAddToReview}
          highlightAddToReview={highlightAddToReview}
          onAddToReview={() => {
            const line = statsLineRef.current ?? reviewLineRef.current;
            if (!line) return;
            void (async () => {
              try {
                await repertoireService.setReviewLineActivated(
                  line.fileId,
                  line.pathId,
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
            if (fromOrigin === 'study' && studySession) {
              const other = pickOtherStudyVariant(coursePaths, studySession.pathId);
              if (other) {
                setEphemeralOpeningSession({
                  ...studySession,
                  pathId: other.id,
                  pathSans: other.sans,
                });
              }
            }
            setBilanShown(false);
            setBoardRevealed(false);
            void startExercise();
          }}
          onReturnToFolder={() => {
            const eph = getEphemeralOpeningSession();
            const targetFolderId =
              eph?.folderId ??
              (typeof folderId === 'string' ? folderId : undefined);
            leaveEphemeralOpeningExercise();
            if (targetFolderId) {
              router.replace(
                `/openings/${encodeURIComponent(targetFolderId)}` as Href,
              );
              return;
            }
            quitToRepertoire();
          }}
          feeling={endFeeling}
          onFeelingChange={(feeling) => {
            setEndFeeling(feeling);
            const sid = statsSessionIdRef.current;
            if (!sid) return;
            void openingStatsStore.patchSessionMeta(sid, { feeling }).catch(() => {});
          }}
          onViewLineProgress={() => {
            const line = statsLineRef.current ?? reviewLineRef.current;
            if (!line) return;
            leaveEphemeralOpeningExercise();
            router.push(
              `/openings/stats-line?fileId=${encodeURIComponent(line.fileId)}&pathId=${encodeURIComponent(line.pathId)}&from=recite` as Href,
            );
          }}
          onQuit={quitToRepertoire}
        />
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontFamily: 'Inter_700Bold' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 4 },
  turnRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: DesignTokens.spacing.xs },
  feedback: { fontSize: 14, lineHeight: 20, fontFamily: DesignTokens.typography.weightSemiBold },
  micBtn: {
    minHeight: DesignTokens.minTouchTarget,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btn: {
    minHeight: 48,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
});
