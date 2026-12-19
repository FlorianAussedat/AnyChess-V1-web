/**
 * Lot 13C ter — Réviser le répertoire: Intelligent · Manuel · Aléatoire.
 * Frequent-errors remains an engine input for Intelligent; not a separate strategy tile.
 */
import { EclipseMenuTile } from '@/components/openings/eclipse/EclipseMenuTile';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  revisionPlanMessageKey,
  type OpeningRevisionSelectionStrategyId,
  type OpeningSelectionReason,
  type OpeningSessionPlan,
  OPENING_SESSION_LENGTH_OPTIONS,
} from '@/lib/openingRevision';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { EclipseButton } from '@/components/openings/eclipse';
import { sideLabel } from '@/components/RepertoireSidePicker';
import { preferencesStore } from '@/lib/preferences';
import { getStrengthBand } from '@/lib/difficulty/StockfishStrengthBands';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

const UI_STRATEGIES: OpeningRevisionSelectionStrategyId[] = [
  'intelligent',
  'manual',
  'random',
];

const SESSION_LENGTHS = OPENING_SESSION_LENGTH_OPTIONS.filter(
  (n): n is 5 | 10 | 20 => n === 5 || n === 10 || n === 20,
);

function reasonLabelKey(
  reason: OpeningSelectionReason,
):
  | 'openings.reviewReasonDue'
  | 'openings.reviewReasonConsolidate'
  | 'openings.reviewReasonFrequent'
  | 'openings.reviewReasonNew'
  | 'openings.reviewReasonManual'
  | 'openings.reviewReasonRandom'
  | null {
  switch (reason) {
    case 'due':
    case 'overdue':
    case 'near-due':
      return 'openings.reviewReasonDue';
    case 'fragile':
      return 'openings.reviewReasonConsolidate';
    case 'frequent-errors':
    case 'recent-reveal':
      return 'openings.reviewReasonFrequent';
    case 'new-line':
      return 'openings.reviewReasonNew';
    case 'manual':
      return 'openings.reviewReasonManual';
    case 'random':
      return 'openings.reviewReasonRandom';
    default:
      return null;
  }
}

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
  const [strategy, setStrategy] =
    useState<OpeningRevisionSelectionStrategyId>('intelligent');
  const [sessionLength, setSessionLength] = useState<5 | 10 | 20>(10);
  const [manualKeys, setManualKeys] = useState<string[]>([]);
  const [planning, setPlanning] = useState(false);
  const [preview, setPreview] = useState<OpeningSessionPlan | null>(null);
  const [planNote, setPlanNote] = useState<string | null>(null);
  const [linesExpanded, setLinesExpanded] = useState(true);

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
  const manualEmpty = strategy === 'manual' && manualKeys.length === 0;
  const startDisabled = planning || !canTrain || manualEmpty;

  const refreshPreview = useCallback(async () => {
    if (!activationReady || entries.length === 0) {
      setPreview(null);
      return;
    }
    if (strategy === 'manual' && manualKeys.length === 0) {
      setPreview(null);
      setPlanNote(t('openings.reviewSelectAtLeastOne'));
      return;
    }
    setPlanning(true);
    try {
      const plan = await planOpeningRevisionSession({
        folders,
        files,
        strategy,
        exerciseMode: 'play',
        count: sessionLength,
        manualKeys: strategy === 'manual' ? manualKeys : undefined,
      });
      setPreview(plan);
      const messageKey = revisionPlanMessageKey(plan);
      if (messageKey === 'openings.revisionPlanReady') {
        setPlanNote(
          t('openings.revisionPlanReady', {
            count: plan.items.length,
            available: plan.availableCount,
          }),
        );
      } else if (messageKey === 'openings.revisionManualEmpty') {
        setPlanNote(t('openings.reviewSelectAtLeastOne'));
      } else {
        setPlanNote(t(messageKey));
      }
    } finally {
      setPlanning(false);
    }
  }, [
    activationReady,
    entries.length,
    files,
    folders,
    manualKeys,
    sessionLength,
    strategy,
    t,
  ]);

  useEffect(() => {
    void refreshPreview();
  }, [refreshPreview]);

  const strategyLabel = useCallback(
    (id: OpeningRevisionSelectionStrategyId) => {
      switch (id) {
        case 'random':
          return t('openings.strategyRandom');
        case 'intelligent':
          return t('openings.strategyIntelligentShort');
        case 'manual':
          return t('openings.strategyManualShort');
        default:
          return id;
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
        case 'manual':
          return t('openings.strategyDescManual');
        default:
          return id;
      }
    },
    [t],
  );

  const ensurePlan = useCallback(
    async (exerciseMode: 'play' | 'recite-line') => {
      if (strategy === 'manual' && manualKeys.length === 0) {
        setPlanNote(t('openings.reviewSelectAtLeastOne'));
        return null;
      }
      setPlanning(true);
      try {
        const plan = await planOpeningRevisionSession({
          folders,
          files,
          strategy,
          exerciseMode,
          count: sessionLength,
          manualKeys: strategy === 'manual' ? manualKeys : undefined,
        });
        if (strategy === 'manual' && plan.items.length === 0) {
          setPlanNote(t('openings.reviewSelectAtLeastOne'));
          return null;
        }
        setPreview(plan);
        return plan;
      } finally {
        setPlanning(false);
      }
    },
    [files, folders, manualKeys, sessionLength, strategy, t],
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
    const plan = await ensurePlan('play');
    if (!plan || plan.items.length === 0) return;
    launchPick('play');
  }, [ensurePlan, launchPick]);

  const startContinue = useCallback(async () => {
    const plan = await ensurePlan('recite-line');
    if (!plan || plan.items.length === 0) return;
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

  const previewItems = preview?.items ?? [];
  const previewVisible = linesExpanded ? previewItems : previewItems.slice(0, 5);
  const hiddenCount = Math.max(0, previewItems.length - previewVisible.length);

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
      testID="openings-review-root"
    >
      <ScreenHeader
        title={t('openings.hubReviewCta')}
        subtitle={t('openings.hubReviewModes')}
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
            <View style={styles.chipRow} accessibilityRole="radiogroup" testID="review-strategies">
              {UI_STRATEGIES.map((id) => {
                const selected = strategy === id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => setStrategy(id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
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
                          color: selected
                            ? colors.primaryForeground
                            : colors.foreground,
                        },
                      ]}
                    >
                      {strategyLabel(id)}
                    </Text>
                    <Text testID={`review-strategy-desc-${id}`}>
                      {strategyDescription(id)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {strategy !== 'manual' ? (
            <View style={styles.lengthRow} testID="review-session-length">
              {SESSION_LENGTHS.map((n) => {
                const selected = sessionLength === n;
                return (
                  <Pressable
                    key={n}
                    onPress={() => setSessionLength(n)}
                    style={[
                      styles.lengthChip,
                      {
                        borderColor: selected ? colors.primary : colors.border,
                        backgroundColor: selected ? colors.secondary : colors.card,
                      },
                    ]}
                    testID={`review-length-${n}`}
                  >
                    <Text
                      style={{
                        color: selected ? colors.primary : colors.foreground,
                        fontFamily: EclipseFocusTokens.typography.weightSemiBold,
                        fontSize: 13,
                      }}
                    >
                      {t('openings.sessionLengthN', { count: n })}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {planNote ? (
            <Text
              style={[styles.planNote, { color: colors.mutedForeground }]}
              testID="review-plan-note"
            >
              {planNote}
            </Text>
          ) : null}

          {canTrain ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <EclipseMenuTile
                title={t('openings.trainModePlay')}
                iconName="grid-outline"
                disabled={startDisabled}
                onPress={() => void startPlay()}
                testID="review-play-btn"
              />
              <EclipseMenuTile
                title={t('openings.trainModeRecite')}
                iconName="mic-outline"
                disabled={startDisabled}
                onPress={() => void startContinue()}
                testID="review-continue-btn"
              />
            </View>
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

          {manualEmpty ? (
            <Text
              style={{ color: colors.destructive, fontSize: 13 }}
              testID="review-manual-empty"
            >
              {t('openings.reviewSelectAtLeastOne')}
            </Text>
          ) : null}

          <Pressable
            onPress={() => setLinesExpanded((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: linesExpanded }}
            style={({ pressed }) => [
              styles.disclosure,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
            testID="review-lines-toggle"
          >
            <Text testID="review-pool-summary" style={[styles.disclosureText, { color: colors.foreground }]}>
              {t('openings.reviewLinesToWork')}
              {previewItems.length > 0
                ? ` · ${previewItems.length}`
                : ` · ${lineCount}`}
            </Text>
            <Ionicons
              name={linesExpanded ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={colors.mutedForeground}
            />
          </Pressable>

          {linesExpanded ? (
            <View style={styles.poolList} testID="review-pool-list">
              {strategy === 'manual' ? (
                <>
                  <Text style={[styles.listTitle, { color: colors.mutedForeground }]}>
                    {t('openings.manualSelectHint')}
                  </Text>
                  {entries.map((entry) => {
                    const pathKeys = entry.paths.map((p) => `${entry.file.id}:${p.id}`);
                    const selected = pathKeys.every((k) => manualKeys.includes(k));
                    return (
                      <Pressable
                        key={entry.file.id}
                        onPress={() =>
                          toggleManualFile(
                            entry.file.id,
                            entry.paths.map((p) => p.id),
                          )
                        }
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: selected }}
                        style={({ pressed }) => [
                          styles.pgnRow,
                          {
                            borderBottomColor: colors.border,
                            opacity: pressed ? 0.85 : 1,
                            backgroundColor: selected
                              ? colors.secondary
                              : 'transparent',
                            borderLeftWidth: selected ? 3 : 0,
                            borderLeftColor: colors.primary,
                            paddingLeft: selected ? 9 : 0,
                          },
                        ]}
                        testID={`review-pool-file-${entry.file.id}`}
                      >
                        <Text style={[styles.pgnName, { color: colors.foreground }]}>
                          {pgnFileDisplayName(entry.file)}
                        </Text>
                        <Text style={[styles.pgnMeta, { color: colors.mutedForeground }]}>
                          {entry.folder.name}
                          {' · '}
                          {sideLabel(entry.side)}
                          {' · '}
                          {t('openings.linesShort', { count: entry.paths.length })}
                        </Text>
                      </Pressable>
                    );
                  })}
                </>
              ) : previewVisible.length === 0 ? (
                <Text style={[styles.empty, { color: colors.mutedForeground }]}>
                  {t('openings.noActivatedLinesBody')}
                </Text>
              ) : (
                <>
                  {previewVisible.map((item) => {
                    const reasonKey = reasonLabelKey(item.reason);
                    return (
                      <View
                        key={`${item.candidate.fileId}:${item.candidate.pathId}`}
                        style={[styles.pgnRow, { borderBottomColor: colors.border }]}
                        testID={`review-planned-${item.candidate.pathId}`}
                      >
                        <Text style={[styles.pgnName, { color: colors.foreground }]}>
                          {item.candidate.displayName}
                        </Text>
                        {reasonKey ? (
                          <Text
                            style={[styles.pgnMeta, { color: colors.primary }]}
                          >
                            {t(reasonKey)}
                          </Text>
                        ) : null}
                      </View>
                    );
                  })}
                  {hiddenCount > 0 ? (
                    <Pressable
                      onPress={() => setLinesExpanded(true)}
                      testID="review-lines-show-all"
                    >
                      <Text style={{ color: colors.primary, paddingVertical: 8 }}>
                        {t('openings.reviewShowAllLines', { count: previewItems.length })}
                      </Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          ) : null}
        </ScrollView>
      )}

      {access.canManage ? (
        <Pressable
          onPress={() => router.push('/openings/manage' as Href)}
          style={({ pressed }) => [styles.manageLink, { opacity: pressed ? 0.7 : 1 }]}
          testID="review-manage-link"
        >
          <Text style={[styles.manageLabel, { color: colors.primary }]}>
            {t('openings.hubMyRepertoire')}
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
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: EclipseFocusTokens.spacing.sm },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.control,
    flexBasis: '30%',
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
  lengthRow: { flexDirection: 'row', gap: 8 },
  lengthChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: EclipseFocusTokens.radius.control,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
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
