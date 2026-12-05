/**
 * Renders contextual end / assist actions from the pure endActions model.
 * Codex owns visual hierarchy; this keeps action availability logic shared.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type {
  OpeningExerciseEndAction,
  OpeningExerciseEndActionId,
} from '@/lib/openingExerciseNav';

type Props = {
  actions: readonly OpeningExerciseEndAction[];
  onAction: (id: OpeningExerciseEndActionId) => void;
  testID?: string;
};

export function OpeningExerciseEndActions({
  actions,
  onAction,
  testID = 'opening-exercise-end-actions',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();

  if (actions.length === 0) return null;

  return (
    <View style={styles.wrap} testID={testID}>
      {actions.map((action) => (
        <Pressable
          key={action.id}
          testID={action.testID}
          onPress={() => onAction(action.id)}
          style={({ pressed }) => [
            styles.btn,
            {
              backgroundColor: action.primary ? colors.primary : colors.card,
              borderColor: action.primary ? colors.primary : colors.border,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Text
            style={{
              color: action.primary ? colors.primaryForeground : colors.foreground,
              fontFamily: DesignTokens.typography.weightSemiBold,
              fontSize: 13,
              textAlign: 'center',
            }}
          >
            {t(action.labelKey as never)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  btn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
});
