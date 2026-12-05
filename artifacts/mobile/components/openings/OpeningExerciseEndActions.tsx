import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type {
  OpeningExerciseEndAction,
  OpeningExerciseEndActionId,
} from '@/lib/openingExerciseNav';
import type { MessageKey } from '@/lib/i18n/messages';

type Props = {
  actions: readonly OpeningExerciseEndAction[];
  onAction: (id: OpeningExerciseEndActionId) => void;
  leading?: readonly OpeningExerciseEndActionId[];
  primaryId?: OpeningExerciseEndActionId | null;
  extra?: React.ReactNode;
  testID?: string;
};

const icons: Partial<
  Record<
    OpeningExerciseEndActionId,
    React.ComponentProps<typeof Ionicons>['name']
  >
> = {
  hint: 'bulb-outline',
  'reveal-move': 'eye-outline',
  'reveal-line': 'list-outline',
  'view-course': 'book-outline',
  'return-to-course': 'book-outline',
  'next-line': 'arrow-forward',
  'undo-think-again': 'refresh',
  'restart-line': 'refresh',
};

export function OpeningExerciseEndActions({
  actions,
  onAction,
  leading = [],
  primaryId,
  extra,
  testID,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const available = actions.filter((action) => action.available);
  const primary = available.find((action) =>
    primaryId === undefined ? action.primary : action.id === primaryId,
  );
  const inline = leading.flatMap((id) =>
    available.filter((action) => action.id === id && action !== primary),
  );
  const secondary = available.filter(
    (action) => action !== primary && !leading.includes(action.id),
  );

  function renderAction(action: OpeningExerciseEndAction, prominent = false) {
    const icon = icons[action.id];
    const color = prominent ? colors.primaryForeground : colors.foreground;
    const label =
      action.id === 'undo-think-again'
        ? t('common.retry')
        : t(action.labelKey as MessageKey);
    return (
      <Pressable
        key={action.id}
        testID={action.testID}
        accessibilityRole="button"
        onPress={() => {
          setExpanded(false);
          onAction(action.id);
        }}
        style={({ pressed }) => [
          styles.button,
          prominent && {
            backgroundColor: colors.primary,
            justifyContent: 'center',
          },
          { opacity: pressed ? 0.72 : 1 },
        ]}
      >
        {icon ? <Ionicons name={icon} size={17} color={color} /> : null}
        <Text style={[styles.label, { color }]}>{label}</Text>
      </Pressable>
    );
  }

  if (!available.length && !extra) return null;

  return (
    <View style={styles.wrap} testID={testID}>
      {primary ? renderAction(primary, true) : null}
      <View style={styles.row}>
        {inline.map((action) => renderAction(action))}
        {secondary.length || extra ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('openings.moreActions')}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded((value) => !value)}
            style={styles.button}
            testID={testID ? `${testID}-more` : undefined}
          >
            <Ionicons
              name={expanded ? 'chevron-up' : 'ellipsis-horizontal'}
              size={18}
              color={colors.mutedForeground}
            />
            {!inline.length ? (
              <Text style={[styles.label, { color: colors.mutedForeground }]}>
                {t('openings.moreActions')}
              </Text>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      {expanded ? (
        <View style={[styles.secondary, { backgroundColor: colors.card }]}>
          {secondary.map((action) => renderAction(action))}
          {extra}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: DesignTokens.spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  secondary: {
    borderRadius: DesignTokens.radius.md,
    paddingHorizontal: DesignTokens.spacing.sm,
  },
  button: {
    minHeight: DesignTokens.minTouchTarget,
    minWidth: DesignTokens.minTouchTarget,
    borderRadius: DesignTokens.radius.control,
    paddingHorizontal: DesignTokens.spacing.md,
    paddingVertical: DesignTokens.spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: DesignTokens.spacing.sm,
  },
  label: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
});
