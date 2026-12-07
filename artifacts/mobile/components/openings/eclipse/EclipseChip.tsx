import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  label: string;
  active?: boolean;
  onPress: () => void;
  testID?: string;
};

export function EclipseChip({ label, active = false, onPress, testID }: Props) {
  const colors = useColors();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: active ? colors.primary : colors.card,
          borderColor: active ? colors.primary : colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <Text
        style={{
          color: active ? colors.primaryForeground : colors.foreground,
          fontFamily: EclipseFocusTokens.typography.weightSemiBold,
          fontSize: 13,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: EclipseFocusTokens.minTouchTarget - 4,
    paddingHorizontal: 14,
    borderRadius: EclipseFocusTokens.radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
