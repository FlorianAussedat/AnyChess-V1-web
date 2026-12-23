import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { AppButton } from '@/components/ui/AppButton';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { confirmAction } from '@/lib/openings/confirmAction';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { DesignTokens } from '@/constants/designTokens';
import {
  PIECE_COUNT_BANDS,
  PUZZLE_RATING_BANDS,
  puzzleStreakStore,
  type PuzzleStreakState,
  emptyStreakState,
} from '@/lib/puzzles';
import { formatStreakBandLabel } from '@/lib/puzzles/streakBand';

function ratingLabel(id: string): string {
  return PUZZLE_RATING_BANDS.find((b) => b.id === id)?.label ?? id;
}

function pieceLabel(id: string): string {
  return PIECE_COUNT_BANDS.find((b) => b.id === id)?.label ?? id;
}

export default function PuzzleRecordsScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { top: topPad, bottom: bottomPad } = useAppSafeInsets();
  const [snapshot, setSnapshot] = useState<PuzzleStreakState>(emptyStreakState());
  const [persistError, setPersistError] = useState<string | null>(null);

  const load = useCallback(() => {
    puzzleStreakStore
      .getSnapshot()
      .then((next) => {
        setSnapshot(next);
        setPersistError(null);
      })
      .catch(() => setPersistError(t('puzzle.persistFailed')));
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const bandIds = Object.keys(snapshot.bestByBand)
    .filter((id) => (snapshot.bestByBand[id] ?? 0) > 0)
    .sort((a, b) => (snapshot.bestByBand[b] ?? 0) - (snapshot.bestByBand[a] ?? 0));

  const resetAll = () =>
    confirmAction(
      t('records.resetTitle'),
      t('records.tacticsResetBody'),
      () => {
        void puzzleStreakStore.resetAll().then(load).catch(() => setPersistError(t('puzzle.persistFailed')));
      },
      { destructive: true, confirmLabel: t('common.reset') },
    );

  return (
    <ScrollView
      contentContainerStyle={[
        styles.page,
        {
          backgroundColor: colors.background,
          paddingTop: topPad + DesignTokens.spacing.md,
          paddingBottom: bottomPad + DesignTokens.spacing.xl,
        },
      ]}
    >
      <ScreenHeader title={t('records.title')} />
      <Text style={{ color: colors.mutedForeground, fontFamily: 'Inter_400Regular' }}>
        {t('records.puzzleSubtitle')}
      </Text>

      {!!persistError && (
        <Text style={{ color: colors.destructive, fontFamily: 'Inter_500Medium' }}>
          {persistError}
        </Text>
      )}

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
            <Text style={{ color: colors.foreground, fontFamily: 'Inter_700Bold' }}>
              {snapshot.bestByBand[bandId] ?? 0}
            </Text>
          </View>
        ))
      )}

      <AppButton
        label={t('profil.resetRecords')}
        variant="destructive"
        onPress={resetAll}
        testID="reset-puzzle-records"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {
    flexGrow: 1,
    paddingHorizontal: DesignTokens.spacing.xl,
    gap: DesignTokens.spacing.md,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: DesignTokens.spacing.md,
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    gap: DesignTokens.spacing.sm,
  },
});
