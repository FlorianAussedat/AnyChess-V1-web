import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { DesignTokens } from '@/constants/designTokens';
import { useColors } from '@/hooks/useColors';
import { formatClockMs } from '@/lib/classic/clockEngine';

type Props = {
  remainingMs: number;
  active: boolean;
  testID?: string;
};

export function PlayerClockBadge({ remainingMs, active, testID }: Props) {
  const colors = useColors();
  const critical = remainingMs < 10_000;
  // Active = AnyChess orange; inactive = navy; critical = solid red (no blink).
  const navy = colors.secondary ?? '#0B1F3A';
  const backgroundColor = critical
    ? '#B42318'
    : active
      ? colors.primary
      : navy;
  const color = critical
    ? '#FFFFFF'
    : active
      ? colors.primaryForeground
      : 'rgba(255,255,255,0.72)';

  return (
    <View
      style={[styles.badge, { backgroundColor, borderColor: colors.border }]}
      testID={testID}
    >
      <Text style={[styles.text, { color }]}>{formatClockMs(remainingMs)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 4,
    minWidth: 64,
    alignItems: 'center',
  },
  text: {
    fontFamily: DesignTokens.typography.weightBold,
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
});
