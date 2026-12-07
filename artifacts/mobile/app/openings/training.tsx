/**
 * Lot 05 — Mon entraînement intelligent.
 * Programme du jour + raisons + échéances + apprentissage (Éclipse).
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { DesignTokens } from '@/constants/designTokens';
import {
  applyReviewPick,
  repertoireService,
} from '@/lib/repertoire';
import {
  setOpeningSessionPlan,
  resolveNextReviewPick,
} from '@/lib/openingRevision';
import {
  loadIntelligentTrainingProgramme,
  trainingReasonMessageKey,
  type IntelligentTrainingProgramme,
  type TrainingReasonCode,
  type TrainingScopeFilter,
} from '@/lib/openingTraining';
import { sideToPlayerColor } from '@/lib/repertoire';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';

const DAY_LABELS_FR = ['Auj.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'] as const;

function reasonIcon(code: TrainingReasonCode): React.ComponentProps<typeof Ionicons>['name'] {
  switch (code) {
    case 'overdue-days':
    case 'due-today':
    case 'near-due':
      return 'calendar-outline';
    case 'frequent-errors':
    case 'fragile':
    case 'recent-reveal':
      return 'warning-outline';
    case 'consolidate':
    case 'recent-assisted':
    case 'no-due-consolidate':
      return 'bulb-outline';
    case 'activated-never-evaluated':
    case 'new-line':
      return 'school-outline';
    default:
      return 'chevron-forward';
  }
}

export default function OpeningsTrainingScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { activationTick } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const [scope, setScope] = useState<TrainingScopeFilter>({ side: 'all' });
  const [programme, setProgramme] = useState<IntelligentTrainingProgramme | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await loadIntelligentTrainingProgramme({ scope });
      setProgramme(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setProgramme(null);
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  useEffect(() => {
    void reload();
  }, [reload, activationTick]);

  const reasonLabel = useCallback(
    (code: TrainingReasonCode, days?: number, errorCount?: number) => {
      const key = trainingReasonMessageKey(code);
      if (code === 'overdue-days') {
        return t(key as 'openings.trainReason.overdue-days', { days: days ?? 1 });
      }
      if (code === 'frequent-errors' && errorCount != null) {
        return t(key as 'openings.trainReason.frequent-errors', { count: errorCount });
      }
      return t(key as 'openings.trainReason.due-today');
    },
    [t],
  );

  const startIntelligent = useCallback(
    async (mode: 'play' | 'continue') => {
      if (!programme || programme.emptyPool || launching) return;
      setLaunching(true);
      try {
        setOpeningSessionPlan(programme.plan);
        const pick = resolveNextReviewPick({
          folders: repertoireService.getFolders(),
          files: repertoireService.getAllFiles(),
        });
        if (!pick) {
          setError(t('openings.trainNoPick'));
          return;
        }
        applyReviewPick(pick, 'review');
        if (mode === 'play') {
          const color = sideToPlayerColor(pick.side);
          const band = getStrengthBand(
            preferencesStore.getPreferences().stockfishStrengthBandId || '',
          ).id;
          router.push(
            `/openings/play?folderId=${encodeURIComponent(pick.folder.id)}&fileId=${encodeURIComponent(pick.file.id)}&color=${color}&band=${encodeURIComponent(band)}&from=review` as Href,
          );
        } else {
          router.push(
            `/openings/continue?folderId=${encodeURIComponent(pick.folder.id)}&fileId=${encodeURIComponent(pick.file.id)}&from=review` as Href,
          );
        }
      } finally {
        setLaunching(false);
      }
    },
    [launching, programme, router, t],
  );

  const openRecommendation = useCallback(
    (fileId: string, pathId: string, folderId: string) => {
      router.push(
        `/openings/stats-line?fileId=${encodeURIComponent(fileId)}&pathId=${encodeURIComponent(pathId)}&folderId=${encodeURIComponent(folderId)}` as Href,
      );
    },
    [router],
  );

  if (access.ready && access.locked) {
    return (
      <View
        style={[
          styles.root,
          { backgroundColor: colors.background, paddingTop: contentTop, paddingBottom: contentBottom },
        ]}
      >
        <ScreenHeader title={t('openings.trainTitle')} />
        <GuestLibraryLock />
      </View>
    );
  }

  const exclusive = programme?.exclusive;
  const maxBar = Math.max(1, ...(programme?.schedule.map((d) => d.count) ?? [1]));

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
      testID="openings-training-root"
    >
      <ScreenHeader title={t('openings.trainTitle')} backTestID="openings-training-back" />

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        testID="openings-training-scroll"
      >
        <Text style={[styles.lead, { color: colors.mutedForeground }]}>
          {t('openings.trainLead')}
        </Text>

        {/* Scope filters */}
        <View style={styles.scopeRow} testID="openings-training-scope">
          {(['all', 'white', 'black'] as const).map((side) => {
            const active = scope.side === side;
            return (
              <Pressable
                key={side}
                onPress={() => setScope((s) => ({ ...s, side }))}
                style={[
                  styles.scopeChip,
                  {
                    backgroundColor: active ? colors.primary : colors.card,
                    borderColor: colors.border,
                  },
                ]}
                testID={`openings-training-scope-${side}`}
              >
                <Text
                  style={{
                    color: active ? colors.primaryForeground : colors.foreground,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                    fontSize: 13,
                  }}
                >
                  {side === 'all'
                    ? t('openings.trainScopeAll')
                    : side === 'white'
                      ? t('openings.trainScopeWhite')
                      : t('openings.trainScopeBlack')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {loading && !programme ? (
          <View style={styles.centered} testID="openings-training-loading">
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : error ? (
          <Text style={{ color: colors.destructive }} testID="openings-training-error">
            {error}
          </Text>
        ) : programme?.noActivation ? (
          <View style={styles.emptyCard} testID="openings-training-no-activation">
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.trainNoActivationTitle')}
            </Text>
            <Text style={{ color: colors.mutedForeground, marginTop: 8 }}>
              {t('openings.trainNoActivationBody')}
            </Text>
            <Pressable
              onPress={() => router.push('/openings/learn' as Href)}
              style={[styles.secondaryBtn, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {t('openings.learn')}
              </Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Programme du jour */}
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.trainProgrammeTitle')}
            </Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t('openings.trainExclusiveHint')}
            </Text>
            <View style={styles.grid} testID="openings-training-counters">
              {(
                [
                  ['toReview', exclusive?.toReview ?? 0, colors.primary],
                  ['toConsolidate', exclusive?.toConsolidate ?? 0, '#5B8DEF'],
                  ['frequentErrors', exclusive?.frequentErrors ?? 0, colors.primary],
                  ['toLearnActivated', exclusive?.toLearnActivated ?? 0, '#5B8DEF'],
                ] as const
              ).map(([id, count, accent]) => (
                <View
                  key={id}
                  style={[styles.statCard, { backgroundColor: colors.card, borderColor: colors.border }]}
                  testID={`openings-training-counter-${id}`}
                >
                  <Text style={[styles.statNum, { color: accent }]}>{count}</Text>
                  <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>
                    {t(`openings.trainCounter.${id}` as 'openings.trainCounter.toReview')}
                  </Text>
                </View>
              ))}
            </View>

            <Pressable
              onPress={() => void startIntelligent('play')}
              disabled={launching || programme?.emptyPool}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: launching || programme?.emptyPool ? 0.6 : 1,
                },
              ]}
              testID="openings-training-start"
            >
              <Ionicons name="play" size={20} color={colors.primaryForeground} />
              <Text
                style={{
                  color: colors.primaryForeground,
                  fontFamily: DesignTokens.typography.weightBold,
                  fontSize: 16,
                  marginLeft: 8,
                }}
              >
                {t('openings.trainStartCta')}
              </Text>
            </Pressable>
            <Text style={[styles.freeNote, { color: colors.mutedForeground }]}>
              {t('openings.sessionLengthFreeNote')}
            </Text>

            {programme?.noDue ? (
              <Text
                style={[styles.hint, { color: colors.mutedForeground, marginTop: 8 }]}
                testID="openings-training-no-due"
              >
                {t('openings.trainNoDue')}
              </Text>
            ) : null}

            {/* Why these lines */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainWhyTitle')}
            </Text>
            <View testID="openings-training-recommendations">
              {(programme?.recommendations ?? []).map((rec) => (
                <Pressable
                  key={`${rec.fileId}:${rec.pathId}`}
                  onPress={() => openRecommendation(rec.fileId, rec.pathId, rec.folderId)}
                  style={[
                    styles.recCard,
                    { backgroundColor: colors.card, borderColor: colors.border },
                  ]}
                  testID="openings-training-rec"
                >
                  <View
                    style={[
                      styles.recIcon,
                      {
                        backgroundColor:
                          rec.reason.code === 'consolidate' ||
                          rec.reason.code === 'activated-never-evaluated'
                            ? '#1C3558'
                            : '#3A2A12',
                      },
                    ]}
                  >
                    <Ionicons
                      name={reasonIcon(rec.reason.code)}
                      size={18}
                      color={
                        rec.reason.code === 'consolidate' ||
                        rec.reason.code === 'activated-never-evaluated'
                          ? '#5B8DEF'
                          : colors.primary
                      }
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
                      {rec.displayName}
                    </Text>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 2 }}>
                      {rec.subtitle}
                    </Text>
                    <Text
                      style={{
                        color:
                          rec.reason.code === 'consolidate' ||
                          rec.reason.code === 'activated-never-evaluated'
                            ? '#5B8DEF'
                            : colors.primary,
                        fontSize: 12,
                        marginTop: 4,
                      }}
                    >
                      {reasonLabel(rec.reason.code, rec.reason.days, rec.reason.errorCount)}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
                </Pressable>
              ))}
              {!programme?.recommendations.length ? (
                <Text style={{ color: colors.mutedForeground }}>{t('openings.trainNoRecommendations')}</Text>
              ) : null}
            </View>

            {/* Schedule */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainScheduleTitle')}
            </Text>
            <View
              style={[styles.chart, { backgroundColor: colors.card, borderColor: colors.border }]}
              testID="openings-training-schedule"
            >
              <View style={styles.chartBars}>
                {(programme?.schedule ?? []).map((day, idx) => {
                  const h = Math.max(4, Math.round((day.count / maxBar) * 100));
                  const isToday = day.offset === 0;
                  return (
                    <View key={day.dayKey} style={styles.barCol}>
                      {day.count > 0 ? (
                        <Text style={{ color: isToday ? colors.primary : colors.mutedForeground, fontSize: 11 }}>
                          {day.count}
                        </Text>
                      ) : (
                        <Text style={{ color: 'transparent', fontSize: 11 }}>0</Text>
                      )}
                      <View
                        style={{
                          height: h,
                          width: 18,
                          borderRadius: 4,
                          backgroundColor: isToday ? colors.primary : '#3A6BC5',
                          marginTop: 4,
                        }}
                      />
                      <Text
                        style={{
                          color: isToday ? colors.primary : colors.mutedForeground,
                          fontSize: 10,
                          marginTop: 6,
                        }}
                      >
                        {DAY_LABELS_FR[idx] ?? day.dayKey.slice(5)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Learning */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainLearningTitle')}
            </Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t('openings.trainLearningBody')}
            </Text>
            <Pressable
              onPress={() => router.push('/openings/learn' as Href)}
              testID="openings-training-learn-link"
            >
              <Text style={{ color: '#5B8DEF', fontFamily: DesignTokens.typography.weightSemiBold, marginTop: 8 }}>
                {t('openings.trainLearningCta')}
              </Text>
            </Pressable>
            {(programme?.learning ?? []).slice(0, 3).map((s) => (
              <Pressable
                key={`${s.kind}:${s.fileId}:${s.pathId ?? ''}`}
                onPress={() =>
                  router.push(
                    `/openings/study?folderId=${encodeURIComponent(s.folderId)}&fileId=${encodeURIComponent(s.fileId)}` as Href,
                  )
                }
                style={[styles.learnRow, { borderColor: colors.border }]}
              >
                <Text style={{ color: colors.foreground, flex: 1 }}>{s.displayName}</Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                  {t(`openings.trainLearnKind.${s.kind}` as 'openings.trainLearnKind.recent-folder')}
                </Text>
              </Pressable>
            ))}

            {/* Footer links */}
            <View style={styles.footerLinks}>
              <Pressable onPress={() => router.push('/openings/stats' as Href)}>
                <Text style={{ color: colors.primary }}>{t('openings.statsTitle')}</Text>
              </Pressable>
              <Pressable onPress={() => router.push('/openings/manage' as Href)}>
                <Text style={{ color: colors.primary }}>{t('openings.manageTitle')}</Text>
              </Pressable>
              <Pressable onPress={() => router.push('/openings/review' as Href)}>
                <Text style={{ color: colors.mutedForeground }}>{t('openings.review')}</Text>
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingHorizontal: DesignTokens.spacing.screenX, paddingBottom: 40 },
  lead: { fontSize: 14, marginBottom: 16 },
  sectionTitle: {
    fontSize: 18,
    fontFamily: DesignTokens.typography.weightBold,
    marginBottom: 8,
  },
  hint: { fontSize: 12, marginBottom: 10 },
  scopeRow: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  scopeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: DesignTokens.radius.control,
    borderWidth: 1,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  statCard: {
    width: '47%',
    borderRadius: DesignTokens.radius.md,
    borderWidth: 1,
    padding: 14,
    minHeight: 78,
  },
  statNum: { fontSize: 28, fontFamily: DesignTokens.typography.weightBold },
  statLabel: { fontSize: 12, marginTop: 4 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 14,
  },
  freeNote: { textAlign: 'center', fontSize: 12, marginTop: 8 },
  recCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 12,
    marginBottom: 10,
  },
  recIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chart: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    padding: 16,
    minHeight: 160,
  },
  chartBars: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
  },
  barCol: { alignItems: 'center', justifyContent: 'flex-end', flex: 1 },
  learnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  footerLinks: {
    marginTop: 32,
    gap: 12,
    paddingBottom: 16,
  },
  centered: { paddingVertical: 40, alignItems: 'center' },
  emptyCard: {
    padding: 16,
    borderRadius: DesignTokens.radius.md,
  },
  secondaryBtn: {
    marginTop: 16,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.control,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
