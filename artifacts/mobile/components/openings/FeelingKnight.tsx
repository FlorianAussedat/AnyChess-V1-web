/**
 * Small AnyChess knight expressions for optional post-exercise feeling.
 * Local vector — no emoji dependency.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import type { OpeningExerciseFeeling } from '@/lib/openingStats/types';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';

const COLORS: Record<OpeningExerciseFeeling, string> = {
  hard: '#E18579',
  hesitant: '#DDA047',
  comfortable: '#53BA90',
};

type Props = {
  feeling: OpeningExerciseFeeling;
  label: string;
  selected: boolean;
  onPress: () => void;
  testID?: string;
};

function KnightFace({ feeling }: { feeling: OpeningExerciseFeeling }) {
  const stroke = COLORS[feeling];
  const mouth =
    feeling === 'hard'
      ? 'M 18 36 Q 28 30 38 36'
      : feeling === 'hesitant'
        ? 'M 20 34 L 36 34'
        : 'M 18 32 Q 28 40 38 32';
  return (
    <Svg width={64} height={64} viewBox="0 0 56 56">
      <Circle cx={28} cy={28} r={24} fill="#1A2B45" stroke={stroke} strokeWidth={2.5} />
      <Ellipse cx={28} cy={22} rx={14} ry={12} fill="#F2E6D0" />
      <Path
        d="M 20 16 Q 28 6 38 14 L 36 22 Q 28 18 22 22 Z"
        fill="#F2E6D0"
        stroke={stroke}
        strokeWidth={1.2}
      />
      <Circle cx={22} cy={24} r={2.2} fill="#1A2B45" />
      <Circle cx={34} cy={24} r={2.2} fill="#1A2B45" />
      <Path d={mouth} stroke={stroke} strokeWidth={2.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

export function FeelingKnight({ feeling, label, selected, onPress, testID }: Props) {
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.wrap,
        {
          borderColor: selected ? COLORS[feeling] : colors.border,
          opacity: pressed ? 0.85 : 1,
          backgroundColor: selected ? `${COLORS[feeling]}22` : 'transparent',
        },
      ]}
      testID={testID}
    >
      <KnightFace feeling={feeling} />
      <Text style={[styles.label, { color: selected ? colors.foreground : colors.mutedForeground }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function FeelingPicker(props: {
  value: OpeningExerciseFeeling | null;
  onChange: (next: OpeningExerciseFeeling) => void;
  labels: { hard: string; hesitant: string; comfortable: string };
  hint: string;
  prompt: string;
}) {
  const colors = useColors();
  return (
    <View style={styles.picker} testID="feeling-picker">
      <Text style={[styles.prompt, { color: colors.foreground }]}>{props.prompt}</Text>
      <View style={styles.row}>
        <FeelingKnight
          feeling="hard"
          label={props.labels.hard}
          selected={props.value === 'hard'}
          onPress={() => props.onChange('hard')}
          testID="feeling-hard"
        />
        <FeelingKnight
          feeling="hesitant"
          label={props.labels.hesitant}
          selected={props.value === 'hesitant'}
          onPress={() => props.onChange('hesitant')}
          testID="feeling-hesitant"
        />
        <FeelingKnight
          feeling="comfortable"
          label={props.labels.comfortable}
          selected={props.value === 'comfortable'}
          onPress={() => props.onChange('comfortable')}
          testID="feeling-comfortable"
        />
      </View>
      <Text style={[styles.hint, { color: colors.mutedForeground }]}>{props.hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1.5,
    flex: 1,
    minWidth: 0,
    minHeight: Math.max(DesignTokens.minTouchTarget, 96),
  },
  label: {
    fontSize: 13,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
  picker: { gap: 10, marginTop: 8 },
  prompt: {
    fontSize: 15,
    fontFamily: DesignTokens.typography.weightSemiBold,
    textAlign: 'center',
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  hint: {
    fontSize: 12,
    textAlign: 'center',
  },
});
