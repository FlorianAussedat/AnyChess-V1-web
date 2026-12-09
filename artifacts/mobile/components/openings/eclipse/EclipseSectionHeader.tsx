import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  title: string;
  subtitle?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function EclipseSectionHeader({ title, subtitle, style, testID }: Props) {
  const colors = useColors();
  return (
    <View style={[styles.wrap, style]} testID={testID}>
      <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4 },
  title: {
    fontSize: EclipseFocusTokens.typography.sectionTitle,
    lineHeight: 24,
    fontFamily: EclipseFocusTokens.typography.weightBold,
  },
  subtitle: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
});
