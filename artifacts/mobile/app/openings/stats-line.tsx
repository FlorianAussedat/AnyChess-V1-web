/**
 * Opening line detail within the stats dashboard (PR07).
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
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { ScreenHeader } from '@/components/ScreenHeader';
import { DesignTokens } from '@/constants/designTokens';
import { confirmAction } from '@/lib/openings/confirmAction';
import { openingStatsStore } from '@/lib/openingStats';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { sideToPlayerColor, applyReviewPick, buildRepertoire } from '@/lib/repertoire';
import {
  buildOpeningLineDetail,
  collectDashboardLines,
  periodPresetToStatsPeriod,
  type OpeningLineDetail,
  DEFAULT_OPENING_STATS_FILTERS,
} from '@/lib/openingStatsDashboard';
import { reconstructAdaptiveMastery } from '@/lib/openingRevision';
import { openingEnrichmentStore } from '@/lib/repertoire/OpeningEnrichmentStore';
import { openingStatsLineKey } from '@/lib/openingStats';

function resolvePath(filePgn: string, pathId: string) {
  try {
    const paths = buildRepertoire(filePgn).trainingPaths ?? [];
    return paths.find((p) => p.id === pathId) ?? null;
  } catch {
    return null;
  }
}

export default function OpeningsStatsLineScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { fileId: fileIdParam, pathId: pathIdParam, from } = useLocalSearchParams<{
    fileId?: string;
    pathId?: string;
    from?: string;
  }>();
  const fileId = Array.isArray(fileIdParam) ? fileIdParam[0] : fileIdParam;
  const pathId = Array.isArray(pathIdParam) ? pathIdParam[0] : pathIdParam;
  const fromRecords = (Array.isArray(from) ? from[0] : from) === 'records';

  const { ready, folders, getAllFiles } = useRepertoireLibrary();
  const files = useMemo(() => getAllFiles(), [getAllFiles, ready]);
  const [detail, setDetail] = useState<OpeningLineDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!fileId || !pathId) return;
    setLoading(true);
    try {
      await openingEnrichmentStore.ensureLoaded().catch(() => {});
      const { sessions, events } = await openingStatsStore.loadAll();
      const lines = collectDashboardLines({
        folders,
        files,
        scope: { kind: 'line', fileId, pathId },
        side: 'all',
      });
      const line = lines[0];
      if (!line) {
        setDetail(null);
        return;
      }
      const masteryStates = reconstructAdaptiveMastery({
        sessions,
        events,
        currentRevisionByLine: new Map([
          [openingStatsLineKey(fileId, pathId), line.contentRevision],
        ]),
        modes: ['recite-line', 'review', 'play'],
      });
      const period = periodPresetToStatsPeriod(DEFAULT_OPENING_STATS_FILTERS.period);
      setDetail(
        buildOpeningLineDetail({
          line,
          sessions,
          events,
          masteryStates,
          period,
        }),
      );
    } finally {
      setLoading(false);
    }
  }, [fileId, files, folders, pathId]);

  useEffect(() => {
    if (ready) void load();
  }, [load, ready]);

  const launchStudy = () => {
    if (!detail) return;
    router.push(
      `/openings/study?folderId=${encodeURIComponent(detail.line.folderId)}&fileId=${encodeURIComponent(detail.line.fileId)}` as Href,
    );
  };

  const launchPlay = () => {
    if (!detail) return;
    const file = files.find((f) => f.id === detail.line.fileId);
    const folder = folders.find((f) => f.id === detail.line.folderId);
    if (!file || !folder || !detail.line.side) return;
    const path = resolvePath(file.pgnText, detail.line.pathId);
    if (!path) {
      router.push(
        `/openings/study?folderId=${encodeURIComponent(detail.line.folderId)}&fileId=${encodeURIComponent(detail.line.fileId)}` as Href,
      );
      return;
    }
    applyReviewPick({ file, folder, side: detail.line.side, path }, 'study');
    const color = sideToPlayerColor(detail.line.side);
    const band = getStrengthBand(preferencesStore.getPreferences().stockfishStrengthBandId || '').id;
    router.push(
      `/openings/play?folderId=${encodeURIComponent(detail.line.folderId)}&fileId=${encodeURIComponent(detail.line.fileId)}&color=${color}&band=${encodeURIComponent(band)}&from=study` as Href,
    );
  };

  const launchRecite = () => {
    if (!detail) return;
    const file = files.find((f) => f.id === detail.line.fileId);
    const folder = folders.find((f) => f.id === detail.line.folderId);
    if (!file || !folder || !detail.line.side) return;
    const path = resolvePath(file.pgnText, detail.line.pathId);
    if (!path) {
      router.push(
        `/openings/study?folderId=${encodeURIComponent(detail.line.folderId)}&fileId=${encodeURIComponent(detail.line.fileId)}` as Href,
      );
      return;
    }
    applyReviewPick({ file, folder, side: detail.line.side, path }, 'study');
    router.push(
      `/openings/continue?folderId=${encodeURIComponent(detail.line.folderId)}&fileId=${encodeURIComponent(detail.line.fileId)}&from=study` as Href,
    );
  };

  const resetLine = () => {
    if (!detail) return;
    confirmAction(
      t('openings.statsResetTitle'),
      t('openings.statsResetBody', { count: 1 }),
      () => {
        void (async () => {
          await openingStatsStore.reset({
            scope: 'line',
            fileId: detail.line.fileId,
            pathId: detail.line.pathId,
          });
          await load();
        })();
      },
      { destructive: true, confirmLabel: t('common.reset') },
    );
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
    >
      <ScreenHeader
        title={detail?.line.displayName ?? t('openings.statsLineTitle')}
        subtitle={detail?.line.folderName}
        onBack={() =>
          router.replace(
            (fromRecords
              ? '/openings/stats?from=records'
              : '/openings/stats') as Href,
          )
        }
      />

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !detail ? (
        <View style={styles.centered}>
          <Text style={{ color: colors.mutedForeground }}>{t('openings.statsLineMissing')}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.body} testID="stats-line-detail">
          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.statsMasteryByMode')}
          </Text>
          {(['play', 'recite-line', 'review'] as const).map((mode) => {
            const m = detail.masteryByMode[mode];
            return (
              <View
                key={mode}
                style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  {t(`openings.statsMode.${mode}`)}
                </Text>
                <Text style={{ color: colors.mutedForeground }}>
                  {m == null || m.scorePercent == null
                    ? t('openings.masteryUnevaluated', {
                        mode: t(`openings.statsMode.${mode}`),
                      })
                    : t('openings.adaptiveMasteryMeta', {
                        mode: t(`openings.statsMode.${mode}`),
                        status: t(
                          `openings.masteryStatus${
                            m.status === 'due'
                              ? 'Due'
                              : m.status === 'fragile'
                                ? 'Fragile'
                                : m.status === 'learning'
                                  ? 'Learning'
                                  : m.status === 'mastered'
                                    ? 'Mastered'
                                    : 'New'
                          }` as 'openings.masteryStatusNew',
                        ),
                        percent: m.scorePercent,
                      })}
                </Text>
                {m?.nextDueAtIso ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {t('openings.statsNextDue', { date: m.nextDueAtIso.slice(0, 10) })}
                  </Text>
                ) : null}
              </View>
            );
          })}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.statsForgottenPlies')}
          </Text>
          {detail.weakPlies.length === 0 ? (
            <Text style={{ color: colors.mutedForeground }}>{t('openings.statsNoWeakPlies')}</Text>
          ) : (
            detail.weakPlies.map((p) => (
              <View
                key={`${p.exerciseMode}:${p.plyIndex}`}
                style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
              >
                <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                  #{p.plyIndex + 1} {p.expectedSan ?? '—'}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t('openings.statsWeakMeta', {
                    asked: p.timesAsked,
                    wrong: p.wrongLegal,
                    reveal: p.revealedCount,
                    fragility: Math.round(
                      ((p.wrongLegal + p.revealedCount) / Math.max(1, p.timesAsked)) * 100,
                    ),
                  })}
                </Text>
              </View>
            ))
          )}

          <Text style={[styles.section, { color: colors.mutedForeground }]}>
            {t('openings.statsShortcuts')}
          </Text>
          <View style={styles.actions}>
            <Pressable
              onPress={launchStudy}
              style={[styles.action, { backgroundColor: colors.card, borderColor: colors.border }]}
              testID="stats-line-study"
            >
              <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutStudy')}
              </Text>
            </Pressable>
            <Pressable
              onPress={launchPlay}
              style={[styles.action, { backgroundColor: colors.primary }]}
              testID="stats-line-play"
            >
              <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutPlay')}
              </Text>
            </Pressable>
            <Pressable
              onPress={launchRecite}
              style={[styles.action, { backgroundColor: colors.primary }]}
              testID="stats-line-recite"
            >
              <Text style={{ color: colors.primaryForeground, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsShortcutRecite')}
              </Text>
            </Pressable>
            <Pressable
              onPress={resetLine}
              style={[styles.action, { borderColor: colors.destructive, borderWidth: 1 }]}
              testID="stats-line-reset"
            >
              <Text style={{ color: colors.destructive, fontFamily: 'Inter_600SemiBold' }}>
                {t('openings.statsResetLine')}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: 14, gap: 8 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  body: { gap: 10, paddingBottom: 24 },
  section: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 8,
  },
  card: { borderWidth: 1, borderRadius: 10, padding: 12, gap: 4 },
  actions: { gap: 8 },
  action: {
    borderRadius: 10,
    padding: 12,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
});
