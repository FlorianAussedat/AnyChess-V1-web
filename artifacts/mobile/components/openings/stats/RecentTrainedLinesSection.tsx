/**
 * Overview block: last distinct trained lines (not best mastery).
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type { OpeningStatsLineRow } from '@/lib/openingStatsDashboard';
import type { PedagogicalStateId } from '@/lib/openingPedagogy';
import type { MessageKey, MessageParams } from '@/lib/i18n/messages';

type Translate = (key: MessageKey, params?: MessageParams) => string;

type Props = {
  rows: readonly OpeningStatsLineRow[];
  filteredOutHint?: boolean;
  onOpenLine: (row: OpeningStatsLineRow) => void;
  onSeeAll: () => void;
};

function localDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatRelativeDay(iso: string | null, t: Translate): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  const day = localDayKey(parsed);
  const today = localDayKey(new Date());
  if (day === today) return t('openings.statsRecentToday');
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (day === localDayKey(y)) return t('openings.statsRecentYesterday');
  return day;
}

function pedagogyLabel(state: PedagogicalStateId, t: Translate): string {
  switch (state) {
    case 'acquired':
      return t('openings.statsMetricAcquired');
    case 'consolidate':
      return t('openings.statsMetricConsolidate');
    case 'learning':
      return t('openings.statsMetricLearning');
    case 'unworked':
    default:
      return t('openings.statsMetricUnworked');
  }
}

export function RecentTrainedLinesSection({
  rows,
  filteredOutHint,
  onOpenLine,
  onSeeAll,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  return (
    <View style={styles.wrap} testID="stats-recent-trained">
      <Text style={[styles.title, { color: colors.mutedForeground }]}>
        {t('openings.statsRecentTrained')}
      </Text>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>
        {t('openings.statsRecentTrainedHint')}
      </Text>

      {filteredOutHint ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID="stats-recent-filtered">
          {t('openings.statsRecentFiltered')}
        </Text>
      ) : null}

      {rows.length === 0 && !filteredOutHint ? (
        <Text style={{ color: colors.mutedForeground, fontSize: 13 }} testID="stats-recent-empty">
          {t('openings.statsRecentEmpty')}
        </Text>
      ) : null}

      {rows.map((row) => {
        const side =
          row.side === 'white'
            ? t('openings.statsSide.white')
            : row.side === 'black'
              ? t('openings.statsSide.black')
              : t('openings.statsSide.all');
        const firstTry =
          row.firstTryRate == null
            ? null
            : t('openings.statsRecentFirstTry', {
                percent: Math.round(row.firstTryRate * 100),
              });
        return (
          <Pressable
            key={`${row.fileId}:${row.pathId}`}
            onPress={() => onOpenLine(row)}
            style={({ pressed }) => [
              styles.row,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderLeftWidth: 3,
                borderLeftColor: colors.primary,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
            testID={`stats-recent-row-${row.fileId}`}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
                {row.displayName}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {row.folderName} · {side}
              </Text>
              <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                {formatRelativeDay(row.lastTrainedAtIso, t)} ·{' '}
                {pedagogyLabel(row.pedagogicalState, t)}
                {row.due ? ` · ${t('openings.statsMetricDue')}` : ''}
                {firstTry ? ` · ${firstTry}` : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
          </Pressable>
        );
      })}

      <Pressable onPress={onSeeAll} testID="stats-recent-see-all" style={styles.seeAll}>
        <Text style={{ color: colors.primary, fontFamily: DesignTokens.typography.weightSemiBold }}>
          {t('openings.statsRecentSeeAll')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 4 },
  title: {
    fontSize: 11,
    fontFamily: DesignTokens.typography.weightSemiBold,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  hint: { fontSize: 12, marginBottom: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  seeAll: { paddingVertical: 6, alignSelf: 'flex-start' },
});
