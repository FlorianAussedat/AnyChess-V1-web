/**
 * Lot 05 — Mon entraînement intelligent.
 * Programme du jour + raisons + échéances + apprentissage (Éclipse).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  sideToPlayerColor,
} from '@/lib/repertoire';
import { openingFolderDepth } from '@/lib/repertoire/folderTree';
import {
  setOpeningSessionPlan,
  setOpeningSessionScope,
  resolveNextReviewPick,
} from '@/lib/openingRevision';
import {
  loadIntelligentTrainingProgramme,
  trainingReasonMessageKey,
  toSessionScope,
  type IntelligentTrainingProgramme,
  type TrainingLaunchMode,
  type TrainingReasonCode,
  type TrainingScopeFilter,
} from '@/lib/openingTraining';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';

const DAY_LABELS_FR = ['Auj.', 'J+1', 'J+2', 'J+3', 'J+4', 'J+5', 'J+6'] as const;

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
  const [exerciseMode, setExerciseMode] = useState<TrainingLaunchMode>('play');
  const [programme, setProgramme] = useState<IntelligentTrainingProgramme | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const loadGen = useRef(0);
  const dayKeyRef = useRef(
    (() => {
      const d = new Date();
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    })(),
  );

  const folders = useMemo(() => repertoireService.getFolders(), [activationTick, programme?.nowMs]);

  const folderOptions = useMemo(() => {
    return folders
      .filter((f) => {
        if (scope.side !== 'all' && f.side !== scope.side) return false;
        return true;
      })
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [folders, scope.side]);

  const reload = useCallback(async () => {
    const gen = ++loadGen.current;
    setLoading(true);
    setError(null);
    try {
      const next = await loadIntelligentTrainingProgramme({
        scope,
        exerciseMode,
        preferFolderId: scope.folderId,
      });
      if (gen !== loadGen.current) return; // stale
      setProgramme(next);
      if (next.loadError) {
        setError(next.loadError);
      }
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setProgramme(null);
    } finally {
      if (gen === loadGen.current) setLoading(false);
    }
  }, [scope, exerciseMode]);

  // Focus + day change: one reload path. Generation counter drops stale results.
  useFocusEffect(
    useCallback(() => {
      const d = new Date();
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (key !== dayKeyRef.current) dayKeyRef.current = key;
      void reload();
    }, [reload]),
  );

  // Activation / import / enable-disable: refresh without racing focus if the
  // same generation is already in flight (reload bumps loadGen).
  useEffect(() => {
    if (activationTick === 0) return;
    void reload();
  }, [activationTick, reload]);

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
    async (mode: TrainingLaunchMode) => {
      if (launching) return;
      setLaunching(true);
      setError(null);
      try {
        // Rebuild for the chosen mode so the plan matches the launch engine.
        const fresh = await loadIntelligentTrainingProgramme({
          scope,
          exerciseMode: mode,
          preferFolderId: scope.folderId,
        });
        setProgramme(fresh);
        setExerciseMode(mode);
        if (fresh.loadError) {
          setError(fresh.loadError);
          return;
        }
        if (fresh.emptyPool) {
          setError(t('openings.trainNoPick'));
          return;
        }
        setOpeningSessionPlan(fresh.plan);
        setOpeningSessionScope(toSessionScope(scope, repertoireService.getFolders()));
        const pick = resolveNextReviewPick({
          folders: repertoireService.getFolders(),
          files: repertoireService.getAllFiles(),
          exerciseMode: mode,
        });
        if (!pick) {
          setError(t('openings.trainNoPick'));
          return;
        }
        // Concordance: first recommendation should match the plan head when present.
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
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLaunching(false);
      }
    },
    [launching, router, scope, t],
  );

  const openRecommendation = useCallback(
    (fileId: string, pathId: string, folderId: string) => {
      router.push(
        `/openings/stats-line?fileId=${encodeURIComponent(fileId)}&pathId=${encodeURIComponent(pathId)}&folderId=${encodeURIComponent(folderId)}` as Href,
      );
    },
    [router],
  );

  const openLearningSuggestion = useCallback(
    (s: IntelligentTrainingProgramme['learning'][number]) => {
      if (s.kind === 'recent-folder' || !s.fileId) {
        router.push(`/openings/${encodeURIComponent(s.folderId)}` as Href);
        return;
      }
      const pathQ = s.pathId ? `&pathId=${encodeURIComponent(s.pathId)}` : '';
      router.push(
        `/openings/study?folderId=${encodeURIComponent(s.folderId)}&fileId=${encodeURIComponent(s.fileId)}${pathQ}` as Href,
      );
    },
    [router],
  );

  const selectedFolderName = useMemo(() => {
    if (!scope.folderId) return t('openings.trainFolderAll');
    return folders.find((f) => f.id === scope.folderId)?.name ?? t('openings.trainFolderAll');
  }, [folders, scope.folderId, t]);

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
  const overdueToday = programme?.schedule[0]?.overdueCount ?? programme?.overlap.overdue ?? 0;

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
                onPress={() =>
                  setScope((s) => ({
                    ...s,
                    side,
                    // Drop folder if it no longer matches the side.
                    folderId:
                      side === 'all' || !s.folderId
                        ? s.folderId
                        : folders.find((f) => f.id === s.folderId)?.side === side
                          ? s.folderId
                          : null,
                  }))
                }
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

        {/* Recursive folder / family selector */}
        <Pressable
          onPress={() => setFolderPickerOpen((o) => !o)}
          style={[styles.folderBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID="openings-training-folder"
        >
          <Ionicons name="folder-outline" size={18} color={colors.primary} />
          <Text style={{ color: colors.foreground, flex: 1, marginLeft: 8 }}>
            {selectedFolderName}
          </Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
            {t('openings.trainFolderRecursiveHint')}
          </Text>
        </Pressable>
        {folderPickerOpen ? (
          <View
            style={[styles.folderList, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID="openings-training-folder-list"
          >
            <Pressable
              onPress={() => {
                setScope((s) => ({ ...s, folderId: null }));
                setFolderPickerOpen(false);
              }}
              style={styles.folderRow}
            >
              <Text style={{ color: colors.foreground }}>{t('openings.trainFolderAll')}</Text>
            </Pressable>
            {folderOptions.map((f) => {
              const depth = openingFolderDepth(folders, f.id);
              return (
                <Pressable
                  key={f.id}
                  onPress={() => {
                    setScope((s) => ({ ...s, folderId: f.id }));
                    setFolderPickerOpen(false);
                  }}
                  style={styles.folderRow}
                  testID={`openings-training-folder-${f.id}`}
                >
                  <Text
                    style={{
                      color: scope.folderId === f.id ? colors.primary : colors.foreground,
                      paddingLeft: Math.min(depth, 4) * 12,
                    }}
                  >
                    {f.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Mode: Play / Récite — shared programme model, mode-pure SRS */}
        <View style={styles.scopeRow} testID="openings-training-mode">
          {([
            ['play', 'openings.trainModePlay'],
            ['recite-line', 'openings.trainModeRecite'],
          ] as const).map(([mode, labelKey]) => {
            const active = exerciseMode === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => setExerciseMode(mode)}
                style={[
                  styles.scopeChip,
                  {
                    backgroundColor: active ? colors.primary : colors.card,
                    borderColor: colors.border,
                  },
                ]}
                testID={`openings-training-mode-${mode}`}
              >
                <Text
                  style={{
                    color: active ? colors.primaryForeground : colors.foreground,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                    fontSize: 13,
                  }}
                >
                  {t(labelKey)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>
          {t('openings.trainModeHint')}
        </Text>

        {loading && !programme ? (
          <View style={styles.centered} testID="openings-training-loading">
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : error && !programme ? (
          <View testID="openings-training-error">
            <Text style={{ color: colors.destructive }}>{error}</Text>
            <Pressable
              onPress={() => void reload()}
              style={[styles.secondaryBtn, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.primary }}>{t('openings.trainRetry')}</Text>
            </Pressable>
          </View>
        ) : programme?.loadError && programme.emptyPool ? (
          <View style={styles.emptyCard} testID="openings-training-load-error">
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {t('openings.trainLoadErrorTitle')}
            </Text>
            <Text style={{ color: colors.mutedForeground, marginTop: 8 }}>
              {programme.loadError}
            </Text>
            <Pressable
              onPress={() => void reload()}
              style={[styles.secondaryBtn, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.primary }}>{t('openings.trainRetry')}</Text>
            </Pressable>
          </View>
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
            {error ? (
              <Text style={{ color: colors.destructive, marginBottom: 8 }} testID="openings-training-warn">
                {error}
              </Text>
            ) : null}

            {/* Programme du jour — Focus B: one card, counters as rows */}
            <View
              style={[styles.programmeCard, { backgroundColor: colors.card, borderColor: colors.border }]}
              testID="openings-training-programme-card"
            >
              <Text style={[styles.sectionTitle, { color: colors.foreground, marginBottom: 4 }]}>
                {t('openings.trainProgrammeTitle')}
              </Text>
              <Text style={[styles.hint, { color: colors.mutedForeground }]}>
                {t('openings.trainExclusiveHint')}
              </Text>
              <View testID="openings-training-counters">
                {(
                  [
                    [
                      'toReview',
                      exclusive?.toReview ?? 0,
                      colors.primary,
                      'calendar-outline' as const,
                    ],
                    [
                      'toConsolidate',
                      exclusive?.toConsolidate ?? 0,
                      colors.masteryFragile ?? colors.destructive,
                      'sync-outline' as const,
                    ],
                    [
                      'frequentErrors',
                      exclusive?.frequentErrors ?? 0,
                      colors.masteryFragile ?? colors.destructive,
                      'locate-outline' as const,
                    ],
                    [
                      'toLearnActivated',
                      exclusive?.toLearnActivated ?? 0,
                      colors.masteryLearning ?? '#79A7DC',
                      'book-outline' as const,
                    ],
                  ] as const
                ).map(([id, count, accent, icon], idx, arr) => (
                  <View
                    key={id}
                    style={[
                      styles.statRow,
                      idx < arr.length - 1
                        ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }
                        : null,
                    ]}
                    testID={`openings-training-counter-${id}`}
                  >
                    <Ionicons name={icon} size={18} color={accent} />
                    <Text style={[styles.statLabel, { color: colors.foreground, flex: 1 }]}>
                      {t(`openings.trainCounter.${id}` as 'openings.trainCounter.toReview')}
                    </Text>
                    <Text style={[styles.statNum, { color: accent }]}>{count}</Text>
                  </View>
                ))}
              </View>
              {programme?.overlap ? (
                <Text
                  style={[styles.hint, { color: colors.mutedForeground, marginTop: 8 }]}
                  testID="openings-training-fe-units"
                >
                  {t('openings.trainFrequentErrorUnits', {
                    lines: programme.overlap.frequentErrorLines,
                    positions: programme.overlap.frequentErrorPositions,
                  })}
                </Text>
              ) : null}

              <Pressable
                onPress={() => void startIntelligent('play')}
                disabled={launching || programme?.emptyPool}
                style={[
                  styles.primaryBtn,
                  {
                    backgroundColor: colors.primary,
                    marginTop: 14,
                    opacity: launching || programme?.emptyPool ? 0.6 : 1,
                  },
                ]}
                testID="openings-training-start-play"
              >
                <Ionicons name="play" size={18} color={colors.primaryForeground} />
                <Text
                  style={{
                    color: colors.primaryForeground,
                    fontFamily: DesignTokens.typography.weightBold,
                    fontSize: 15,
                    marginLeft: 6,
                  }}
                >
                  {t('openings.trainBeginPlay')}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void startIntelligent('recite-line')}
                disabled={launching || programme?.emptyPool}
                style={[
                  styles.secondaryFullBtn,
                  {
                    borderColor: colors.border,
                    marginTop: 10,
                    opacity: launching || programme?.emptyPool ? 0.6 : 1,
                  },
                ]}
                testID="openings-training-start-recite"
              >
                <Ionicons name="mic-outline" size={18} color={colors.foreground} />
                <Text
                  style={{
                    color: colors.foreground,
                    fontFamily: DesignTokens.typography.weightBold,
                    fontSize: 15,
                    marginLeft: 6,
                  }}
                >
                  {t('openings.trainBeginRecite')}
                </Text>
              </Pressable>
              <Text style={[styles.freeNote, { color: colors.mutedForeground }]}>
                {t('openings.sessionLengthFreeNote')}
              </Text>
            </View>

            {programme?.noDue ? (
              <Text
                style={[styles.hint, { color: colors.mutedForeground, marginTop: 8 }]}
                testID="openings-training-no-due"
              >
                {t('openings.trainNoDue')}
              </Text>
            ) : null}

            {/* Why these lines — compact list with accent bars */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainWhyTitle')}
            </Text>
            <View testID="openings-training-recommendations">
              {(programme?.recommendations ?? []).map((rec) => {
                const consolidating =
                  rec.reason.code === 'consolidate' ||
                  rec.reason.code === 'activated-never-evaluated';
                const accent = consolidating
                  ? colors.masteryLearning ?? '#79A7DC'
                  : rec.reason.code === 'frequent-errors' || rec.reason.code === 'fragile'
                    ? colors.masteryFragile ?? colors.destructive
                    : colors.primary;
                return (
                  <Pressable
                    key={`${rec.fileId}:${rec.pathId}`}
                    onPress={() => openRecommendation(rec.fileId, rec.pathId, rec.folderId)}
                    style={[styles.recRow, { borderBottomColor: colors.border }]}
                    testID="openings-training-rec"
                  >
                    <View style={[styles.recAccent, { backgroundColor: accent }]} />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={{
                          color: colors.foreground,
                          fontFamily: DesignTokens.typography.weightSemiBold,
                        }}
                      >
                        {rec.displayName}
                      </Text>
                      {rec.subtitle ? (
                        <Text style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 2 }}>
                          {rec.subtitle}
                        </Text>
                      ) : null}
                      <Text style={{ color: accent, fontSize: 12, marginTop: 4 }}>
                        {reasonLabel(rec.reason.code, rec.reason.days, rec.reason.errorCount)}
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
                  </Pressable>
                );
              })}
              {!programme?.recommendations.length ? (
                <Text style={{ color: colors.mutedForeground }}>
                  {t('openings.trainNoRecommendations')}
                </Text>
              ) : null}
            </View>

            {/* Schedule — compact 7-day counts */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainScheduleTitle')}
            </Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t('openings.trainScheduleLegend')}
            </Text>
            {overdueToday > 0 ? (
              <Text
                style={{ color: colors.primary, marginBottom: 8, fontSize: 13 }}
                testID="openings-training-overdue"
              >
                {t('openings.trainScheduleOverdue', { count: overdueToday })}
              </Text>
            ) : null}
            <View
              style={[styles.scheduleRow, { borderColor: colors.border }]}
              testID="openings-training-schedule"
            >
              {(programme?.schedule ?? []).map((day, idx) => {
                const isToday = day.offset === 0;
                return (
                  <View key={day.dayKey} style={styles.scheduleCol}>
                    <Text
                      style={{
                        color: isToday ? colors.primary : colors.mutedForeground,
                        fontSize: 11,
                        fontFamily: DesignTokens.typography.weightSemiBold,
                      }}
                    >
                      {DAY_LABELS_FR[idx] ?? day.dayKey.slice(5)}
                    </Text>
                    <Text
                      style={{
                        color: isToday ? colors.primary : colors.foreground,
                        fontSize: isToday ? 18 : 15,
                        fontFamily: DesignTokens.typography.weightBold,
                        marginTop: 6,
                      }}
                    >
                      {day.count}
                    </Text>
                  </View>
                );
              })}
            </View>

            {/* Learning */}
            <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 28 }]}>
              {t('openings.trainLearningTitle')}
            </Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t('openings.trainLearningBody')}
            </Text>
            <View style={styles.learnLinks}>
              <Pressable
                onPress={() => router.push('/openings/learn' as Href)}
                testID="openings-training-learn-link"
              >
                <Text
                  style={{
                    color: colors.masteryLearning ?? colors.primary,
                    fontFamily: DesignTokens.typography.weightSemiBold,
                  }}
                >
                  {t('openings.trainLearningCta')}
                </Text>
              </Pressable>
              <Pressable onPress={() => router.push('/openings/manage' as Href)}>
                <Text style={{ color: colors.primary }}>{t('openings.manageTitle')}</Text>
              </Pressable>
            </View>
            {(programme?.learning ?? []).slice(0, 4).map((s) => (
              <Pressable
                key={`${s.kind}:${s.folderId}:${s.fileId}:${s.pathId ?? ''}`}
                onPress={() => openLearningSuggestion(s)}
                style={[styles.learnRow, { borderColor: colors.border }]}
                testID="openings-training-learn-suggestion"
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
              <Pressable
                onPress={() =>
                  router.push(
                    (scope.folderId
                      ? `/openings/folder-sheet?folderId=${encodeURIComponent(scope.folderId)}`
                      : '/openings/manage') as Href,
                  )
                }
              >
                <Text style={{ color: colors.primary }}>{t('openings.trainOpenSheet')}</Text>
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
  scopeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  scopeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: DesignTokens.radius.control,
    borderWidth: 1,
  },
  folderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: DesignTokens.radius.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  folderList: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    marginBottom: 12,
    maxHeight: 220,
    overflow: 'hidden',
  },
  folderRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  programmeCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingVertical: 10,
  },
  statNum: { fontSize: 22, fontFamily: DesignTokens.typography.weightBold },
  statLabel: { fontSize: 14 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    paddingVertical: 14,
    minHeight: 48,
  },
  secondaryFullBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 14,
    minHeight: 48,
  },
  freeNote: { textAlign: 'center', fontSize: 12, marginTop: 10 },
  recRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
    minHeight: 44,
  },
  recAccent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
  },
  scheduleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  scheduleCol: { alignItems: 'center', flex: 1 },
  learnLinks: { flexDirection: 'row', gap: 16, marginBottom: 8, marginTop: 4 },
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
