/**
 * Stable filter chrome for openings statistics.
 * Control rows never participate in flex growth/shrink with the content pane —
 * that was the Pixel crash of period/mode chips during loading.
 */
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { OptionChip } from '@/components/ui/OptionChip';
import { OpeningFolderBreadcrumb } from '@/components/openings/OpeningFolderBreadcrumb';
import { DesignTokens } from '@/constants/designTokens';
import {
  isOpeningFolderRoot,
  isUnfiledOpeningFolder,
  listChildFolders,
  type RepertoireFolder,
} from '@/lib/repertoire';
import {
  resetOpeningStatsFilters,
  toggleDashboardTag,
  type OpeningStatsDashboardFilters,
  type OpeningStatsModeFilter,
  type OpeningStatsPeriodPreset,
  type OpeningStatsSideFilter,
} from '@/lib/openingStatsDashboard';

export type StatsSectionId = 'overview' | 'progress' | 'lines' | 'weak';

type Labels = {
  nav: string;
  overview: string;
  progress: string;
  lines: string;
  weak: string;
  period: string;
  period7: string;
  period30: string;
  period90: string;
  periodAll: string;
  repertoire: string;
  sideAll: string;
  sideWhite: string;
  sideBlack: string;
  modeAll: string;
  modePlay: string;
  modeRecite: string;
  modeReview: string;
  favorites: string;
  allFolders: string;
  tags: string;
  tagSearch: string;
  reset: string;
};

export function OpeningStatsFilterChrome({
  section,
  onSectionChange,
  filters,
  onFiltersChange,
  folders,
  tagNames,
  labels,
}: {
  section: StatsSectionId;
  onSectionChange: (id: StatsSectionId) => void;
  filters: OpeningStatsDashboardFilters;
  onFiltersChange: (
    updater: (prev: OpeningStatsDashboardFilters) => OpeningStatsDashboardFilters,
  ) => void;
  folders: readonly RepertoireFolder[];
  tagNames: readonly { id: string; name: string }[];
  labels: Labels;
}) {
  const colors = useColors();
  const [repertoireOpen, setRepertoireOpen] = useState(false);
  const [browseParentId, setBrowseParentId] = useState<string | null>(null);
  const [tagQuery, setTagQuery] = useState('');

  const sideFolders = useMemo(() => {
    const side = filters.side;
    const children = listChildFolders(folders, browseParentId, 'manual').filter((f) => {
      if (isUnfiledOpeningFolder(f)) return false;
      if (side === 'all') return true;
      return f.side === side;
    });
    if (browseParentId == null) return children.filter((f) => isOpeningFolderRoot(f));
    return children;
  }, [browseParentId, filters.side, folders]);

  const summary = useMemo(() => {
    const bits: string[] = [];
    bits.push(
      filters.side === 'white'
        ? labels.sideWhite
        : filters.side === 'black'
          ? labels.sideBlack
          : labels.sideAll,
    );
    bits.push(
      filters.mode === 'play'
        ? labels.modePlay
        : filters.mode === 'recite-line'
          ? labels.modeRecite
          : filters.mode === 'review'
            ? labels.modeReview
            : labels.modeAll,
    );
    if (filters.favoritesOnly) bits.push(labels.favorites);
    if (filters.scope.kind === 'folder') {
      const folderId = filters.scope.folderId;
      const folder = folders.find((f) => f.id === folderId);
      bits.push(folder?.name ?? folderId);
    } else {
      bits.push(labels.allFolders);
    }
    const tagCount = filters.tagIds?.length ?? 0;
    if (tagCount) bits.push(`${labels.tags}: ${tagCount}`);
    return bits.join(' · ');
  }, [filters, folders, labels]);

  const filteredTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    if (!q) return tagNames;
    return tagNames.filter((t) => t.name.toLowerCase().includes(q));
  }, [tagNames, tagQuery]);

  return (
    <View style={styles.chrome} testID="stats-filter-chrome">
      <Text style={[styles.zoneTitle, { color: colors.mutedForeground }]}>{labels.nav}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.hScroll}
        contentContainerStyle={styles.filterRow}
        testID="stats-section-tabs"
      >
        {(
          [
            ['overview', labels.overview],
            ['progress', labels.progress],
            ['lines', labels.lines],
            ['weak', labels.weak],
          ] as const
        ).map(([id, label]) => (
          <OptionChip
            key={id}
            label={label}
            active={section === id}
            onPress={() => onSectionChange(id)}
            testID={`stats-section-${id}`}
          />
        ))}
      </ScrollView>

      <Text style={[styles.zoneTitle, { color: colors.mutedForeground }]}>{labels.period}</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.hScroll}
        contentContainerStyle={styles.filterRow}
        testID="stats-period-row"
      >
        {(
          [
            ['7d', labels.period7],
            ['30d', labels.period30],
            ['90d', labels.period90],
            ['all', labels.periodAll],
          ] as const
        ).map(([id, label]) => (
          <OptionChip
            key={id}
            label={label}
            active={filters.period === id}
            onPress={() =>
              onFiltersChange((f) => ({ ...f, period: id as OpeningStatsPeriodPreset }))
            }
            testID={`stats-period-${id}`}
          />
        ))}
      </ScrollView>

      <Pressable
        onPress={() => setRepertoireOpen((v) => !v)}
        style={[styles.sectionHeader, { borderColor: colors.border, backgroundColor: colors.card }]}
        testID="stats-repertoire-toggle"
        accessibilityState={{ expanded: repertoireOpen }}
      >
        <Text style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}>
          {labels.repertoire} {repertoireOpen ? '▾' : '▸'}
        </Text>
        {!repertoireOpen ? (
          <Text
            style={{ color: colors.mutedForeground, fontSize: 12, marginTop: 4 }}
            numberOfLines={2}
            testID="stats-repertoire-summary"
          >
            {summary}
          </Text>
        ) : null}
      </Pressable>

      {repertoireOpen ? (
        <View style={styles.repertoireBody} testID="stats-repertoire-body">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.hScroll}
            contentContainerStyle={styles.filterRow}
            testID="stats-side-row"
          >
            {(
              [
                ['all', labels.sideAll],
                ['white', labels.sideWhite],
                ['black', labels.sideBlack],
              ] as const
            ).map(([id, label]) => (
              <OptionChip
                key={id}
                label={label}
                active={filters.side === id}
                onPress={() => {
                  setBrowseParentId(null);
                  onFiltersChange((f) => ({
                    ...f,
                    side: id as OpeningStatsSideFilter,
                    scope: { kind: 'all' },
                  }));
                }}
                testID={`stats-side-${id}`}
              />
            ))}
          </ScrollView>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.hScroll}
            contentContainerStyle={styles.filterRow}
            testID="stats-mode-row"
          >
            {(
              [
                ['all', labels.modeAll],
                ['play', labels.modePlay],
                ['recite-line', labels.modeRecite],
                ['review', labels.modeReview],
              ] as const
            ).map(([id, label]) => (
              <OptionChip
                key={id}
                label={label}
                active={filters.mode === id}
                onPress={() =>
                  onFiltersChange((f) => ({ ...f, mode: id as OpeningStatsModeFilter }))
                }
                testID={`stats-mode-${id}`}
              />
            ))}
          </ScrollView>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.hScroll}
            contentContainerStyle={styles.filterRow}
          >
            <OptionChip
              label={labels.allFolders}
              active={filters.scope.kind === 'all' && !filters.favoritesOnly}
              onPress={() => {
                setBrowseParentId(null);
                onFiltersChange((f) => ({
                  ...f,
                  scope: { kind: 'all' },
                  favoritesOnly: false,
                }));
              }}
              testID="stats-scope-all-folders"
            />
            <OptionChip
              label={labels.favorites}
              active={!!filters.favoritesOnly}
              onPress={() =>
                onFiltersChange((f) => ({
                  ...f,
                  favoritesOnly: !f.favoritesOnly,
                }))
              }
              testID="stats-scope-favorites"
            />
          </ScrollView>

          {browseParentId ? (
            <OpeningFolderBreadcrumb
              folders={folders}
              folderId={browseParentId}
              onNavigateRoot={() => setBrowseParentId(null)}
              onNavigateFolder={(id) => setBrowseParentId(id)}
              testID="stats-folder-breadcrumb"
            />
          ) : null}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.hScroll}
            contentContainerStyle={styles.filterRow}
            testID="stats-folder-row"
          >
            {sideFolders.map((folder) => {
              const hasChildren = listChildFolders(folders, folder.id, 'manual').length > 0;
              const active =
                filters.scope.kind === 'folder' && filters.scope.folderId === folder.id;
              return (
                <View key={folder.id} style={styles.folderChipWrap}>
                  <OptionChip
                    label={folder.name}
                    active={active}
                    onPress={() =>
                      onFiltersChange((f) => ({
                        ...f,
                        scope:
                          active
                            ? { kind: 'all' }
                            : { kind: 'folder', folderId: folder.id },
                      }))
                    }
                    testID={`stats-scope-folder-${folder.id}`}
                  />
                  {hasChildren ? (
                    <Pressable
                      onPress={() => setBrowseParentId(folder.id)}
                      hitSlop={8}
                      testID={`stats-scope-folder-drill-${folder.id}`}
                      style={styles.drill}
                    >
                      <Text style={{ color: colors.primary, fontSize: 14 }}>›</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </ScrollView>

          <Text style={[styles.subLabel, { color: colors.mutedForeground }]}>{labels.tags}</Text>
          <TextInput
            value={tagQuery}
            onChangeText={setTagQuery}
            placeholder={labels.tagSearch}
            placeholderTextColor={colors.mutedForeground}
            style={[
              styles.tagSearch,
              {
                borderColor: colors.border,
                color: colors.foreground,
                backgroundColor: colors.card,
              },
            ]}
            testID="stats-tag-search"
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.hScroll}
            contentContainerStyle={styles.filterRow}
            testID="stats-tag-row"
          >
            {filteredTags.map((tag) => (
              <OptionChip
                key={tag.id}
                label={tag.name}
                active={filters.tagIds?.includes(tag.id) ?? false}
                onPress={() =>
                  onFiltersChange((f) => ({
                    ...f,
                    tagIds: toggleDashboardTag(f.tagIds ?? [], tag.id),
                  }))
                }
                testID={`stats-scope-tag-${tag.id}`}
              />
            ))}
          </ScrollView>

          <OptionChip
            label={labels.reset}
            active={false}
            onPress={() => onFiltersChange(() => resetOpeningStatsFilters())}
            testID="stats-filters-reset"
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chrome: {
    flexGrow: 0,
    flexShrink: 0,
    gap: 8,
  },
  zoneTitle: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  hScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  filterRow: {
    gap: 8,
    paddingVertical: 2,
    paddingRight: 8,
    alignItems: 'center',
    minHeight: DesignTokens.minTouchTarget,
  },
  sectionHeader: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  repertoireBody: { gap: 8, paddingLeft: 2 },
  folderChipWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  drill: {
    minWidth: 28,
    minHeight: DesignTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subLabel: { fontSize: 12, fontFamily: 'Inter_500Medium' },
  tagSearch: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: DesignTokens.minTouchTarget,
    fontSize: 14,
  },
});
