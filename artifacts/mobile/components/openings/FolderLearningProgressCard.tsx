/**
 * Compact lot 03 learning / activation overview for a folder (Éclipse).
 */
import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type {
  FolderActivationTriState,
  LearningPartitionCounts,
} from '@/lib/repertoire';

type Props = {
  folderName: string;
  lineCount: number;
  partition: LearningPartitionCounts;
  childFolders?: Array<{
    id: string;
    name: string;
    totalLines: number;
    activatedLines: number;
    triState: FolderActivationTriState;
  }>;
  onContinueLearning?: () => void;
  onManageActivations?: () => void;
  onOpenChild?: (folderId: string) => void;
  onOpenSheet?: () => void;
  testID?: string;
};

const PART_COLORS = {
  toDiscover: '#8E8E93',
  inLearning: '#2F6FED',
  knownInactive: '#C9A227',
  activatedReview: '#2F9E44',
} as const;

function TriStateIcon({
  state,
  color,
  emptyColor,
}: {
  state: FolderActivationTriState;
  color: string;
  emptyColor: string;
}) {
  if (state === 'all') {
    return <Ionicons name="checkbox" size={22} color={color} />;
  }
  if (state === 'partial') {
    return <Ionicons name="remove-circle" size={22} color={color} />;
  }
  return <Ionicons name="square-outline" size={22} color={emptyColor} />;
}

export function FolderLearningProgressCard({
  folderName,
  lineCount,
  partition,
  childFolders = [],
  onContinueLearning,
  onManageActivations,
  onOpenChild,
  onOpenSheet,
  testID = 'folder-learning-progress',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  const legend = useMemo(
    () =>
      [
        {
          id: 'toDiscover' as const,
          label: t('openings.partitionToDiscover'),
          count: partition.toDiscover,
        },
        {
          id: 'inLearning' as const,
          label: t('openings.partitionInLearning'),
          count: partition.inLearning,
        },
        {
          id: 'knownInactive' as const,
          label: t('openings.partitionKnownInactive'),
          count: partition.knownInactive,
        },
        {
          id: 'activatedReview' as const,
          label: t('openings.partitionActivatedReview'),
          count: partition.activatedReview,
        },
      ] as const,
    [partition, t],
  );

  const total = Math.max(1, partition.total || lineCount || 1);

  return (
    <View
      style={[styles.root, { backgroundColor: colors.card, borderColor: colors.border }]}
      testID={testID}
    >
      <View style={styles.header}>
        <Ionicons name="school-outline" size={20} color="#C9A227" />
        <Text style={[styles.title, { color: colors.foreground }]}>
          {t('openings.learningProgressTitle')}
        </Text>
        {onOpenSheet ? (
          <Pressable onPress={onOpenSheet} hitSlop={8} testID={`${testID}-sheet`}>
            <Ionicons name="book-outline" size={18} color={colors.primary} />
          </Pressable>
        ) : null}
      </View>

      <Text style={[styles.subtitle, { color: colors.mutedForeground }]} numberOfLines={2}>
        {folderName} · {t('openings.linesShort', { count: lineCount })}
      </Text>
      <Text style={[styles.activationHint, { color: colors.mutedForeground }]} numberOfLines={2}>
        {t('openings.statsActivationVsKnowledge')}
      </Text>

      <View style={styles.donutRow}>
        <View style={styles.donut}>
          {legend.map((part) => {
            const share = part.count / total;
            if (share <= 0) return null;
            return (
              <View
                key={part.id}
                style={{
                  flex: Math.max(0.04, share),
                  backgroundColor: PART_COLORS[part.id],
                  height: 10,
                }}
              />
            );
          })}
        </View>
      </View>

      <View style={styles.legend}>
        {legend.map((part) => (
          <View key={part.id} style={styles.legendRow}>
            <View style={[styles.swatch, { backgroundColor: PART_COLORS[part.id] }]} />
            <Text style={[styles.legendLabel, { color: colors.mutedForeground }]}>
              {part.label}
            </Text>
            <Text style={[styles.legendCount, { color: colors.foreground }]}>{part.count}</Text>
          </View>
        ))}
      </View>

      {childFolders.length ? (
        <View style={styles.children} testID={`${testID}-children`}>
          <Text style={[styles.childrenTitle, { color: colors.foreground }]}>
            {t('openings.manageActivations')}
          </Text>
          {childFolders.map((child) => {
            const ratio =
              child.totalLines > 0 ? child.activatedLines / child.totalLines : 0;
            return (
              <Pressable
                key={child.id}
                onPress={() => onOpenChild?.(child.id)}
                style={[styles.childRow, { borderColor: colors.border }]}
                testID={`${testID}-child-${child.id}`}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
                    {child.name}
                  </Text>
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {child.totalLines} ·{' '}
                    {t('openings.linesActivatedCount', {
                      activated: child.activatedLines,
                    })}
                  </Text>
                  <View style={[styles.barTrack, { backgroundColor: colors.secondary }]}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${Math.round(ratio * 100)}%`,
                          backgroundColor: PART_COLORS.activatedReview,
                        },
                      ]}
                    />
                  </View>
                </View>
                <TriStateIcon
                  state={child.triState}
                  color={PART_COLORS.activatedReview}
                  emptyColor={colors.mutedForeground}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={styles.actions}>
        {onManageActivations ? (
          <Pressable
            onPress={onManageActivations}
            style={[styles.secondaryBtn, { borderColor: colors.border }]}
            testID={`${testID}-manage`}
          >
            <Text style={[styles.actionsBtnText, { color: colors.foreground }]}>
              {t('openings.manageActivations')}
            </Text>
          </Pressable>
        ) : null}
        {onContinueLearning ? (
          <Pressable
            onPress={onContinueLearning}
            style={[styles.primaryBtn, { backgroundColor: '#C9A227' }]}
            testID={`${testID}-continue`}
          >
            <Text
              style={[
                styles.actionsBtnText,
                { color: '#1A1A1A', fontFamily: DesignTokens.typography.weightSemiBold },
              ]}
            >
              {t('openings.continueLearning')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: {
    flex: 1,
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  subtitle: { fontSize: 13, fontFamily: DesignTokens.typography.weightRegular },
  activationHint: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  actionsBtnText: {
    textAlign: 'center',
    flexShrink: 1,
  },
  donutRow: { marginTop: 4 },
  donut: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 999,
    overflow: 'hidden',
  },
  legend: { gap: 6 },
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
  legendLabel: { flex: 1, fontSize: 13 },
  legendCount: {
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  children: { gap: 8, marginTop: 4 },
  childrenTitle: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  childRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
  },
  barTrack: { height: 6, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 999 },
  actions: { gap: 8, marginTop: 4 },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  secondaryBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
