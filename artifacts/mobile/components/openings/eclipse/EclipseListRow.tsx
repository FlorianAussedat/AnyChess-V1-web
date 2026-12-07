import React, { type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

type Props = {
  title: string;
  subtitle?: string;
  meta?: string;
  metaColor?: string;
  iconName?: IoniconName;
  accentBarColor?: string;
  onPress?: () => void;
  showChevron?: boolean;
  testID?: string;
  trailing?: React.ReactNode;
};

/** Compact list row with optional left accent bar and hairline separator. */
export function EclipseListRow({
  title,
  subtitle,
  meta,
  metaColor,
  iconName,
  accentBarColor,
  onPress,
  showChevron = Boolean(onPress),
  testID,
  trailing,
}: Props) {
  const colors = useColors();
  const body = (
    <View style={styles.row} testID={testID}>
      {accentBarColor ? (
        <View style={[styles.accent, { backgroundColor: accentBarColor }]} />
      ) : null}
      {iconName ? (
        <Ionicons name={iconName} size={18} color={colors.primary} style={styles.icon} />
      ) : null}
      <View style={styles.textBlock}>
        <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
        {meta ? (
          <Text
            style={[styles.meta, { color: metaColor ?? colors.primary }]}
            numberOfLines={2}
          >
            {meta}
          </Text>
        ) : null}
      </View>
      {trailing}
      {showChevron ? (
        <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
      ) : null}
    </View>
  );

  if (!onPress) {
    return (
      <View style={[styles.wrap, { borderBottomColor: colors.border }]}>{body}</View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.wrap,
        { borderBottomColor: colors.border, opacity: pressed ? 0.75 : 1 },
      ]}
      accessibilityRole="button"
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: EclipseFocusTokens.minTouchTarget,
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
  },
  accent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
    marginRight: 2,
  },
  icon: { marginTop: 1 },
  textBlock: { flex: 1, gap: 2, minWidth: 0 },
  title: {
    fontSize: 15,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  subtitle: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
});
