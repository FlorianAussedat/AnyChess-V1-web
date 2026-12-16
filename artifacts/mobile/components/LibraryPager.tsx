import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';

export function LibraryPager({
  history,
  next,
  change,
}: {
  history: string[];
  next: string | null;
  change: (history: string[]) => void;
}) {
  const { t } = useTranslation();
  const colors = useColors();
  if (!history.length && !next) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' }}>
      <Pressable
        accessibilityRole="button"
        disabled={!history.length}
        style={{ padding: 14 }}
        onPress={() => change(history.slice(0, -1))}
      >
        <Text style={{ color: history.length ? colors.primary : colors.mutedForeground }}>
          {t('parties.prev')}
        </Text>
      </Pressable>
      <Text style={{ color: colors.foreground }}>{history.length + 1}</Text>
      <Pressable
        accessibilityRole="button"
        disabled={!next}
        style={{ padding: 14 }}
        onPress={() => next && change([...history, next])}
      >
        <Text style={{ color: next ? colors.primary : colors.mutedForeground }}>
          {t('parties.next')}
        </Text>
      </Pressable>
    </View>
  );
}
