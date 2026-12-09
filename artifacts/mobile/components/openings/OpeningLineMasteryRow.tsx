import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';
import type { OpeningLineMasteryView, OpeningRevisionResult } from '@/lib/repertoire';
import type { PedagogicalStateId } from '@/lib/openingPedagogy';

type LineView = OpeningLineMasteryView & {
  pedagogicalState?: PedagogicalStateId;
  independentRcaCount?: number;
  independentRcaNeeded?: number;
  limitedHistoricalData?: boolean;
};

type Props = {
  line: LineView;
  selected?: boolean;
  onPress: () => void;
  /** Soft deep-link — no heavy stats computation here. */
  onOpenStats?: () => void;
  testID?: string;
};

function marks(recent: OpeningRevisionResult[]): string {
  return recent.map((r) => (r === 'success' ? '✓' : '✗')).join(' ');
}

export function OpeningLineMasteryRow({
  line,
  selected,
  onPress,
  onOpenStats,
  testID,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const history = marks(line.recent);
  const ped = line.pedagogicalState;
  const limited = line.limitedHistoricalData === true;
  const needed = line.independentRcaNeeded ?? 3;
  const count = line.independentRcaCount ?? 0;

  let statusText: string;
  if (ped === 'acquired') {
    statusText = t('openings.linePedagogyAcquired', { when: '—' });
  } else if (ped === 'consolidate') {
    statusText = t('openings.linePedagogyConsolidate');
  } else if (ped === 'learning' || limited) {
    statusText = limited
      ? `${t('openings.linePedagogyLearning', { count, needed })} — ${t('openings.statsLimitedHistoricalData')}`
      : t('openings.linePedagogyLearning', { count, needed });
  } else if (ped === 'unworked') {
    statusText = t('openings.linePedagogyUnworked');
  } else {
    statusText = line.mastered ? t('openings.lineMastered') : t('openings.lineToWork');
    const sessionsHint =
      line.recent.length > 0
        ? t('openings.lineProgressSessionsHint', { count: line.recent.length })
        : null;
    if (sessionsHint) statusText = `${statusText} · ${sessionsHint}`;
  }

  const statusColor =
    ped === 'acquired' || line.mastered
      ? colors.masteryAcquired ?? colors.primary
      : ped === 'consolidate'
        ? colors.masteryFragile ?? colors.destructive
        : ped === 'learning'
          ? colors.masteryLearning ?? colors.mutedForeground
          : ped === 'unworked'
            ? colors.masteryNeutral ?? colors.mutedForeground
            : colors.mutedForeground;

  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.row,
        {
          borderBottomColor: colors.border,
          backgroundColor: selected ? colors.surfaceElevated ?? colors.secondary : 'transparent',
          opacity: pressed ? 0.8 : 1,
        },
        selected
          ? {
              borderLeftWidth: 3,
              borderLeftColor: colors.primary,
              paddingLeft: 9,
            }
          : null,
      ]}
    >
      <View style={styles.main}>
        <Text style={[styles.label, { color: colors.foreground }]} numberOfLines={2}>
          {line.label || t('openings.startLine')}
        </Text>
        <Text
          style={[styles.status, { color: statusColor }]}
          testID={testID ? `${testID}-pedagogy` : 'opening-line-pedagogy'}
        >
          {statusText}
        </Text>
        {!ped && history ? (
          <Text style={[styles.history, { color: colors.mutedForeground }]}>{history}</Text>
        ) : null}
      </View>
      {onOpenStats ? (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onOpenStats();
          }}
          hitSlop={8}
          testID={testID ? `${testID}-stats` : 'opening-line-stats'}
          style={styles.statsBtn}
          accessibilityRole="button"
          accessibilityLabel={t('openings.lineProgressOpenStats')}
        >
          <Text
            style={{
              color: colors.primary,
              fontSize: 12,
              fontFamily: EclipseFocusTokens.typography.weightSemiBold,
            }}
          >
            {t('openings.lineProgressOpenStats')}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
    paddingVertical: 12,
    minHeight: EclipseFocusTokens.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  main: {
    flex: 1,
    gap: 2,
  },
  label: {
    fontSize: 13,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  status: {
    fontSize: 13,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  history: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    letterSpacing: 1,
  },
  statsBtn: {
    minHeight: EclipseFocusTokens.minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
});
