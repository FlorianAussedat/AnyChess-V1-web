import React, { type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type IoniconName = ComponentProps<typeof Ionicons>['name'];
type Variant = 'primary' | 'secondary' | 'destructive';

type Props = {
  label: string;
  onPress: () => void;
  variant?: Variant;
  iconName?: IoniconName;
  disabled?: boolean;
  testID?: string;
};

export function EclipseButton({
  label,
  onPress,
  variant = 'primary',
  iconName,
  disabled = false,
  testID,
}: Props) {
  const colors = useColors();
  const bg =
    variant === 'primary'
      ? colors.primary
      : variant === 'destructive'
        ? colors.destructive
        : 'transparent';
  const fg =
    variant === 'primary'
      ? colors.primaryForeground
      : variant === 'destructive'
        ? colors.destructiveForeground
        : colors.foreground;
  const border =
    variant === 'secondary' ? colors.border : variant === 'destructive' ? colors.destructive : bg;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.btn,
        {
          backgroundColor: bg,
          borderColor: border,
          opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.inner}>
        {iconName ? <Ionicons name={iconName} size={18} color={fg} /> : null}
        <Text style={[styles.label, { color: fg }]}>{label}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: {
    minHeight: EclipseFocusTokens.minTouchTarget,
    borderRadius: EclipseFocusTokens.radius.button,
    borderWidth: 1,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  label: {
    fontSize: 15,
    fontFamily: EclipseFocusTokens.typography.weightBold,
  },
});
