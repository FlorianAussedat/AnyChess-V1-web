import React, { type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

export type EclipseMenuTileProps = {
  title: string;
  description?: string;
  iconName: IoniconName;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  /** Full-width amber hero (hub training). */
  accent?: 'primary' | 'card';
};

export function EclipseMenuTile({
  title,
  description,
  iconName,
  onPress,
  disabled = false,
  testID,
  accent = 'card',
}: EclipseMenuTileProps) {
  const colors = useColors();
  const primary = accent === 'primary';
  const fg = primary ? colors.primaryForeground : colors.foreground;
  const muted = primary ? colors.primaryForeground : colors.mutedForeground;
  const iconColor = primary ? colors.primaryForeground : colors.primary;

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.tile,
        primary ? styles.tilePrimary : styles.tileCard,
        {
          backgroundColor: primary ? colors.primary : colors.card,
          borderColor: primary ? colors.primary : colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Ionicons name={iconName} size={primary ? 22 : 20} color={iconColor} />
        <Ionicons
          name="chevron-forward"
          size={16}
          color={primary ? colors.primaryForeground : colors.mutedForeground}
        />
      </View>
      <Text style={[styles.title, { color: fg }]} numberOfLines={3}>
        {title}
      </Text>
      {description ? (
        <Text style={[styles.description, { color: muted }]} numberOfLines={primary ? 4 : 3}>
          {description}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    borderRadius: EclipseFocusTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: EclipseFocusTokens.spacing.md + 2,
    minHeight: EclipseFocusTokens.minTouchTarget * 2.2,
    gap: 6,
  },
  tilePrimary: {
    minHeight: 88,
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  tileCard: {
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    fontSize: 15,
    lineHeight: 20,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  description: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
});
