import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DesignTokens } from '@/constants/designTokens';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import {
  CLASSIC_TIME_CONTROLS,
  type ClassicTimeControlId,
} from '@/lib/classic/timeControls';

const ICONS: Record<ClassicTimeControlId, string> = {
  unlimited: '∞',
  bullet: '⚡',
  blitz: '⏱',
  rapid: '⌛',
};

function durationLabel(
  id: ClassicTimeControlId,
  t: (
    key:
      | 'classic.timeUnlimitedDetail'
      | 'classic.timeBulletDetail'
      | 'classic.timeBlitzDetail'
      | 'classic.timeRapidDetail',
  ) => string,
): string {
  switch (id) {
    case 'unlimited':
      return t('classic.timeUnlimitedDetail');
    case 'bullet':
      return t('classic.timeBulletDetail');
    case 'blitz':
      return t('classic.timeBlitzDetail');
    case 'rapid':
      return t('classic.timeRapidDetail');
  }
}

type Props = {
  value: ClassicTimeControlId;
  onChange: (id: ClassicTimeControlId) => void;
};

export function TimeControlPicker({ value, onChange }: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  return (
    <View style={styles.wrap} testID="classic-time-control-picker">
      <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
        {t('classic.timeControlSection')}
      </Text>
      <View style={styles.grid}>
        {CLASSIC_TIME_CONTROLS.map((control) => {
          const selected = control.id === value;
          return (
            <Pressable
              key={control.id}
              testID={`classic-time-${control.id}`}
              onPress={() => onChange(control.id)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: selected ? colors.primary : colors.card,
                  borderColor: selected ? colors.primary : colors.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected }}
            >
              <Text
                style={[
                  styles.icon,
                  { color: selected ? colors.primaryForeground : colors.mutedForeground },
                ]}
              >
                {ICONS[control.id]}
              </Text>
              <Text
                style={[
                  styles.name,
                  { color: selected ? colors.primaryForeground : colors.foreground },
                ]}
              >
                {t(`classic.time.${control.id}` as 'classic.time.unlimited')}
              </Text>
              <Text
                style={[
                  styles.detail,
                  { color: selected ? colors.primaryForeground : colors.mutedForeground },
                ]}
              >
                {durationLabel(control.id, t)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: DesignTokens.spacing.sm,
  },
  sectionTitle: {
    fontFamily: DesignTokens.typography.weightSemiBold,
    fontSize: 15,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  card: {
    width: '48%',
    flexGrow: 1,
    flexBasis: '46%',
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 2,
    minHeight: 78,
  },
  icon: {
    fontSize: 16,
    marginBottom: 2,
  },
  name: {
    fontFamily: DesignTokens.typography.weightBold,
    fontSize: 14,
  },
  detail: {
    fontFamily: DesignTokens.typography.weightRegular,
    fontSize: 12,
    lineHeight: 16,
  },
});
