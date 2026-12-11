/**
 * Stable filter chrome for openings statistics.
 * Control rows never participate in flex growth/shrink with the content pane —
 * that was the Pixel crash of period/mode chips during loading.
 */
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTranslation } from '@/hooks/useTranslation';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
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
  lineOptions,
  onResetLineOptions,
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
  lineOptions?: React.ReactNode;
  onResetLineOptions?: () => void;
}) {
  const colors = useColors();
  const { t } = useTranslation();
  const insets = useAppSafeInsets();
  const isLines = section === 'lines';
  const [repertoireOpen, setRepertoireOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const periods = { '7d': labels.period7, '30d': labels.period30, '90d': labels.period90, all: labels.periodAll };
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

  const repertoireControls = (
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
            preventClip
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
          >
            <OptionChip
            preventClip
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
            preventClip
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
            preventClip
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
            preventClip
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

          {isLines ? lineOptions : null}
          <OptionChip
            preventClip
            label={labels.reset}
            active={false}
            onPress={() => {
              onFiltersChange(() => resetOpeningStatsFilters());
              if (isLines) onResetLineOptions?.();
            }}
            testID="stats-filters-reset"
          />
        </View>
  );

  return (
    <View style={styles.chrome} testID="stats-filter-chrome">
      <View style={styles.tabs} accessibilityRole="tablist" testID="stats-section-tabs">
        {(
          [
            ['overview', labels.overview],
            ['progress', labels.progress],
            ['weak', labels.weak],
          ] as const
        ).map(([id, label]) => (
          <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: section === id || (id === 'overview' && section === 'lines') }}
            onPress={() => { setRepertoireOpen(false); setPeriodOpen(false); onSectionChange(id); }} testID={`stats-section-${id}`}
            style={[styles.tab, { backgroundColor: section === id ? colors.primary : 'transparent' }]}>
            <Text style={{ color: section === id ? colors.primaryForeground : colors.foreground, fontSize: 11 }}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>

      {section !== 'progress' && <>
      <View style={styles.toolbar}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: repertoireOpen }}
          onPress={() => { setPeriodOpen(false); setRepertoireOpen(!repertoireOpen); }}
          style={[styles.sectionHeader, { flex: 1, borderColor: colors.border, backgroundColor: colors.card }]}
          testID="stats-repertoire-toggle">
          {isLines ? <Text style={{ color: colors.primary }}>{t('openings.lot12dFilter')}</Text> : null}
          <Text style={{ color: colors.foreground }} testID="stats-repertoire-summary">
            {filters.scope.kind === 'all' && filters.side === 'all' && !filters.favoritesOnly &&
              !filters.tagIds?.length ? labels.allFolders : summary} {isLines ? '' : '▾'}
          </Text>
        </Pressable>
        {!isLines ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: periodOpen }}
          onPress={() => { setRepertoireOpen(false); setPeriodOpen(!periodOpen); }}
          style={[styles.sectionHeader, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Text style={{ color: colors.foreground }}>{periods[filters.period]} ▾</Text>
        </Pressable> : null}
      </View>
      {periodOpen && !isLines && (
        <ScrollView horizontal style={styles.hScroll} contentContainerStyle={styles.filterRow} testID="stats-period-row">
          {(Object.keys(periods) as OpeningStatsPeriodPreset[]).map((id) => (
            <OptionChip key={id} label={periods[id]} preventClip active={filters.period === id}
              onPress={() => { onFiltersChange((f) => ({ ...f, period: id })); setPeriodOpen(false); }}
              testID={`stats-period-${id}`} />
          ))}
        </ScrollView>
      )}

      {repertoireOpen && !isLines ? repertoireControls : null}
      <Modal visible={repertoireOpen && isLines} animationType="slide" onRequestClose={() => setRepertoireOpen(false)}>
        <View style={{ flex: 1, backgroundColor: colors.background, paddingTop: insets.contentTop, paddingBottom: insets.contentBottom }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
            <Text style={{ fontSize: 22, color: colors.foreground }}>{t('openings.lot12dFilter')}</Text>
            {repertoireControls}
            <Pressable accessibilityRole="button" onPress={() => setRepertoireOpen(false)}
              style={[styles.sectionHeader, { backgroundColor: colors.primary, borderColor: colors.primary }]}>
              <Text style={{ color: colors.primaryForeground }}>{t('common.confirm')}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
      </>}
    </View>
  );
}

const styles = StyleSheet.create({
  chrome: {
    flexGrow: 0,
    flexShrink: 0,
    gap: 8,
  },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tab: { flexGrow: 1, minHeight: 44, paddingHorizontal: 5, justifyContent: 'center', alignItems: 'center', borderRadius: 10 },
  toolbar: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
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
