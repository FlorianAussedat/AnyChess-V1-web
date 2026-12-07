import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  elevated?: boolean;
  testID?: string;
};

/** Surface card for menus, programme blocks, and essential groupings. */
export function EclipseCard({ children, style, elevated = false, testID }: Props) {
  const colors = useColors();
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: elevated
            ? colors.surfaceElevated ?? colors.secondary
            : colors.card,
          borderColor: colors.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: EclipseFocusTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    padding: EclipseFocusTokens.spacing.lg,
  },
});
