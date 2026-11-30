/**
 * Display-sort picker for the openings library (device-local preference).
 */
import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import {
  OPENING_LIBRARY_SORT_MODES,
  type OpeningLibrarySortMode,
} from '@/lib/repertoire';
import type { MessageKey } from '@/lib/i18n/messages';

type Props = {
  value: OpeningLibrarySortMode;
  onChange: (mode: OpeningLibrarySortMode) => void;
};

const LABEL_KEY: Record<OpeningLibrarySortMode, MessageKey> = {
  manual: 'openings.sortManual',
  'name-asc': 'openings.sortNameAsc',
  'name-desc': 'openings.sortNameDesc',
  'created-asc': 'openings.sortCreatedAsc',
  'created-desc': 'openings.sortCreatedDesc',
  'updated-asc': 'openings.sortUpdatedAsc',
  'updated-desc': 'openings.sortUpdatedDesc',
};

export function OpeningSortMenu({ value, onChange }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        testID="opening-sort-btn"
        accessibilityRole="button"
        accessibilityLabel={t('openings.sortMenu')}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.trigger,
          {
            borderColor: colors.border,
            backgroundColor: colors.card,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <Ionicons name="swap-vertical-outline" size={18} color={colors.primary} />
        <Text style={[styles.triggerLabel, { color: colors.foreground }]} numberOfLines={1}>
          {t(LABEL_KEY[value])}
        </Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)} testID="opening-sort-backdrop">
          <View
            style={[styles.sheet, { backgroundColor: colors.card, borderColor: colors.border }]}
            onStartShouldSetResponder={() => true}
          >
            <Text style={[styles.title, { color: colors.foreground }]}>{t('openings.sortMenu')}</Text>
            <Text style={[styles.hint, { color: colors.mutedForeground }]}>
              {t('openings.sortMenuHint')}
            </Text>
            {OPENING_LIBRARY_SORT_MODES.map((mode) => {
              const selected = mode === value;
              return (
                <Pressable
                  key={mode}
                  testID={`opening-sort-${mode}`}
                  onPress={() => {
                    onChange(mode);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [
                    styles.option,
                    {
                      backgroundColor: selected ? colors.secondary : 'transparent',
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.optionLabel, { color: colors.foreground }]}>
                    {t(LABEL_KEY[mode])}
                  </Text>
                  {selected ? (
                    <Ionicons name="checkmark" size={18} color={colors.primary} />
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    maxWidth: '100%',
  },
  triggerLabel: { fontSize: 13, lineHeight: 16, fontFamily: 'Inter_600SemiBold', flexShrink: 1 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  sheet: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  title: { fontSize: 16, fontFamily: 'Inter_600SemiBold' },
  hint: { fontSize: 12, lineHeight: 16, fontFamily: 'Inter_400Regular', marginBottom: 6 },
  option: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionLabel: { fontSize: 14, fontFamily: 'Inter_500Medium' },
});
