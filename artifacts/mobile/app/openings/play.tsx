import { useSmartBack } from '@/lib/navigation/useSmartBack';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import {
  OpeningGameProvider,
  useOpeningGame,
} from '@/contexts/OpeningGameContext';
import type { PlayerColor } from '@/contexts/OpeningGameContext';
import { OpeningGameScreen } from '@/components/OpeningGameScreen';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  applyReviewPick,
  ephemeralSessionForOrigin,
  getEphemeralOpeningSession,
  leaveEphemeralOpeningExercise,
  listReviewPoolEntries,
  openingReviewLineActivationStore,
  pickReviewLineFromMemory,
  pickUnmasteredLearningPath,
  repertoireService,
  commitOpeningReviewAttempt,
  openingMasteryStore,
  setEphemeralOpeningSession,
  trainingPathsForPgn,
  type EphemeralOpeningSession,
  type ParsedRepertoire,
} from '@/lib/repertoire';
import type { AlternateMoveIndex } from '@/lib/repertoire/alternateContinuations';
import {
  emptyBifurcationAttribution,
  mayWriteFullReviewSuccess,
  recordBifurcation,
  serializeBifurcationAttribution,
  type BifurcationAttribution,
} from '@/lib/repertoire/alternateContinuations';
import { buildSameSideScopedExercise } from '@/lib/repertoire/sameSideExerciseScope';
import type { AlternateVariantSwitch } from '@/lib/moves/OpeningOpponent';
import {
  reviewResultFromAttempt,
  type OpeningReviewAttemptSnapshot,
} from '@/lib/repertoire/openingReviewAttempt';
import {
  DEFAULT_STRENGTH_BAND_ID,
  getStrengthBand,
} from '@/lib/difficulty/StockfishStrengthBands';
import { preferencesStore } from '@/lib/preferences';
import { persistPlayOpeningStats, newOpeningStatsId, getOpeningStatsStore } from '@/lib/openingStats';
import { getOpeningEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import type { OpeningStatsStore } from '@/lib/openingStats/OpeningStatsStore';
import type { OpeningEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import {
  pickReviewLineRespectingSessionScope,
  resolveNextReviewPickLive,
} from '@/lib/openingRevision';
import {
  hasOtherStudyVariant,
  isOpeningExerciseParkedForCourse,
  peekParkedOpeningExerciseAttempt,
  pickOtherStudyVariant,
} from '@/lib/openingExerciseNav';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';

/**
 * Opening Game play route.
 *
 * Loads an ephemeral selected line when present, otherwise the folder repertoire.
 */
export default function OpeningPlayRoute() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const goBack = useSmartBack();

  const { folderId, color, band, fileId, gameIndex, from } = useLocalSearchParams<{
    folderId: string;
    fileId?: string;
    gameIndex?: string;
    color?: string;
    band?: string;
    from?: string;
  }>();
  const fromOrigin = Array.isArray(from) ? from[0] : from;

  const preferredBand =
    preferencesStore.getPreferences().stockfishStrengthBandId ||
    DEFAULT_STRENGTH_BAND_ID;
  const strengthBandId =
    typeof band === 'string' && band.length > 0
      ? getStrengthBand(band).id
      : getStrengthBand(preferredBand).id;

  const [repertoire, setRepertoire] = useState<ParsedRepertoire | null>(null);
  const [repertoireName, setRepertoireName] = useState('');
  const [sourcePgn, setSourcePgn] = useState('');
  const [playerColor, setPlayerColor] = useState<PlayerColor>(color === 'b' ? 'b' : 'w');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lineKey, setLineKey] = useState(0);
  const originRef = useRef<'review' | 'study' | null>(
    fromOrigin === 'review' || fromOrigin === 'study' ? fromOrigin : null,
  );
  const parkedRef = useRef<EphemeralOpeningSession | null>(null);
  const autoUnmasteredRef = useRef(false);
  const [revisionIds, setRevisionIds] = useState<{ fileId: string; pathId: string } | null>(null);
  const [lineLabel, setLineLabel] = useState<string | null>(null);
  const [trainingPathSans, setTrainingPathSans] = useState<string[] | null>(null);
  const [trainingPathId, setTrainingPathId] = useState<string | null>(null);
  const [alternateIndex, setAlternateIndex] = useState<AlternateMoveIndex | null>(null);
  const [preferFolderId, setPreferFolderId] = useState<string | null>(null);
  const [eligiblePathIds, setEligiblePathIds] = useState<string[]>([]);
  const bifurcationRef = useRef<BifurcationAttribution | null>(null);
  /** When true, attempt continues as learning (no review SRS writes). */
  const learningContinuationRef = useRef(false);

  const rememberParked = useCallback((session: EphemeralOpeningSession) => {
    parkedRef.current = session;
    autoUnmasteredRef.current = session.autoUnmastered === true;
    originRef.current = session.origin;
    learningContinuationRef.current = false;
    // Always keep ids for opening-stats; mastery writes stay review-gated.
    setRevisionIds({ fileId: session.fileId, pathId: session.pathId });
    setLineLabel(session.lineName?.trim() || session.displayName);
    setTrainingPathSans(session.pathSans);
    setTrainingPathId(session.pathId);
    setPreferFolderId(session.folderId);
    bifurcationRef.current = emptyBifurcationAttribution({
      attemptId: session.resumeAttemptId ?? `pending-${session.pathId}`,
      pathId: session.pathId,
      fileId: session.fileId,
      folderId: session.folderId,
      lineName: session.lineName?.trim() || session.displayName,
      trainingSide: session.side,
      originMode: session.origin,
    });
  }, []);

  const applyLine = useCallback(
    (
      rep: ParsedRepertoire,
      name: string,
      pgn: string,
      nextColor: PlayerColor,
      index?: AlternateMoveIndex | null,
      eligible?: string[],
    ) => {
      setRepertoire(rep);
      setRepertoireName(name);
      setSourcePgn(pgn);
      setPlayerColor(nextColor);
      setAlternateIndex(index ?? null);
      setEligiblePathIds(eligible ?? []);
      setError(null);
      setLoading(false);
      setLineKey((k) => k + 1);
    },
    [],
  );

  const scopedFromSession = useCallback((session: EphemeralOpeningSession) => {
    return buildSameSideScopedExercise(session);
  }, []);

  const onAlternateVariantSwitch = useCallback((sw: AlternateVariantSwitch) => {
    const hit = sw.hit;
    setTrainingPathSans([...hit.sans]);
    setTrainingPathId(hit.pathId);
    setLineLabel(hit.lineName?.trim() || hit.displayName || null);
    setRevisionIds({ fileId: hit.fileId, pathId: hit.pathId });
    setPreferFolderId(hit.folderId);
    if (sw.offReviewProgramme) {
      learningContinuationRef.current = true;
      // Review → learning: do not keep writing review mastery for this attempt.
      if (originRef.current === 'review') {
        originRef.current = 'study';
      }
    }
    const eph = parkedRef.current;
    if (eph) {
      const next: EphemeralOpeningSession = {
        ...eph,
        pathId: hit.pathId,
        pathSans: [...hit.sans],
        fileId: hit.fileId,
        folderId: hit.folderId || eph.folderId,
        lineName: hit.lineName?.trim() || hit.displayName || eph.lineName,
        origin: sw.offReviewProgramme ? 'study' : eph.origin,
        autoUnmastered: sw.offReviewProgramme ? true : eph.autoUnmastered,
      };
      parkedRef.current = next;
      setEphemeralOpeningSession(next);
    }
    if (bifurcationRef.current) {
      bifurcationRef.current = recordBifurcation(bifurcationRef.current, {
        ply: hit.plyIndex,
        hit,
        offReviewProgramme: sw.offReviewProgramme,
        leftTargetedScope: sw.leftTargetedScope,
      });
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await repertoireService.ensureLoaded();
        await openingEnrichmentStore.ensureLoaded().catch(() => {});
        await repertoireService.migrateReviewLineActivation().catch(() => {
          // Cold review stays empty until migration succeeds — never full legacy pool.
        });
        const eph = ephemeralSessionForOrigin(fromOrigin);
        if (eph) {
          originRef.current = eph.origin;
          rememberParked(eph);
          if (cancelled) return;
          const scoped = scopedFromSession(eph);
          applyLine(
            scoped.repertoire,
            eph.displayName,
            scoped.sourcePgn || eph.sourcePgn,
            eph.side === 'black' ? 'b' : 'w',
            scoped.alternateIndex,
            scoped.eligiblePathIds,
          );
          return;
        }
        if (fromOrigin === 'review') {
          const pick =
            (await resolveNextReviewPickLive({
              folders: repertoireService.getFolders(),
              files: repertoireService.getAllFiles(),
              exerciseMode: 'play',
            }).catch(() => null)) ??
            pickReviewLineRespectingSessionScope(
              repertoireService.getFolders(),
              repertoireService.getAllFiles(),
            );
          if (pick) {
            const session = applyReviewPick(pick, 'review');
            rememberParked(session);
            originRef.current = 'review';
            if (cancelled) return;
            const scoped = scopedFromSession(session);
            applyLine(
              scoped.repertoire,
              session.displayName,
              scoped.sourcePgn || session.sourcePgn,
              session.side === 'black' ? 'b' : 'w',
              scoped.alternateIndex,
              scoped.eligiblePathIds,
            );
            return;
          }
        }
        if (!folderId) {
          setError(t('openings.folderIdMissing'));
          setLoading(false);
          return;
        }
        const folder = repertoireService.getFolder(folderId);
        if (!folder) {
          setError(t('openings.repertoireNotFound'));
          setLoading(false);
          return;
        }
        const { repertoire: rep, fileCount, issues } =
          await repertoireService.buildFolderRepertoire(
            folderId,
            fileId,
            gameIndex === undefined ? undefined : Number(gameIndex),
          );
        if (fileCount === 0 || rep.positionCount === 0) {
          setError(issues[0]?.message ?? t('openings.playEmpty'));
          setLoading(false);
          return;
        }
        if (!cancelled) {
          applyLine(
            rep,
            folder.name,
            repertoireService.getFolderCombinedPgn(
              folderId,
              fileId,
              gameIndex === undefined ? undefined : Number(gameIndex),
            ),
            folder.side === 'black' ? 'b' : color === 'b' ? 'b' : 'w',
          );
          setLineLabel(null);
          setTrainingPathSans(null);
        }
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
  }, [applyLine, color, fileId, folderId, fromOrigin, gameIndex, rememberParked, scopedFromSession, t]);

  const nextReviewPending = useRef(false);
  const requestNextLine = useCallback(async () => {
    const eph = parkedRef.current;
    if (originRef.current === 'study' && eph) {
      const file = repertoireService.getFile(eph.fileId);
      if (!file) return;
      const paths = trainingPathsForPgn(file.pgnText);
      // Learning queue (unmastered) keeps its own picker; otherwise rotate to
      // another variant of the same course (fixes same-line replay bug).
      const pick = eph.autoUnmastered
        ? pickUnmasteredLearningPath(
            file.id,
            paths,
            (key) => openingMasteryStore.historyByKey(key),
          )
        : pickOtherStudyVariant(paths, eph.pathId);
      if (!pick) return;
      const next: EphemeralOpeningSession = {
        ...eph,
        pathSans: pick.sans,
        pathId: pick.id,
        autoUnmastered: eph.autoUnmastered === true,
      };
      setEphemeralOpeningSession(next);
      rememberParked(next);
      const scoped = scopedFromSession(next);
      applyLine(
        scoped.repertoire,
        eph.displayName,
        scoped.sourcePgn || eph.sourcePgn,
        eph.side === 'black' ? 'b' : 'w',
        scoped.alternateIndex,
        scoped.eligiblePathIds,
      );
      return;
    }
    if (originRef.current !== 'review' || nextReviewPending.current) return;
    nextReviewPending.current = true;
    try {
      const pick =
        (await resolveNextReviewPickLive({
          folders: repertoireService.getFolders(),
          files: repertoireService.getAllFiles(),
          exerciseMode: 'play',
        }).catch(() => null)) ??
        pickReviewLineRespectingSessionScope(
          repertoireService.getFolders(),
          repertoireService.getAllFiles(),
          undefined,
          parkedRef.current?.side,
        );
      if (!pick) return;
      const session = applyReviewPick(pick, 'review');
      rememberParked(session);
      const scoped = scopedFromSession(session);
      applyLine(
        scoped.repertoire,
        session.displayName,
        scoped.sourcePgn || session.sourcePgn,
        session.side === 'black' ? 'b' : 'w',
        scoped.alternateIndex,
        scoped.eligiblePathIds,
      );
    } finally {
      nextReviewPending.current = false;
    }
  }, [applyLine, rememberParked, scopedFromSession]);

  if (loading) {
    return (
      <View
        style={[
          styles.center,
          {
            backgroundColor: colors.background,
            paddingTop: contentTop,
            paddingBottom: contentBottom,
          },
        ]}
      >
        <ActivityIndicator color={colors.primary} />
        <Text style={{ color: colors.mutedForeground, marginTop: 12 }}>
          {t('openings.preparingGame')}
        </Text>
      </View>
    );
  }

  if (error || !repertoire) {
    return (
      <View
        style={[
          styles.center,
          {
            backgroundColor: colors.background,
            paddingTop: contentTop,
            paddingBottom: contentBottom,
            paddingHorizontal: 20,
          },
        ]}
      >
        <ScreenHeader
          onBack={() => {
            leaveEphemeralOpeningExercise();
            goBack();
          }}
          title={t('openings.opening')}
        />
        <Text style={[styles.error, { color: colors.destructive }]}>{error}</Text>
      </View>
    );
  }

  const activeStudy = originRef.current === 'study' ? parkedRef.current : null;
  const studyFile = activeStudy ? repertoireService.getFile(activeStudy.fileId) : null;
  const hasOtherVariant = !!(
    activeStudy && studyFile &&
    hasOtherStudyVariant(trainingPathsForPgn(studyFile.pgnText), activeStudy.pathId)
  );

  const onlyPath = !revisionIds && repertoire.trainingPaths?.length === 1
    ? repertoire.trainingPaths[0] : null;
  const possibleFiles = onlyPath ? repertoireService.getAllFiles().filter(file =>
    file.folderId === folderId && file.enabled !== false && (!fileId || file.id === fileId) &&
    trainingPathsForPgn(file.pgnText).some(path => path.id === onlyPath.id)) : [];
  const scoreTarget = revisionIds ?? (onlyPath && possibleFiles.length === 1
    ? { fileId: possibleFiles[0]!.id, pathId: onlyPath.id } : null);
  const scorePath = trainingPathSans ?? onlyPath?.sans;

  return (
    <OpeningGameProvider
      key={lineKey}
      repertoire={repertoire}
      repertoireName={repertoireName}
      sourcePgn={sourcePgn}
      strengthBandId={strengthBandId}
      lineLabel={lineLabel}
      trainingPathSans={trainingPathSans}
      trainingPathId={trainingPathId}
      alternateIndex={alternateIndex}
      alternatePreferFolderId={preferFolderId}
      eligiblePathIds={eligiblePathIds}
      onAlternateVariantSwitch={onAlternateVariantSwitch}
      reviewFileId={revisionIds?.fileId ?? parkedRef.current?.fileId ?? null}
      scoreTarget={scoreTarget}
      scorePath={scorePath}
      scoreCredit={bifurcationRef}
      scoreSide={playerColor === 'b' ? 'black' : 'white'}
      scoreResumeId={peekParkedOpeningExerciseAttempt()?.mode === 'play' &&
        peekParkedOpeningExerciseAttempt()?.fileId === revisionIds?.fileId &&
        peekParkedOpeningExerciseAttempt()?.pathId === revisionIds?.pathId
        ? peekParkedOpeningExerciseAttempt()?.scoreEpisodeId : undefined}
      onPersistReviewResult={
        originRef.current !== 'review' || learningContinuationRef.current
          ? undefined
          : async (stats: OpeningReviewAttemptSnapshot) => {
              const attr = bifurcationRef.current;
              if (!attr || !mayWriteFullReviewSuccess(attr)) {
                return;
              }
              await commitOpeningReviewAttempt(
                'review',
                attr.creditFileId || revisionIds?.fileId,
                attr.creditPathId || revisionIds?.pathId,
                reviewResultFromAttempt(stats),
              );
            }
      }
      onRequestNextLine={
        originRef.current === 'review' ||
        originRef.current === 'study' ||
        autoUnmasteredRef.current
          ? requestNextLine
          : undefined
      }
    >
      <ApplyInitialColor initialColor={playerColor}>
        <ReviewAttemptRecorder
          origin={originRef.current}
          fileId={revisionIds?.fileId}
          pathId={revisionIds?.pathId}
          pathSans={trainingPathSans}
          trainingSide={playerColor === 'b' ? 'black' : 'white'}
          bifurcationRef={bifurcationRef}
        />
        <OpeningGameScreen pathSans={trainingPathSans} hasOtherVariant={hasOtherVariant} />
      </ApplyInitialColor>
    </OpeningGameProvider>
  );
}

function ReviewAttemptRecorder({
  origin,
  fileId,
  pathId,
  pathSans,
  trainingSide,
  bifurcationRef,
}: {
  origin: 'review' | 'study' | null;
  fileId?: string;
  pathId?: string;
  pathSans?: string[] | null;
  trainingSide: 'white' | 'black';
  bifurcationRef: React.MutableRefObject<BifurcationAttribution | null>;
}) {
  const { trainingState, reviewStats } = useOpeningGame();
  const statsSessionIdRef = useRef(newOpeningStatsId('osess'));
  const statsPersistedRef = useRef(false);
  const startedAtIsoRef = useRef(new Date().toISOString());
  const startedPathIdRef = useRef(pathId);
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

  useEffect(() => {
    // Mid-exercise Lot 04 path switches update `pathId` without remounting the
    // recorder's parent key — never mint a second attemptId / clear persisted.
    if (bifurcationRef.current?.bifurcations.length) {
      if (bifurcationRef.current.attemptId) {
        statsSessionIdRef.current = bifurcationRef.current.attemptId;
      }
      return;
    }
    statsPersistedRef.current = false;
    const eph = getEphemeralOpeningSession();
    const parked = peekParkedOpeningExerciseAttempt();
    const resumeId =
      eph?.resumeAttemptId ??
      (parked && parked.pathId === pathId ? parked.attemptId : null);
    statsSessionIdRef.current = resumeId ?? newOpeningStatsId('osess');
    if (eph && resumeId && eph.resumeAttemptId !== resumeId) {
      setEphemeralOpeningSession({ ...eph, resumeAttemptId: resumeId });
    }
    if (bifurcationRef.current) {
      bifurcationRef.current = {
        ...bifurcationRef.current,
        attemptId: statsSessionIdRef.current,
      };
    }
    startedAtIsoRef.current = new Date().toISOString();
    startedPathIdRef.current = pathId;
  }, [bifurcationRef, pathId]);

  const persistStats = useCallback(
    (status: 'completed' | 'abandoned' | 'interrupted') => {
      if (statsPersistedRef.current || !fileId || !pathId) return;
      // Do not invent a session when nothing was evaluated and the user left early.
      if (
        status !== 'completed' &&
        reviewStats.errorMoveCount === 0 &&
        reviewStats.revealedMoveCount === 0 &&
        !reviewStats.revealedContinuation
      ) {
        return;
      }
      const statsStore = statsStoreRef.current;
      if (!statsStore) return;
      statsPersistedRef.current = true;
      const attr = bifurcationRef.current;
      const creditFileId = attr?.creditFileId || attr?.activeFileId || fileId;
      const creditPathId = attr?.creditPathId || pathId;
      // Partial / withheld credit: still persist the attempt, but only emit
      // evaluated plies from the join point (handled via pathSans slice + counts).
      const fromPly = attr?.creditMode === 'partial-from-join' ? attr.evaluatedFromPly : 0;
      const creditSans =
        pathSans && fromPly > 0 ? pathSans.slice(fromPly) : pathSans;
      const contentRevision =
        enrichmentStoreRef.current?.getFileMeta(creditFileId)?.contentRevision ?? null;
      const endedAtIso = new Date().toISOString();
      // Durable bifurcation ledger travels with the session via feeling=null slot
      // is not used — store JSON in Async through parked extras; also stamp
      // session lineIds with composite keys when bifurcations exist.
      void persistPlayOpeningStats({
        snapshot:
          attr?.creditMode === 'withheld'
            ? {
                ...reviewStats,
                // Prevent perfect/success classification for off-programme / partial.
                isSuccess: false,
              }
            : attr?.creditMode === 'partial-from-join'
              ? {
                  ...reviewStats,
                  isSuccess: false,
                  userMovesToFind: Math.max(
                    0,
                    (pathSans ?? []).filter((_, i) => {
                      if (i < fromPly) return false;
                      return trainingSide === 'white' ? i % 2 === 0 : i % 2 === 1;
                    }).length,
                  ),
                }
              : reviewStats,
        fileId: creditFileId,
        pathId: creditPathId,
        pathSans: creditSans,
        trainingSide,
        contentRevision,
        sessionId: statsSessionIdRef.current,
        status,
        startedAtIso: startedAtIsoRef.current,
        endedAtIso,
        activeDurationMs: Math.max(
          0,
          Date.parse(endedAtIso) - Date.parse(startedAtIsoRef.current),
        ),
        exerciseMode: 'play',
        bifurcation: attr ? serializeBifurcationAttribution(attr) : null,
      }, statsStore).catch(() => {
        statsPersistedRef.current = false;
      });
    },
    [bifurcationRef, fileId, pathId, pathSans, reviewStats, trainingSide],
  );

  useEffect(() => {
    if (trainingState !== 'lineComplete' || !fileId || !pathId) {
      return;
    }
    persistStats('completed');
    if (origin !== 'review') return;
    const attr = bifurcationRef.current;
    if (!attr || !mayWriteFullReviewSuccess(attr)) return;
    void commitOpeningReviewAttempt(
      'review',
      attr.creditFileId || fileId,
      attr.creditPathId || pathId,
      reviewResultFromAttempt(reviewStats),
    );
  }, [bifurcationRef, fileId, origin, pathId, persistStats, reviewStats, trainingState]);

  const trainingStateRef = useRef(trainingState);
  trainingStateRef.current = trainingState;

  // Flush evaluated work on unmount (Android back / screen dispose) without
  // inventing empty abandoned sessions. Skip when parked for “Voir le cours”.
  useEffect(() => {
    return () => {
      if (trainingStateRef.current === 'lineComplete') return;
      if (isOpeningExerciseParkedForCourse()) return;
      persistStats('abandoned');
    };
  }, [persistStats]);

  return null;
}

function ApplyInitialColor({
  initialColor,
  children,
}: {
  initialColor: PlayerColor;
  children: React.ReactNode;
}) {
  const { playerColor, changeColor, ready } = useOpeningGame();
  const applied = useRef(false);

  useEffect(() => {
    if (!ready || applied.current) return;
    if (initialColor !== playerColor) {
      changeColor(initialColor);
    }
    applied.current = true;
  }, [ready, initialColor, playerColor, changeColor]);

  return <>{children}</>;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  error: {
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
    textAlign: 'center',
    lineHeight: 20,
  },
});
