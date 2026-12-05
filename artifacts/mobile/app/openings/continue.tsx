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
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import * as Haptics from 'expo-haptics';
import { Audio } from 'expo-av';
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
import { repertoireService, mixedTrainingKey, pickMixedLine, filterEntriesByReviewSide, ephemeralSessionForOrigin, repertoireFromSans, leaveEphemeralOpeningExercise, applyReviewPick, pickReviewLineFromMemory, listReviewPoolEntries, recordOpeningRevisionResult } from '@/lib/repertoire';
import { resolveNextReviewPick, requeueFailedOpeningLine } from '@/lib/openingRevision';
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
import { persistReciteOpeningStats, newOpeningStatsId, openingStatsStore } from '@/lib/openingStats';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { useSpeechInput } from '@/services/SpeechRecognitionService';
import { speechService } from '@/services/SpeechService';
import { useAudioSettings } from '@/hooks/useAudioSettings';
import { ReciteEndPanel } from '@/components/openings/ReciteEndPanel';
import type { OpeningExerciseFeeling } from '@/lib/openingStats/types';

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
  } | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [bilanShown, setBilanShown] = useState(false);
  const [endFeeling, setEndFeeling] = useState<OpeningExerciseFeeling | null>(null);
  /** Post-end board reveal only — never feeds stats / mastery. */
  const [boardRevealed, setBoardRevealed] = useState(false);
  const [endEvents, setEndEvents] = useState<
    ReturnType<ContinueLineSession['getSummary']>['events']
  >([]);
  const [theorySans, setTheorySans] = useState<string[]>([]);
  const folderIdRef = useRef(mixedFolderIds[0]);
  const activeFolderIdRef = useRef<string | null>(null);
  const reviewLineRef = useRef<{ fileId: string; pathId: string } | null>(null);
  const reviewSideRef = useRef<'white' | 'black' | undefined>(undefined);
  const reviewRecordedRef = useRef(false);
  const statsSessionIdRef = useRef<string | null>(null);
  const statsLineRef = useRef<{ fileId: string; pathId: string } | null>(null);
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

  const statsStatusRef = useRef<'completed' | 'abandoned' | 'interrupted' | null>(
    null,
  );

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
        openingEnrichmentStore.getFileMeta(line.fileId)?.contentRevision ?? null;
      void persistReciteOpeningStats({
        summary,
        fileId: line.fileId,
        pathId: line.pathId,
        contentRevision,
        sessionId,
        status,
        // Board presence follows modality (Recite), not the Review selection strategy.
        exerciseMode: 'recite-line',
      }).catch(() => {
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

  const startExercise = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setFeedback(null);
    setAssistBlock(null);
    setBilanShown(false);
    setBoardRevealed(false);
    setEndEvents([]);
    setTheorySans([]);
    try {
      await repertoireService.ensureLoaded();
      reviewRecordedRef.current = false;
      reviewLineRef.current = null;
      statsPersistedRef.current = false;
      statsStatusRef.current = null;
      statsSessionIdRef.current = newOpeningStatsId('osess');
      statsLineRef.current = null;
      const eph = ephemeralSessionForOrigin(fromOrigin);
      if (eph?.origin === 'study') {
        const rep = repertoireFromSans(eph.pathSans);
        const path = rep.trainingPaths?.[0];
        const session = sessionRef.current;
        activeFolderIdRef.current = eph.folderId;
        statsLineRef.current = {
          fileId: eph.fileId,
          pathId: path?.id ?? eph.pathId,
        };
        session.start(rep, eph.displayName, {
          recentPathIds: [],
          sourceLabel: eph.displayName,
          path: path ?? undefined,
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
          : (() => {
              const pick =
                resolveNextReviewPick({
                  folders: repertoireService.getFolders(),
                  files: repertoireService.getAllFiles(),
                }) ??
                pickReviewLineFromMemory(
                  listReviewPoolEntries(
                    repertoireService.getFolders(),
                    repertoireService.getAllFiles(),
                  ),
                  undefined,
                  reviewSideRef.current,
                );
              return pick ? applyReviewPick(pick, 'review') : null;
            })();
        if (sessionData) {
          reviewSideRef.current = sessionData.side;
          const rep = repertoireFromSans(sessionData.pathSans);
          const path = rep.trainingPaths?.[0];
          const session = sessionRef.current;
          activeFolderIdRef.current = sessionData.folderId;
          session.start(rep, sessionData.displayName, {
            path: path ?? undefined,
            folderId: sessionData.folderId,
            trainingSide: sessionData.side,
            sourceLabel: sessionData.displayName,
          });
          reviewLineRef.current = {
            fileId: sessionData.fileId,
            pathId: path?.id ?? sessionData.pathId,
          };
          statsLineRef.current = reviewLineRef.current;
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
      setLoading(false);

      const pathId = session.getPathId();
      const activeId = activeFolderIdRef.current;
      if (pathId && activeId) {
        const storageId = useMixed ? `${activeId}:${pathId}` : pathId;
        await continueLineRecentStorage.pushRecentPathId(recentKey, storageId);
      }
      const paramFileId = Array.isArray(fileId) ? fileId[0] : fileId;
      if (paramFileId && pathId) {
        statsLineRef.current = { fileId: paramFileId, pathId };
      }

      const sideHint = next.trainingSide ? ` (${sideLabel(next.trainingSide)})` : '';
      setFeedback(null);
      if (soundEnabled) {
        speak(t('openings.continueFromStartSpeak', { side: sideHint }));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    }
  }, [fileId, fromOrigin, gameIndex, mixedFolderIds, isMixed, recentKey, reviewSide, soundEnabled, speak, t]);

  startExerciseRef.current = startExercise;

  const retrySame = useCallback(async () => {
    if (mixedFolderIds.length === 0) return;
    setLoading(true);
    setFeedback(null);
    setAssistBlock(null);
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
      speechService.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mixedFolderIds.join(','), fileId, gameIndex]);

  const maybeRecordReview = useCallback(
    (next: ContinueLineSessionSnapshot) => {
      if (
        fromOrigin !== 'review' ||
        reviewRecordedRef.current ||
        !reviewLineRef.current ||
        next.phase !== 'completed'
      ) {
        return;
      }
      reviewRecordedRef.current = true;
      const perfect =
        next.totalErrors === 0 &&
        next.revealedCount === 0 &&
        next.lineCompleted;
      void recordOpeningRevisionResult(
        'review',
        reviewLineRef.current.fileId,
        reviewLineRef.current.pathId,
        perfect ? 'success' : 'failure',
      );
    },
    [fromOrigin],
  );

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
      const result = session.applyChessMove(move);
      setSnap(result.snapshot);
      maybeRecordReview(result.snapshot);

      if (result.kind === 'correct') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        if (result.snapshot.phase === 'completed') {
          setFeedback(t('openings.lineComplete'));
          speak(t('openings.lineComplete'));
          showBilanIfNeeded(result.snapshot);
        } else {
          const opponent = result.autoPlayedSans?.[result.autoPlayedSans.length - 1];
          setFeedback(
            opponent
              ? `${t('openings.okMove', { san: formatSanForDisplay(move.san, chessNotation) })} · ${t('openings.reciteLastOpponent', { move: formatSanForDisplay(opponent, chessNotation) })}`
              : t('openings.okMove', { san: formatSanForDisplay(move.san, chessNotation) }),
          );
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
    const result = session.revealExpectedMove();
    setSnap(result.snapshot);
    maybeRecordReview(result.snapshot);
    const shown = formatSanForDisplay(
      expectedSan ?? result.snapshot.recitedSans[result.snapshot.recitedSans.length - 1] ?? '?',
      chessNotation,
    );
    setFeedback(t('openings.reciteRevealedMove', { move: shown }));
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    if (result.snapshot.phase === 'completed') {
      speak(t('openings.lineComplete'));
      showBilanIfNeeded(result.snapshot);
    } else if (soundEnabled) {
      speak(t('openings.reciteRevealedMove', { move: sanToVerbal(expectedSan ?? '') }));
    }
  }, [chessNotation, maybeRecordReview, showBilanIfNeeded, soundEnabled, speak, t]);

  const applyRef = useRef(applyRaw);
  useEffect(() => {
    applyRef.current = applyRaw;
  }, [applyRaw]);

  const finished = snap.phase === 'completed' || snap.phase === 'error';

  const leaveContinue = useCallback(() => {
    if (snap.phase === 'reciting') {
      sessionRef.current.markAbandoned();
      persistCurrentStats('abandoned');
    } else if (snap.phase === 'completed') {
      persistCurrentStats('completed');
    }
    leaveEphemeralOpeningExercise();
    router.back();
  }, [persistCurrentStats, router, snap.phase]);

  // Background / unmount: flush observed attempts as interrupted without mutating
  // the live session (markAbandoned is reserved for explicit leave).
  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      if (state !== 'background' && state !== 'inactive') return;
      if (sessionRef.current.snapshot().phase !== 'reciting') return;
      persistCurrentStats('interrupted');
    };
    const sub = AppState.addEventListener('change', onChange);
    return () => {
      sub.remove();
      if (sessionRef.current.snapshot().phase === 'reciting') {
        persistCurrentStats('interrupted');
      }
    };
  }, [persistCurrentStats]);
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
        gap: 14,
      }}
      keyboardShouldPersistTaps="handled"
    >
      <ScreenHeader
        onBack={onBack}
        title={t('openings.continueLine')}
        subtitle={`${snap.repertoireName}${
          snap.trainingSide ? ` · ${sideLabel(snap.trainingSide)}` : ''
        }`}
        showSound
      />

      {!!continueOpeningLabel && (
        <Text
          testID="continue-opening-label"
          numberOfLines={2}
          style={{ color: colors.mutedForeground, fontFamily: 'Inter_600SemiBold', fontSize: 12 }}
        >
          {continueOpeningLabel}
        </Text>
      )}

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.cardLabel, { color: colors.mutedForeground }]}>{t('openings.status')}</Text>
        <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium' }}>
          {snap.phase === 'reciting' && t('openings.reciteYourTurn')}
          {snap.phase === 'completed' && t('openings.lineComplete')}
        </Text>
        {snap.phase === 'reciting' ? (
          <>
            <Text style={{ color: colors.mutedForeground, marginTop: 4 }} testID="recite-move-number">
              {t('openings.reciteExpectedMoveNumber', {
                number: snap.expectedFullMoveNumber,
              })}
            </Text>
            <Text style={{ color: colors.mutedForeground, marginTop: 2 }} testID="recite-progress">
              {t('openings.reciteProgress', {
                done: snap.progressHalfMoves,
                total: snap.totalHalfMoves,
              })}
            </Text>
            {snap.lastOpponentSan ? (
              <Text style={{ color: colors.foreground, marginTop: 6 }} testID="recite-last-opponent">
                {t('openings.reciteLastOpponent', {
                  move: formatSanForDisplay(snap.lastOpponentSan, chessNotation),
                })}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={{ color: colors.mutedForeground, marginTop: 4 }}>
            {t('openings.correctMoves', { count: snap.correctCount })}
          </Text>
        )}
      </View>

      {snap.recitedSans.length === 0 ? (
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
          <Text style={[styles.cardLabel, { color: colors.mutedForeground }]}>
            {t('openings.reciteHistory')}
          </Text>
          <ScrollView
            horizontal={false}
            nestedScrollEnabled
            style={{ maxHeight: 180 }}
            testID="recite-history-scroll"
          >
            <NumberedSanRows sans={snap.recitedSans} testID="continue-san-rows" />
          </ScrollView>
        </View>
      )}

      {feedback ? (
        <View
          style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
          testID="continue-feedback"
        >
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_400Regular', lineHeight: 22 }}>
            {feedback}
          </Text>
        </View>
      ) : null}

      {!finished && snap.phase === 'reciting' ? (
        <View style={{ gap: 8 }} testID="recite-assist-actions">
          <Pressable
            onPress={() => {
              const result = sessionRef.current.hintExpectedMove();
              setSnap(result.snapshot);
              if (result.cue) {
                setFeedback(t('openings.assistHintStatus', { cue: result.cue }));
                setAssistBlock({
                  level: 'hint',
                  label: result.expectedSan ?? '',
                  cue: result.cue,
                  comment: null,
                });
              }
            }}
            testID="recite-hint"
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderWidth: 1,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.assistHint')}
            </Text>
          </Pressable>
          <Pressable
            onPress={onReveal}
            testID="recite-reveal"
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderWidth: 1,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.assistRevealMove')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              const result = sessionRef.current.revealRestOfLine();
              setSnap(result.snapshot);
              setAssistBlock({
                level: 'reveal-line',
                label: result.remainingSans[0] ?? '',
                cue: null,
                comment: null,
                remainingSans: result.remainingSans,
              });
              setFeedback(t('openings.assistRevealLineTitle'));
            }}
            testID="recite-reveal-line"
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderWidth: 1,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
              {t('openings.assistRevealLine')}
            </Text>
          </Pressable>
        </View>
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
          remainingSans={assistBlock.remainingSans}
          highlightIndex={0}
        />
      ) : null}

      {!finished && (
        <>
          <Text
            style={{ color: colors.mutedForeground, fontSize: 12, fontFamily: 'Inter_400Regular' }}
            testID="continue-pace-hint"
          >
            {t('settings.dictationPaceHint')}
          </Text>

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
            enabled={snap.phase === 'reciting'}
            persistFocus={snap.phase === 'reciting'}
            placeholder={t('openings.movePlaceholder')}
            testID="continue-move-input"
          />
        </>
      )}

      {finished && snap.phase === 'completed' ? (
        <ReciteEndPanel
          repertoireName={snap.repertoireName}
          sourceLabel={snap.sourceLabel}
          trainingSide={snap.trainingSide}
          startFen={snap.startFen}
          theorySans={theorySans}
          events={endEvents}
          expectedUserMoves={snap.expectedUserMoves}
          firstTryCorrect={snap.firstTryCorrect}
          totalErrors={snap.totalErrors}
          revealedCount={snap.revealedCount}
          elapsedMs={snap.elapsedMs}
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
          sessionId={statsSessionIdRef.current}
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
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontFamily: 'Inter_700Bold' },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 4 },
  cardLabel: { fontSize: 11, fontFamily: 'Inter_500Medium', textTransform: 'uppercase' },
  micBtn: {
    minHeight: 52,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btn: {
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
});
