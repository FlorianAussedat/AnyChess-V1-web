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
  buildAnalyzerHref,
  gameLibraryStore,
  gamePlayersTitle,
  type ImportedChessGame,
} from '@/lib/gameLibrary';
import {
  analyzeGameAgainstRepertoire,
  buildGameRepertoireIndex,
  getCachedGameRepertoireReport,
  repertoireFingerprint,
  resolvePlayerSide,
  setCachedGameRepertoireReport,
  type GameRepertoireReport,
} from '@/lib/gameRepertoireAnalysis';
import { openingReviewLineActivationStore } from '@/lib/repertoire/OpeningReviewLineActivationStore';
import { profileStore } from '@/lib/profile/ProfileStore';
import {
  applyReviewPick,
  cachedTrainingPathsForPgn,
} from '@/lib/repertoire';
import { setOpeningSessionScope } from '@/lib/openingRevision';
import { openingStatsLineKey } from '@/lib/openingStats/identity';
import { OpeningChoiceModal } from '@/components/openings/OpeningChoiceModal';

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
  const [report, setReport] = useState<GameRepertoireReport | null>(null);
  const [sidePrompt, setSidePrompt] = useState(false);
  const [userSide, setUserSide] = useState<'white' | 'black' | null>(
    params.side === 'white' || params.side === 'black' ? params.side : null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        await openingReviewLineActivationStore.ensureLoaded().catch(() => {});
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
      return;
    }
    setSidePrompt(false);
    setUserSide(resolved.side);

    const built = buildGameRepertoireIndex({
      folders,
      files,
      side: resolved.side,
      activationSnap: openingReviewLineActivationStore.getSnapshot(),
    });
    const fp = repertoireFingerprint(
      built.pathMetas.map((m) => ({
        fileId: m.fileId,
        pathId: m.pathId,
        contentRevision: 0,
      })),
    );
    const cached = getCachedGameRepertoireReport(game.id, resolved.side, fp);
    if (cached) {
      setReport(cached);
      return;
    }
    const next = analyzeGameAgainstRepertoire({
      game,
      userSide: resolved.side,
      index: built.index,
    });
    next.sideSource = resolved.source;
    setCachedGameRepertoireReport(game.id, resolved.side, fp, next);
    setReport(next);
  }, [files, folders, game, ready, userSide]);

  const launchRetrain = useCallback(() => {
    if (!report?.matchedLines[0]) return;
    const line = report.matchedLines[0];
    const file = files.find((f) => f.id === line.fileId);
    const folder = folders.find((f) => f.id === line.folderId);
    if (!file || !folder) return;
    const path = cachedTrainingPathsForPgn(file.pgnText).find((p) => p.id === line.pathId);
    if (!path || !folder.side || (folder.side !== 'white' && folder.side !== 'black')) {
      return;
    }
    setOpeningSessionScope({
      side: folder.side,
      lineKeys: [openingStatsLineKey(line.fileId, line.pathId)],
    });
    applyReviewPick({ file, folder, side: folder.side, path }, 'study');
    router.push(
      `/openings/continue?folderId=${encodeURIComponent(folder.id)}&fileId=${encodeURIComponent(file.id)}&from=study` as Href,
    );
  }, [files, folders, report, router]);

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
        <Text style={{ color: colors.destructive }}>{error}</Text>
      ) : null}

      <Pressable
        onPress={() => setSidePrompt(true)}
        style={[styles.sideChip, { borderColor: colors.border }]}
        testID="parties-rep-side-picker"
      >
        <Text style={{ color: colors.foreground }}>
          {t('parties.repertoireStudiedSide')}:{' '}
          {userSide === 'white'
            ? t('openings.statsSide.white')
            : userSide === 'black'
              ? t('openings.statsSide.black')
              : '—'}
        </Text>
      </Pressable>

      {!report ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <GameRepertoireReportView
          report={report}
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
            consultCourse: t('parties.repertoireConsultCourse'),
            retrain: t('parties.repertoireRetrain'),
            seePgn: t('parties.repertoireSeePgn'),
            analyze: t('parties.repertoireAnalyze'),
            openTree: t('parties.repertoireOpenTree'),
            folderSheet: t('parties.repertoireFolderSheet'),
            presentInRep: t('parties.repertoirePresent'),
            alternate: t('parties.repertoireAlternate'),
            youLeft: t('parties.repertoireYouLeft'),
            opponentLeft: t('parties.repertoireOpponentLeft'),
            endPrep: t('parties.repertoireEndPrep'),
            transpose: t('parties.repertoireTranspose'),
            outOfBook: t('parties.repertoireOutOfBook'),
            conformity: t('parties.repertoireConformity'),
            noDenom: t('parties.repertoireConformityUndefined'),
          }}
          onOpenPgn={(ply) => {
            const href = buildAnalyzerHref(game.id, {
              tab: 'moves',
              nodeId: ply > 0 ? String(ply) : undefined,
            });
            router.push(href as Href);
          }}
          onAnalyzePosition={(_fen, ply) => {
            const href = buildAnalyzerHref(game.id, {
              tab: 'analysis',
              nodeId: ply > 0 ? String(ply) : undefined,
            });
            router.push(href as Href);
          }}
          onOpenTree={() => router.push('/openings/tree' as Href)}
          onRetrain={report.matchedLines[0] ? launchRetrain : undefined}
          onOpenFolderSheet={
            report.matchedLines[0]
              ? () => {
                  const line = report.matchedLines[0]!;
                  router.push(
                    `/openings/study?folderId=${encodeURIComponent(line.folderId)}&fileId=${encodeURIComponent(line.fileId)}` as Href,
                  );
                }
              : undefined
          }
        />
      )}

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
