/**
 * Lot 08 — Analyse du répertoire for a personal library game.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GameRepertoireReportView } from '@/components/parties/GameRepertoireReportView';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { DesignTokens } from '@/constants/designTokens';
import {
  gameLibraryStore,
  gamePlayersTitle,
  type ImportedChessGame,
} from '@/lib/gameLibrary';
import {
  analyzeGameAgainstRepertoire,
  buildGameRepertoireCacheFingerprint,
  buildGameRepertoireIndex,
  getCachedGameRepertoireReport,
  hrefAnalyzeBeforeDivergence,
  hrefCourseAtLine,
  hrefFolderSheet,
  hrefOpeningsTree,
  hrefSeePgnAtMove,
  pickPrimaryDivergenceLine,
  resolvePlayerSide,
  resolveRetrainMode,
  setCachedGameRepertoireReport,
  setParkedTreeFocus,
  type GameRepertoireMatchedLine,
  type GameRepertoireReport,
} from '@/lib/gameRepertoireAnalysis';
import { openingReviewLineActivationStore } from '@/lib/repertoire/OpeningReviewLineActivationStore';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { profileStore } from '@/lib/profile/ProfileStore';
import {
  applyReviewPick,
  cachedTrainingPathsForPgn,
} from '@/lib/repertoire';
import { setOpeningSessionScope } from '@/lib/openingRevision';
import { openingStatsLineKey } from '@/lib/openingStats/identity';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';
import { cloudSyncEngine } from '@/lib/cloud/cloudStore';

export default function GameRepertoireAnalysisScreen() {
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ gameId?: string; side?: string }>();
  const gameId = typeof params.gameId === 'string' ? params.gameId : '';
  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const files = useMemo(() => getAllFiles(), [getAllFiles, folders, ready]);

  const [game, setGame] = useState<ImportedChessGame | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [report, setReport] = useState<GameRepertoireReport | null>(null);
  const [sidePrompt, setSidePrompt] = useState(false);
  const [userSide, setUserSide] = useState<'white' | 'black' | null>(
    params.side === 'white' || params.side === 'black' ? params.side : null,
  );
  const [selectedLineKey, setSelectedLineKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accountId = cloudSyncEngine.getState().user?.id ?? null;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([
          openingReviewLineActivationStore.ensureLoaded().catch(() => {}),
          openingEnrichmentStore.ensureLoaded().catch(() => {}),
        ]);
        const snap = await gameLibraryStore.getSnapshot();
        const found = snap.games.find((g) => g.id === gameId) ?? null;
        if (!cancelled) setGame(found);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  useEffect(() => {
    if (!game || !ready) return;
    const profile = profileStore.getProfile();
    const usernames = profile.username ? [profile.username] : [];
    const resolved = resolvePlayerSide({
      game,
      usernames,
      explicitSide: userSide,
    });
    if (!resolved.side) {
      setSidePrompt(true);
      setReport(null);
      return;
    }
    setSidePrompt(false);
    setUserSide(resolved.side);

    const activationSnap = openingReviewLineActivationStore.getSnapshot();
    const fp = buildGameRepertoireCacheFingerprint({
      game,
      userSide: resolved.side,
      folders,
      files,
      accountId,
      activationSnap,
    });
    const cached = getCachedGameRepertoireReport(
      game.id,
      resolved.side,
      fp,
      accountId,
    );
    if (cached) {
      setReport(cached);
      setAnalyzing(false);
      return;
    }

    setAnalyzing(true);
    setReport(null);
    // Defer heavy index build off the current render tick.
    const handle = setTimeout(() => {
      try {
        const built = buildGameRepertoireIndex({
          folders,
          files,
          side: resolved.side!,
          activationSnap,
        });
        const next = analyzeGameAgainstRepertoire({
          game,
          userSide: resolved.side!,
          index: built.index,
        });
        next.sideSource = resolved.source;
        setCachedGameRepertoireReport(
          game.id,
          resolved.side!,
          fp,
          next,
          accountId,
        );
        setReport(next);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setAnalyzing(false);
      }
    }, 0);
    return () => clearTimeout(handle);
  }, [accountId, files, folders, game, ready, userSide]);

  const launchRetrain = useCallback(
    (line: GameRepertoireMatchedLine) => {
      const file = files.find((f) => f.id === line.fileId);
      const folder = folders.find((f) => f.id === line.folderId);
      if (!file || !folder) return;
      const path = cachedTrainingPathsForPgn(file.pgnText).find(
        (p) => p.id === line.pathId,
      );
      if (
        !path ||
        !folder.side ||
        (folder.side !== 'white' && folder.side !== 'black')
      ) {
        return;
      }
      const mode = resolveRetrainMode(line);
      setOpeningSessionScope({
        side: folder.side,
        lineKeys: [openingStatsLineKey(line.fileId, line.pathId)],
      });
      applyReviewPick(
        { file, folder, side: folder.side, path },
        mode === 'review' ? 'review' : 'study',
      );
      // Never auto-activate; study path for deactivated lines.
      router.push(
        `/openings/continue?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&from=${mode === 'review' ? 'review' : 'study'}` as Href,
      );
    },
    [files, folders, router],
  );

  if (loading || !ready) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!game) {
    return (
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingTop: insets.contentTop,
            paddingBottom: insets.contentBottom,
          },
        ]}
      >
        <ScreenHeader title={t('parties.repertoireAnalysisTitle')} />
        <Text style={{ color: colors.destructive }}>{t('parties.gameMissing')}</Text>
      </View>
    );
  }

  const sideLabel =
    userSide === 'white'
      ? t('openings.statsSide.white')
      : userSide === 'black'
        ? t('openings.statsSide.black')
        : '—';

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.root,
        {
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom + 24,
        },
      ]}
      testID="parties-repertoire-analysis"
    >
      <ScreenHeader
        title={t('parties.repertoireAnalysisTitle')}
        subtitle={gamePlayersTitle(game.headers)}
        backTestID="parties-repertoire-analysis-back"
      />

      {error ? (
        <Text style={{ color: colors.destructive }} testID="parties-rep-error">
          {error}
        </Text>
      ) : null}

      <Pressable
        onPress={() => setSidePrompt(true)}
        style={[styles.sideChip, { borderColor: colors.border }]}
        testID="parties-rep-side-picker"
      >
        <Text style={{ color: colors.foreground }}>
          {t('parties.repertoireStudiedSide')}: {sideLabel}
        </Text>
      </Pressable>

      {analyzing || (!report && !sidePrompt) ? (
        <ActivityIndicator color={colors.primary} testID="parties-rep-analyzing" />
      ) : report ? (
        <GameRepertoireReportView
          report={report}
          sideLabel={sideLabel}
          selectedLineKey={selectedLineKey}
          onSelectLine={(line) => setSelectedLineKey(line.lineKey)}
          labels={{
            summary: t('parties.repertoireSummary'),
            correspondence: t('parties.repertoireCorrespondence'),
            timeline: t('parties.repertoireTimeline'),
            divergence: t('parties.repertoireDivergence'),
            actions: t('parties.repertoireActions'),
            conforming: t('parties.repertoireConformingMoves'),
            firstExit: t('parties.repertoireFirstExit'),
            exitPersonal: t('parties.repertoireExitPersonal'),
            exitOpponent: t('parties.repertoireExitOpponent'),
            exitEnd: t('parties.repertoireExitEnd'),
            exitNone: t('parties.repertoireExitNone'),
            prepared: t('parties.repertoirePrepared'),
            played: t('parties.repertoirePlayed'),
            notBad: t('parties.repertoireNotBad'),
            consultCourse: t('parties.repertoireConsultCourse'),
            retrain: t('parties.repertoireRetrain'),
            retrainFromStart: t('parties.repertoireRetrainFromStart'),
            seePgn: t('parties.repertoireSeePgn'),
            analyze: t('parties.repertoireAnalyze'),
            openTree: t('parties.repertoireOpenTree'),
            folderSheet: t('parties.repertoireFolderSheet'),
            openCourse: t('parties.repertoireOpenCourse'),
            presentInRep: t('parties.repertoirePresent'),
            alternate: t('parties.repertoireAlternate'),
            youLeft: t('parties.repertoireYouLeft'),
            opponentLeft: t('parties.repertoireOpponentLeft'),
            endPrep: t('parties.repertoireEndPrep'),
            transpose: t('parties.repertoireTranspose'),
            outOfBook: t('parties.repertoireOutOfBook'),
            uncovered: t('parties.repertoireUncovered'),
            emptyRep: t('parties.repertoireEmpty'),
            invalidFen: t('parties.repertoireInvalidFen'),
            conformity: t('parties.repertoireConformity'),
            noDenom: t('parties.repertoireConformityUndefined'),
            pickVariant: t('parties.repertoirePickVariant'),
          }}
          onOpenPgn={(ply) => {
            router.push(hrefSeePgnAtMove(game.id, ply));
          }}
          onAnalyzePosition={(_fen, ply) => {
            router.push(hrefAnalyzeBeforeDivergence(game.id, ply > 0 ? ply : null));
          }}
          onOpenTree={() => {
            const line =
              pickPrimaryDivergenceLine(report, selectedLineKey) ??
              report.matchedLines[0] ??
              null;
            setParkedTreeFocus({
              side: report.userSide,
              folderId: line?.folderId ?? null,
              fileId: line?.fileId ?? null,
              pathId: line?.pathId ?? null,
              fen: report.fenBeforeExit,
            });
            router.push(hrefOpeningsTree());
          }}
          onRetrain={launchRetrain}
          onOpenCourse={(line) => {
            router.push(hrefCourseAtLine(line, report.divergencePlyIndex));
          }}
          onOpenFolderSheet={(line) => {
            router.push(hrefFolderSheet(line.folderId));
          }}
        />
      ) : null}

      <OpeningChoiceModal
        visible={sidePrompt}
        title={t('parties.repertoireChooseSide')}
        body={t('parties.repertoireChooseSideBody')}
        testID="parties-rep-side-modal"
        actions={[
          {
            label: t('openings.statsSide.white'),
            onPress: () => {
              setUserSide('white');
              setSidePrompt(false);
            },
            testID: 'parties-rep-side-white',
            primary: true,
          },
          {
            label: t('openings.statsSide.black'),
            onPress: () => {
              setUserSide('black');
              setSidePrompt(false);
            },
            testID: 'parties-rep-side-black',
          },
          {
            label: t('common.cancel'),
            onPress: () => setSidePrompt(false),
            testID: 'parties-rep-side-cancel',
          },
        ]}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: 12,
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sideChip: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
