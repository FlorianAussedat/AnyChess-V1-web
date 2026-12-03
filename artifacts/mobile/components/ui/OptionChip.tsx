import React from 'react';
import { Pressable, Text, StyleSheet } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';

/**
 * Compact selectable chip (filters, strength bands, option rows).
 */
export function OptionChip({
  label,
  active,
  onPress,
  testID,
  accessibilityLabel,
  disabled = false,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  testID?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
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
          flexShrink: 0,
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
    // Prevent long FR labels (e.g. « Vue d'ensemble ») from being clipped.
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
});
