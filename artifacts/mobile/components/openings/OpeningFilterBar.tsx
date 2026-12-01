/**
 * Presentation-only filters for the openings library: search, favorites and tags.
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import {
  activeOpeningFilterCount,
  type OpeningLibraryFilter,
  type OpeningTag,
} from '@/lib/repertoire';

type Props = {
  filter: OpeningLibraryFilter;
  onChange: (next: OpeningLibraryFilter) => void;
  tags: readonly OpeningTag[];
  onManageTags?: () => void;
};

export function OpeningFilterBar({ filter, onChange, tags, onManageTags }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const activeCount = activeOpeningFilterCount(filter);
  const selectedTagIds = filter.tagIds ?? [];
  const favoritesOn = filter.favoritesOnly === true;

  const toggleTag = (tagId: string) => {
    const next = selectedTagIds.includes(tagId)
      ? selectedTagIds.filter((id) => id !== tagId)
      : [...selectedTagIds, tagId];
    onChange({ ...filter, tagIds: next });
  };

  return (
    <View style={styles.root} testID="opening-filter-bar">
      <View style={styles.row}>
        <View
          style={[
            styles.searchWrap,
            { backgroundColor: colors.input, borderColor: colors.border },
          ]}
        >
          <Ionicons name="search-outline" size={16} color={colors.mutedForeground} />
          <TextInput
            value={filter.query ?? ''}
            onChangeText={(query) => onChange({ ...filter, query })}
            placeholder={t('openings.filterSearchPlaceholder')}
            placeholderTextColor={colors.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.searchInput, { color: colors.foreground }]}
            testID="opening-filter-search"
          />
        </View>
        <Pressable
          onPress={() => onChange({ ...filter, favoritesOnly: !favoritesOn })}
          accessibilityRole="button"
          accessibilityLabel={t('openings.filterFavorites')}
          accessibilityState={{ selected: favoritesOn }}
          hitSlop={4}
          style={[
            styles.iconBtn,
            {
              backgroundColor: favoritesOn ? colors.primary : colors.card,
              borderColor: favoritesOn ? colors.primary : colors.border,
            },
          ]}
          testID="opening-filter-favorites"
        >
          <Ionicons
            name={favoritesOn ? 'star' : 'star-outline'}
            size={18}
            color={favoritesOn ? colors.primaryForeground : colors.mutedForeground}
          />
        </Pressable>
        {onManageTags ? (
          <Pressable
            onPress={onManageTags}
            accessibilityRole="button"
            accessibilityLabel={t('openings.tags')}
            hitSlop={4}
            style={[styles.iconBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            testID="opening-filter-manage-tags"
          >
            <Ionicons name="pricetags-outline" size={18} color={colors.mutedForeground} />
          </Pressable>
        ) : null}
      </View>

      {tags.length > 0 || activeCount > 0 ? (
        <View style={styles.row}>
          {tags.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tagRow}
              style={styles.tagScroll}
              keyboardShouldPersistTaps="handled"
            >
              {tags.map((tag) => {
                const active = selectedTagIds.includes(tag.id);
                return (
                  <Pressable
                    key={tag.id}
                    onPress={() => toggleTag(tag.id)}
                    accessibilityRole="button"
                    accessibilityLabel={tag.name}
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.tagChip,
                      {
                        backgroundColor: active ? colors.primary : colors.card,
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}
                    testID={`opening-filter-tag-${tag.id}`}
                  >
                    {tag.color ? (
                      <View style={[styles.tagDot, { backgroundColor: tag.color }]} />
                    ) : null}
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tagLabel,
                        { color: active ? colors.primaryForeground : colors.foreground },
                      ]}
                    >
                      {tag.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <View style={styles.tagScroll} />
          )}
          {activeCount > 0 ? (
            <Pressable
              onPress={() => onChange({ side: 'all', favoritesOnly: false, tagIds: [], query: '' })}
              accessibilityRole="button"
              hitSlop={8}
              style={styles.clearBtn}
              testID="opening-filter-clear"
            >
              <Ionicons name="close-circle-outline" size={16} color={colors.primary} />
              <Text style={[styles.clearLabel, { color: colors.primary }]}>
                {t('openings.filterClear')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchWrap: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagScroll: { flex: 1 },
  tagRow: { gap: 6, paddingVertical: 2 },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 160,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tagDot: { width: 8, height: 8, borderRadius: 4 },
  tagLabel: { fontSize: 12, fontFamily: 'Inter_600SemiBold', flexShrink: 1 },
  clearBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  clearLabel: { fontSize: 12, fontFamily: 'Inter_600SemiBold' },
});
