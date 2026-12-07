import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import {
  applyReviewPick,
  countReviewLines,
  listReviewPoolEntries,
  openingReviewLineActivationStore,
  pgnFileDisplayName,
  sideToPlayerColor,
} from '@/lib/repertoire';
import {
  planOpeningRevisionSession,
  resolveNextReviewPick,
  reconstructAdaptiveMastery,
  pickRepresentativeFileMastery,
  revisionPlanMessageKey,
  type OpeningRevisionSelectionStrategyId,
  type OpeningAdaptiveMasteryState,
  OPENING_SESSION_LENGTH_FREE,
} from '@/lib/openingRevision';
import { openingStatsStore } from '@/lib/openingStats';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { EclipseButton, EclipseSectionHeader } from '@/components/openings/eclipse';
import { sideLabel } from '@/components/RepertoireSidePicker';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

const STRATEGIES: OpeningRevisionSelectionStrategyId[] = [
  'intelligent',
  'random',
  'frequent-errors',
  'manual',
];

export default function OpeningsReviewScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const {
    ready,
    folders,
    getAllFiles,
    activationReady,
    activationError,
    activationTick,
  } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const [poolOpen, setPoolOpen] = useState(false);
  const [strategy, setStrategy] = useState<OpeningRevisionSelectionStrategyId>('intelligent');
  const [manualKeys, setManualKeys] = useState<string[]>([]);
  const [planning, setPlanning] = useState(false);
  const [planNote, setPlanNote] = useState<string | null>(null);
  const [masteryByFile, setMasteryByFile] = useState<
    Record<string, OpeningAdaptiveMasteryState | null>
  >({});

  const files = useMemo(() => getAllFiles(), [getAllFiles, ready, activationTick]);
  const entries = useMemo(
    () =>
      activationReady
        ? listReviewPoolEntries(folders, files, {
            activation: openingReviewLineActivationStore.getSnapshot(),
          })
        : [],
    [folders, files, activationReady, activationTick],
  );
  const lineCount = countReviewLines(entries);
  const canTrain = activationReady && entries.length > 0;

  const loadPoolMastery = useCallback(async () => {
    try {
      const { sessions, events } = await openingStatsStore.loadAll();
      // Post-#173 Review launches persist as play / recite-line — pool mastery
      // must read those modes (legacy `review` rows remain for old history).
      const reconstructed = reconstructAdaptiveMastery({
        sessions,
        events,
        modes: ['play', 'recite-line', 'review'],
      });
      const states = [...reconstructed.values()];
      const next: Record<string, OpeningAdaptiveMasteryState | null> = {};
      for (const entry of entries) {
        next[entry.file.id] =
          pickRepresentativeFileMastery(states, entry.file.id, 'play') ??
          pickRepresentativeFileMastery(states, entry.file.id, 'recite-line') ??
          pickRepresentativeFileMastery(states, entry.file.id, 'review');
      }
      setMasteryByFile(next);
    } catch {
      setMasteryByFile({});
    }
  }, [entries]);

  const strategyLabel = useCallback(
    (id: OpeningRevisionSelectionStrategyId) => {
      switch (id) {
        case 'random':
          return t('openings.strategyRandom');
        case 'intelligent':
          return t('openings.strategyIntelligent');
        case 'frequent-errors':
          return t('openings.strategyFrequentErrors');
        case 'manual':
          return t('openings.strategyManual');
      }
    },
    [t],
  );

  const strategyDescription = useCallback(
    (id: OpeningRevisionSelectionStrategyId) => {
      switch (id) {
        case 'random':
          return t('openings.strategyDescRandom');
        case 'intelligent':
          return t('openings.strategyDescIntelligent');
        case 'frequent-errors':
          return t('openings.strategyDescFrequentErrors');
        case 'manual':
          return t('openings.strategyDescManual');
      }
    },
    [t],
  );

  const masteryStatusLabel = useCallback(
    (status: OpeningAdaptiveMasteryState['status']) => {
      switch (status) {
        case 'new':
          return t('openings.masteryStatusNew');
        case 'fragile':
          return t('openings.masteryStatusFragile');
        case 'learning':
          return t('openings.masteryStatusLearning');
        case 'mastered':
          return t('openings.masteryStatusMastered');
        case 'due':
          return t('openings.masteryStatusDue');
      }
    },
    [t],
  );

  const masteryMetaForFile = useCallback(
    (fileId: string) => {
      const state = masteryByFile[fileId];
      const mode = t('openings.masteryModeReview');
      if (!state || state.scorePercent == null) {
        return t('openings.masteryUnevaluated', { mode });
      }
      return t('openings.adaptiveMasteryMeta', {
        mode,
        status: masteryStatusLabel(state.status),
        percent: state.scorePercent,
      });
    },
    [masteryByFile, masteryStatusLabel, t],
  );

  const masteryAccent = useCallback(
    (fileId: string) => {
      const status = masteryByFile[fileId]?.status;
      if (status === 'mastered') return colors.masteryAcquired ?? colors.primary;
      if (status === 'due') return colors.primary;
      if (status === 'fragile') return colors.masteryFragile ?? colors.destructive;
      if (status === 'learning') return colors.masteryLearning ?? colors.mutedForeground;
      return colors.masteryNeutral ?? colors.mutedForeground;
    },
    [colors, masteryByFile],
  );

  const ensurePlan = useCallback(
    async (exerciseMode: 'play' | 'recite-line') => {
      setPlanning(true);
      try {
        const plan = await planOpeningRevisionSession({
          folders,
          files,
          strategy,
          // Plan against the same modality that will be persisted (Play / Recite).
          exerciseMode,
          count: OPENING_SESSION_LENGTH_FREE,
          manualKeys: strategy === 'manual' ? manualKeys : undefined,
        });
        const messageKey = revisionPlanMessageKey(plan);
        if (messageKey === 'openings.revisionPlanReady') {
          setPlanNote(
            t('openings.revisionPlanReady', {
              count: plan.items.length,
              available: plan.availableCount,
            }),
          );
        } else {
          setPlanNote(t(messageKey));
        }
        return plan;
      } finally {
        setPlanning(false);
      }
    },
    [files, folders, manualKeys, strategy, t],
  );

  const launchPick = useCallback(
    (mode: 'play' | 'continue') => {
      const pick = resolveNextReviewPick({ folders, files });
      if (!pick) return;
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
    },
    [files, folders, router],
  );

  const startPlay = useCallback(async () => {
    await ensurePlan('play');
    launchPick('play');
  }, [ensurePlan, launchPick]);

  const startContinue = useCallback(async () => {
    await ensurePlan('recite-line');
    launchPick('continue');
  }, [ensurePlan, launchPick]);

  const toggleManualFile = useCallback((fileId: string, pathIds: string[]) => {
    setManualKeys((prev) => {
      const keys = pathIds.map((p) => `${fileId}:${p}`);
      const allSelected = keys.every((k) => prev.includes(k));
      if (allSelected) return prev.filter((k) => !keys.includes(k));
      return [...new Set([...prev, ...keys])];
    });
  }, []);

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
        title={t('openings.review')}
        subtitle={t('openings.hubReviewHint')}
      />

      {!access.ready || !ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          <View style={styles.strategySection}>
            <EclipseSectionHeader title={t('openings.strategyTitle')} />
            <View style={styles.chipRow} accessibilityRole="radiogroup">
              {STRATEGIES.map((id) => {
                const selected = strategy === id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => setStrategy(id)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    style={({ pressed }) => [
                      styles.chip,
                      {
                        borderColor: selected ? colors.primary : colors.border,
                        backgroundColor: selected ? colors.primary : colors.card,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                    testID={`review-strategy-${id}`}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color: selected ? colors.primaryForeground : colors.foreground,
                        },
                      ]}
                    >
                      {strategyLabel(id)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text
              style={[styles.strategyDesc, { color: colors.mutedForeground }]}
              testID="review-strategy-desc"
              accessibilityLabel={strategyDescription(strategy)}
            >
              {strategyDescription(strategy)}
            </Text>
          </View>

          {planNote ? (
            <Text style={[styles.planNote, { color: colors.mutedForeground }]} testID="review-plan-note">
              {planNote}
            </Text>
          ) : null}

          {canTrain ? (
            <>
              <EclipseButton
                label={t('openings.playVsRepertoire')}
                disabled={planning}
                onPress={() => {
                  void startPlay();
                }}
                testID="review-play-btn"
              />
              <EclipseButton
                label={t('openings.continueLine')}
                variant="secondary"
                disabled={planning}
                onPress={() => {
                  void startContinue();
                }}
                testID="review-continue-btn"
              />
            </>
          ) : (
            <View style={styles.emptyBlock} testID="review-no-activated">
              <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
                {t('openings.noActivatedLines')}
              </Text>
              <Text style={[styles.empty, { color: colors.mutedForeground }]}>
                {activationError ?? t('openings.noActivatedLinesBody')}
              </Text>
              <EclipseButton
                label={t('openings.discoverRepertoire')}
                variant="secondary"
                onPress={() => router.push('/openings' as Href)}
                testID="review-discover-repertoire"
              />
              <EclipseButton
                label={t('openings.manageActivations')}
                onPress={() => router.push('/openings/manage' as Href)}
                testID="review-manage-activations"
              />
            </View>
          )}

          <Pressable
            onPress={() => {
              setPoolOpen((open) => {
                const next = !open;
                if (next) void loadPoolMastery();
                return next;
              });
            }}
            accessibilityRole="button"
            accessibilityState={{ expanded: poolOpen }}
            style={({ pressed }) => [
              styles.disclosure,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
            testID="review-pool-summary"
          >
            <Text style={[styles.disclosureText, { color: colors.foreground }]}>
              {t('openings.reviewPoolSummary', {
                files: entries.length,
                lines: lineCount,
              })}
            </Text>
            <Ionicons
              name={poolOpen ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={colors.mutedForeground}
            />
          </Pressable>

          {poolOpen ? (
            <View style={styles.poolList} testID="review-pool-list">
              {entries.length === 0 ? (
                <Text style={[styles.empty, { color: colors.mutedForeground }]}>
                  {t('openings.noActivatedLinesBody')}
                </Text>
              ) : (
                <>
                  <Text style={[styles.listTitle, { color: colors.mutedForeground }]}>
                    {strategy === 'manual'
                      ? t('openings.manualSelectHint')
                      : t('openings.activePgnList')}
                  </Text>
                  {entries.map((entry) => {
                    const pathKeys = entry.paths.map((p) => `${entry.file.id}:${p.id}`);
                    const selected =
                      strategy === 'manual' && pathKeys.every((k) => manualKeys.includes(k));
                    return (
                      <Pressable
                        key={entry.file.id}
                        disabled={strategy !== 'manual'}
                        onPress={() =>
                          toggleManualFile(
                            entry.file.id,
                            entry.paths.map((p) => p.id),
                          )
                        }
                        accessibilityRole={strategy === 'manual' ? 'checkbox' : undefined}
                        accessibilityState={
                          strategy === 'manual' ? { checked: selected } : undefined
                        }
                        style={({ pressed }) => [
                          styles.pgnRow,
                          {
                            borderBottomColor: colors.border,
                            opacity: pressed && strategy === 'manual' ? 0.85 : 1,
                          },
                          selected
                            ? {
                                borderLeftWidth: 3,
                                borderLeftColor: colors.primary,
                                paddingLeft: 9,
                              }
                            : null,
                        ]}
                        testID={`review-pool-file-${entry.file.id}`}
                      >
                        <Text style={[styles.pgnName, { color: colors.foreground }]}>
                          {strategy === 'manual' ? (selected ? '✓ ' : '○ ') : ''}
                          {pgnFileDisplayName(entry.file)}
                        </Text>
                        <Text style={[styles.pgnMeta, { color: colors.mutedForeground }]}>
                          {entry.folder.name}
                          {' · '}
                          {sideLabel(entry.side)}
                          {' · '}
                          {t('openings.linesShort', { count: entry.paths.length })}
                        </Text>
                        <Text
                          style={[styles.pgnMastery, { color: masteryAccent(entry.file.id) }]}
                          accessibilityLabel={masteryMetaForFile(entry.file.id)}
                          testID={`review-pool-mastery-${entry.file.id}`}
                        >
                          {masteryMetaForFile(entry.file.id)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </>
              )}
            </View>
          ) : null}
        </ScrollView>
      )}

      {access.signedIn ? (
        <Pressable
          onPress={() => router.push('/openings/manage' as Href)}
          style={({ pressed }) => [styles.manageLink, { opacity: pressed ? 0.7 : 1 }]}
          testID="review-manage-link"
        >
          <Text style={[styles.manageLabel, { color: colors.primary }]}>
            {t('openings.managePgn')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.screenX,
    gap: EclipseFocusTokens.spacing.md,
  },
  list: { gap: EclipseFocusTokens.spacing.md, paddingBottom: EclipseFocusTokens.spacing.lg },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  strategySection: { gap: EclipseFocusTokens.spacing.sm },
  strategyDesc: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    paddingHorizontal: EclipseFocusTokens.spacing.xs,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: EclipseFocusTokens.spacing.sm },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.control,
    flexBasis: '47%',
    flexGrow: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.md,
    minHeight: EclipseFocusTokens.minTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chipText: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 16,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  planNote: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: EclipseFocusTokens.minTouchTarget,
    marginTop: 4,
  },
  disclosureText: {
    flex: 1,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 20,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  poolList: { gap: 0 },
  emptyBlock: { gap: 10 },
  emptyTitle: {
    fontSize: EclipseFocusTokens.typography.itemTitle,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    lineHeight: 22,
  },
  empty: {
    fontSize: EclipseFocusTokens.typography.body,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    lineHeight: 20,
  },
  listTitle: {
    fontSize: 11,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    letterSpacing: 0.6,
    marginTop: 4,
    marginBottom: 4,
  },
  pgnRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 12,
    minHeight: EclipseFocusTokens.minTouchTarget,
    gap: 2,
    justifyContent: 'center',
  },
  pgnName: {
    fontSize: 14,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  pgnMeta: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  pgnMastery: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    marginTop: 2,
  },
  manageLink: {
    minHeight: EclipseFocusTokens.minTouchTarget,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageLabel: {
    fontSize: EclipseFocusTokens.typography.body,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
});
