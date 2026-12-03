import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';

/**
 * Compact selectable chip (filters, strength bands, option rows).
 *
 * `preventClip` is opt-in for horizontal filter rows with long FR labels
 * (e.g. openings stats « Vue d'ensemble »). Default keeps prior flex behaviour
 * so wrapped chip rows elsewhere are unchanged.
 */
export function OptionChip({
  label,
  active,
  onPress,
  testID,
  accessibilityLabel,
  disabled = false,
  preventClip = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  /** When true, chip/label refuse flex shrink so long labels are not clipped. */
  preventClip?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: active, disabled }}
      style={[
        styles.chip,
        preventClip ? styles.chipNoClip : null,
        {
          backgroundColor: active ? colors.primary : colors.card,
          borderColor: active ? colors.primary : colors.border,
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: 12,
          fontFamily: DesignTokens.typography.weightSemiBold,
          color: active ? colors.primaryForeground : colors.foreground,
          ...(preventClip ? { flexShrink: 0 } : null),
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: DesignTokens.radius.sm,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: DesignTokens.spacing.sm,
  },
  chipNoClip: {
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
});
