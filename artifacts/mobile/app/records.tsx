import { GeneralMenu } from '@/components/navigation/GeneralMenu';
/**
 * Centralized Records hub — selector over real persisted record stores only.
 */
import React, { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { openingStatsStore } from '@/lib/openingStats';
import { buildOpeningTrainingRecords, type OpeningTrainingRecordsModel } from '@/lib/records/openingTrainingRecords';
import { confirmAction } from '@/lib/openings/confirmAction';
import { DesignTokens } from '@/constants/designTokens';
import { ScreenHeader } from '@/components/ScreenHeader';
import { OptionChip } from '@/components/ui/OptionChip';
import { AppButton } from '@/components/ui/AppButton';
import {
  PIECE_COUNT_BANDS,
  PUZZLE_RATING_BANDS,
  emptyStreakState,
  type PuzzleStreakState,
} from '@/lib/puzzles';
import { formatStreakBandLabel } from '@/lib/puzzles/streakBand';
import {
  RECORDS_CATEGORIES,
  type RecordsCategoryId,
  type BlindMemoryRecords,
  type OpeningQuizRecords,
  loadMoveNamingBest,
  loadPlayMoveBest,
  loadTacticsRecords,
  loadBlindMemoryRecords,
  loadOpeningQuizRecords,
  resetMoveNamingRecords,
  resetPlayMoveRecords,
  resetTacticsRecords,
  resetBlindMemoryRecords,
  resetOpeningQuizRecords,
} from '@/lib/records/AnyChessRecords';
import {
  ANYCHESS_DIFFICULTIES,
  type AnyChessDifficultyId,
} from '@/lib/difficulty/anyChessDifficulty';
import type { MessageKey } from '@/lib/i18n';

const OPENING_DIFFICULTY_LABEL: Record<AnyChessDifficultyId, MessageKey> = {
  debutant: 'difficulty.debutant',
  confirme: 'difficulty.confirme',
  expert: 'difficulty.expert',
  grandMaitre: 'difficulty.grandMaitre',
};

function ratingLabel(id: string): string {
  return PUZZLE_RATING_BANDS.find((b) => b.id === id)?.label ?? id;
}

function pieceLabel(id: string): string {
  return PIECE_COUNT_BANDS.find((b) => b.id === id)?.label ?? id;
}

export default function RecordsHubScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();

  const [category, setCategory] = useState<RecordsCategoryId>('tactics');
  const [tactics, setTactics] = useState<PuzzleStreakState>(emptyStreakState());
  const [moveNamingBest, setMoveNamingBest] = useState(0);
  const [playMoveBest, setPlayMoveBest] = useState(0);
  const [blindRecords, setBlindRecords] = useState<BlindMemoryRecords>({
    listenReconstruct: 0,
    watchRecite: 0,
  });
  const [openingQuizRecords, setOpeningQuizRecords] = useState<OpeningQuizRecords>({
    bestByDifficulty: {
      debutant: 0,
      confirme: 0,
      expert: 0,
      grandMaitre: 0,
    },
  });

  const reload = useCallback(async () => {
    const [tacticsSnap, mn, pm, br, oq] = await Promise.all([
      loadTacticsRecords(),
      loadMoveNamingBest(),
      loadPlayMoveBest(),
      loadBlindMemoryRecords(),
      loadOpeningQuizRecords(),
    ]);
    setTactics(tacticsSnap);
    setMoveNamingBest(mn);
    setPlayMoveBest(pm);
    setBlindRecords(br);
    setOpeningQuizRecords(oq);
  }, []);

  useFocusEffect(
    useCallback(() => {
      reload().catch(() => {});
    }, [reload]),
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={[
        styles.page,
        {
          paddingTop: topPad + DesignTokens.spacing.xl,
          paddingBottom: bottomPad + DesignTokens.spacing.xl,
        },
      ]}
      testID="records-screen"
    >
      <ScreenHeader
        trailing={<GeneralMenu />}
        title={t('records.title')}
        subtitle={t('records.subtitle')}
        backTestID="records-back"
      />

      <View style={styles.selector} testID="records-category-selector">
        {RECORDS_CATEGORIES.map((cat) => (
          <View key={cat.id} testID={`records-cat-${cat.id}`}>
            <OptionChip
              label={t(cat.labelKey)}
              active={category === cat.id}
              onPress={() => setCategory(cat.id)}
            />
          </View>
        ))}
      </View>

      <Text style={[styles.catDesc, { color: colors.mutedForeground }]}>
        {(() => {
          const key = RECORDS_CATEGORIES.find((c) => c.id === category)?.descriptionKey;
          return key ? t(key) : '';
        })()}
      </Text>

      {category === 'tactics' ? (
        <TacticsRecordsPanel snapshot={tactics} onReload={reload} colors={colors} />
      ) : category === 'play-move' ? (
        <Session60RecordsPanel
          label={t('records.cat.play')}
          best={playMoveBest}
          onReset={() => resetPlayMoveRecords().then(reload)}
          resetTestID="reset-hub-play-move-records"
          colors={colors}
        />
      ) : category === 'memorisation' ? (
        <MemorisationRecordsPanel
          records={blindRecords}
          onReset={() => resetBlindMemoryRecords().then(reload)}
          colors={colors}
        />
      ) : category === 'opening-quiz' ? (
        <OpeningQuizRecordsPanel
          records={openingQuizRecords}
          onReset={() => resetOpeningQuizRecords().then(reload)}
          colors={colors}
        />
      ) : category === 'opening-training' ? (
        <OpeningTrainingRecordsPanel />
      ) : (
        <Session60RecordsPanel
          label={t('records.cat.naming')}
          best={moveNamingBest}
          onReset={() => resetMoveNamingRecords().then(reload)}
          resetTestID="reset-hub-move-naming-records"
          colors={colors}
        />
      )}
    </ScrollView>
  );
}

function OpeningTrainingRecordsPanel() {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const [records, setRecords] = useState<OpeningTrainingRecordsModel | null>(null);
  const [selected, setSelected] = useState<keyof OpeningTrainingRecordsModel>('play');

  useFocusEffect(useCallback(() => {
    let active = true;
    void openingStatsStore.loadAll().then(({ sessions }) => {
      if (active) setRecords(buildOpeningTrainingRecords(sessions));
    }).catch(() => {});
    return () => { active = false; };
  }, []));

  const modes = (['play', 'recite', 'ambiguous'] as const)
    .filter((mode) => records && records[mode].sessionCount > 0);
  const mode = modes.includes(selected) ? selected : modes[0];
  const bucket = records && mode ? records[mode] : null;

  return (
    <View style={styles.panel} testID="records-opening-training-panel">
      {records && !bucket ? <Text style={{ color: colors.mutedForeground }}>{t('records.empty')}</Text> : null}
      {records && bucket ? (
        <>
          <View style={styles.selector}>
            {modes.map((item) => (
              <OptionChip
                key={item}
                label={t(records[item].labelKey)}
                active={mode === item}
                onPress={() => setSelected(item)}
                testID={`records-opening-mode-${item}`}
              />
            ))}
          </View>
          <View style={[styles.openingSummary, { borderColor: colors.border }]} testID={`records-opening-${bucket.mode}`}>
            <OpeningRecordValue label={t('records.opening.sessionCount')} value={bucket.sessionCount} />
            {bucket.bestFirstTryRatePercent != null ? (
              <OpeningRecordValue label={t('records.opening.bestFirstTry')} value={`${bucket.bestFirstTryRatePercent} %`} />
            ) : null}
            {bucket.mode !== 'ambiguous' ? (
              <OpeningRecordValue label={t('records.opening.perfectStreak')} value={bucket.bestPerfectStreak} />
            ) : null}
          </View>
        </>
      ) : null}
      <AppButton
        variant="secondary"
        label={t('openings.statsTitle')}
        onPress={() => router.push('/openings/stats?from=records' as Href)}
        testID="records-open-opening-stats"
      />
    </View>
  );
}

function OpeningRecordValue({ label, value }: { label: string; value: string | number }) {
  const colors = useColors();
  return (
    <View style={styles.openingMetric}>
      <Text style={{ color: colors.mutedForeground, flex: 1 }}>{label}</Text>
      <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightBold, fontSize: 18 }}>{value}</Text>
    </View>
  );
}

function OpeningQuizRecordsPanel({
  records,
  onReset,
  colors,
}: {
  records: OpeningQuizRecords;
  onReset: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useTranslation();
  const resetAll = () =>
    confirmAction(
      t('records.resetTitle'),
      t('records.openingQuizResetBody'),
      onReset,
      { destructive: true, confirmLabel: t('common.reset') },
    );

  const hasAny = ANYCHESS_DIFFICULTIES.some(
    (id) => (records.bestByDifficulty[id] ?? 0) > 0,
  );

  return (
    <View style={styles.panel}>
      {!hasAny ? (
        <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }}>
          {t('records.emptyOpeningQuiz')}
        </Text>
      ) : (
        ANYCHESS_DIFFICULTIES.map((id) => (
          <View
            key={id}
            style={[styles.row, { borderColor: colors.border, backgroundColor: colors.card }]}
            testID={`records-opening-quiz-${id}`}
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium', flex: 1 }}>
              {t(OPENING_DIFFICULTY_LABEL[id])}
            </Text>
            <Text style={{ color: colors.primary, fontFamily: 'Inter_700Bold', fontSize: 20 }}>
              {records.bestByDifficulty[id] ?? 0}/10
            </Text>
          </View>
        ))
      )}
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 12 }}>
        {t('records.openingQuizHint')}
      </Text>
      <Pressable onPress={resetAll} style={styles.resetBtn} testID="reset-hub-opening-quiz-records">
        <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: 'Inter_400Regular' }}>
          {t('common.reset')}
        </Text>
      </Pressable>
    </View>
  );
}

function MemorisationRecordsPanel({
  records,
  onReset,
  colors,
}: {
  records: BlindMemoryRecords;
  onReset: () => void;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useTranslation();
  const resetAll = () =>
    confirmAction(
      t('records.resetTitle'),
      t('records.blindResetBody'),
      onReset,
      { destructive: true, confirmLabel: t('common.reset') },
    );

  const rows: { label: string; value: number; testID: string }[] = [
    {
      label: t('blind.listenReconstruct'),
      value: records.listenReconstruct,
      testID: 'records-blind-listen',
    },
    {
      label: t('blind.watchRecite'),
      value: records.watchRecite,
      testID: 'records-blind-watch',
    },
  ];

  return (
    <View style={styles.panel}>
      {rows.map((row) => (
        <View
          key={row.testID}
          style={[styles.row, { borderColor: colors.border, backgroundColor: colors.card }]}
          testID={row.testID}
        >
          <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium', flex: 1 }}>
            {row.label}
          </Text>
          <Text style={{ color: colors.primary, fontFamily: 'Inter_700Bold', fontSize: 20 }}>
            {row.value}
          </Text>
        </View>
      ))}
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_400Regular', fontSize: 12 }}>
        {t('records.blindHint')}
      </Text>
      <Pressable onPress={resetAll} style={styles.resetBtn} testID="reset-hub-blind-records">
        <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: 'Inter_400Regular' }}>
          {t('common.reset')}
        </Text>
      </Pressable>
    </View>
  );
}

function TacticsRecordsPanel({
  snapshot,
  onReload,
  colors,
}: {
  snapshot: PuzzleStreakState;
  onReload: () => Promise<void>;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useTranslation();
  const bandIds = Object.keys(snapshot.bestByBand)
    .filter((id) => (snapshot.bestByBand[id] ?? 0) > 0)
    .sort((a, b) => (snapshot.bestByBand[b] ?? 0) - (snapshot.bestByBand[a] ?? 0));

  const resetAll = () =>
    confirmAction(
      t('records.resetTitle'),
      t('records.tacticsResetBody'),
      () => { void resetTacticsRecords().then(onReload); },
      { destructive: true, confirmLabel: t('common.reset') },
    );

  return (
    <View style={styles.panel}>
      {bandIds.length === 0 ? (
        <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }}>
          {t('records.emptyTactics')}
        </Text>
      ) : (
        bandIds.map((bandId) => (
          <View
            key={bandId}
            style={[styles.row, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium', flex: 1 }}>
              {formatStreakBandLabel(bandId, ratingLabel, pieceLabel)}
            </Text>
            <Text style={{ color: colors.primary, fontFamily: 'Inter_700Bold' }}>
              {snapshot.bestByBand[bandId] ?? 0}
            </Text>
          </View>
        ))
      )}
      <Pressable onPress={resetAll} style={styles.resetBtn} testID="reset-hub-tactics-records">
        <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: 'Inter_400Regular' }}>
          {t('records.resetTactics')}
        </Text>
      </Pressable>
    </View>
  );
}

function Session60RecordsPanel({
  label,
  best,
  onReset,
  resetTestID,
  colors,
}: {
  label: string;
  best: number;
  onReset: () => void;
  resetTestID: string;
  colors: ReturnType<typeof useColors>;
}) {
  const { t } = useTranslation();
  const resetAll = () =>
    confirmAction(
      t('records.sessionResetTitle'),
      t('records.sessionResetBody', { label }),
      onReset,
      { destructive: true, confirmLabel: t('common.reset') },
    );

  return (
    <View style={styles.panel}>
      <View style={[styles.row, { borderColor: colors.border, backgroundColor: colors.card }]}>
        <Text style={{ color: colors.foreground, fontFamily: 'Inter_500Medium', flex: 1 }}>
          {t('records.best60')}
        </Text>
        <Text style={{ color: colors.primary, fontFamily: 'Inter_700Bold', fontSize: 22 }}>
          {best}
        </Text>
      </View>
      <Pressable onPress={resetAll} style={styles.resetBtn} testID={resetTestID}>
        <Text style={{ color: colors.mutedForeground, fontSize: 13, fontFamily: 'Inter_400Regular' }}>
          {t('common.reset')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  openingSummary: { borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: DesignTokens.spacing.sm },
  openingMetric: { flexDirection: 'row', alignItems: 'center', gap: DesignTokens.spacing.md, minHeight: DesignTokens.minTouchTarget },
  page: {
    flexGrow: 1,
    paddingHorizontal: DesignTokens.spacing.screenX,
    gap: DesignTokens.spacing.md,
  },
  selector: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catDesc: {
    fontSize: DesignTokens.typography.caption,
    fontFamily: 'Inter_400Regular',
    marginBottom: 4,
  },
  panel: { gap: 10 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 13,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    gap: 10,
  },
  resetBtn: {
    marginTop: 8,
    padding: 12,
    alignItems: 'center',
    opacity: 0.85,
  },
});
