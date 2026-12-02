/**
 * Separated control zones for the openings tree:
 * A) Display type  B) Repertoire scope  C) Mastery indicators
 */
import React, { useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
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
import type { OpeningExerciseModeId } from '@/lib/openingStats';
import type { OpeningStatsScopeFilter } from '@/lib/openingStatsDashboard';
import type { OpeningTrainingSide } from '@/lib/openingStats/types';
import type { OpeningTreeViewMode } from '@/lib/openingTree';
import { toggleDashboardTag } from '@/lib/openingStatsDashboard';

export function OpeningTreeScopePanel({
  view,
  onViewChange,
  onToggleTheme,
  side,
  onSideChange,
  scope,
  onScopeChange,
  favoritesOnly,
  onFavoritesOnlyChange,
  tagIds,
  tagNames,
  onTagIdsChange,
  folders,
  mode,
  onModeChange,
  showMastery,
  onShowMasteryChange,
  repertoireOpen,
  onRepertoireOpenChange,
  masteryOpen,
  onMasteryOpenChange,
  labels,
}: {
  view: OpeningTreeViewMode;
  onViewChange: (v: OpeningTreeViewMode) => void;
  onToggleTheme: () => void;
  side: OpeningTrainingSide;
  onSideChange: (s: OpeningTrainingSide) => void;
  scope: OpeningStatsScopeFilter;
  onScopeChange: (s: OpeningStatsScopeFilter) => void;
  favoritesOnly: boolean;
  onFavoritesOnlyChange: (v: boolean) => void;
  tagIds: string[];
  tagNames: { id: string; name: string }[];
  onTagIdsChange: (ids: string[]) => void;
  folders: readonly RepertoireFolder[];
  mode: OpeningExerciseModeId;
  onModeChange: (m: OpeningExerciseModeId) => void;
  showMastery: boolean;
  onShowMasteryChange: (v: boolean) => void;
  repertoireOpen: boolean;
  onRepertoireOpenChange: (v: boolean) => void;
  masteryOpen: boolean;
  onMasteryOpenChange: (v: boolean) => void;
  labels: {
    displayType: string;
    switchTheme: string;
    graphic: string;
    list: string;
    repertoire: string;
    mastery: string;
    white: string;
    black: string;
    allFolders: string;
    favorites: string;
    tags: string;
    tagSearch: string;
    reset: string;
    showMastery: string;
    hideMastery: string;
    play: string;
    recite: string;
    review: string;
  };
}) {
  const colors = useColors();
  const [browseParentId, setBrowseParentId] = useState<string | null>(null);
  const [tagQuery, setTagQuery] = useState('');

  const sideFolders = useMemo(() => {
    const children = listChildFolders(folders, browseParentId, 'manual').filter(
      (f) => f.side === side && !isUnfiledOpeningFolder(f),
    );
    if (browseParentId == null) {
      return children.filter((f) => isOpeningFolderRoot(f));
    }
    return children;
  }, [browseParentId, folders, side]);

  const scopeFolderId = scope.kind === 'folder' ? scope.folderId : null;

  const summary = useMemo(() => {
    const sideLabel = side === 'white' ? labels.white : labels.black;
    const bits = [sideLabel];
    if (favoritesOnly) bits.push(labels.favorites);
    if (scope.kind === 'folder') {
      const folder = folders.find((f) => f.id === scope.folderId);
      bits.push(folder?.name ?? scope.folderId);
    } else {
      bits.push(labels.allFolders);
    }
    if (tagIds.length)
      bits.push(
        `${labels.tags}: ${tagIds.map((id) => tagNames.find((tag) => tag.id === id)?.name ?? id).join(', ')}`,
      );
    return bits.join(' · ');
  }, [
    favoritesOnly,
    folders,
    labels.allFolders,
    labels.favorites,
    labels.tags,
    labels.black,
    labels.white,
    scope,
    side,
    tagIds,
    tagNames,
  ]);

  const filteredTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    return tagNames.filter(
      (tag) =>
        !tagIds.includes(tag.id) && (!q || tag.name.toLowerCase().includes(q)),
    );
  }, [tagIds, tagNames, tagQuery]);

  return (
    <View style={styles.wrap} testID="opening-tree-scope-panel">
      <Text style={[styles.zoneTitle, { color: colors.mutedForeground }]}>
        {labels.displayType}
      </Text>
      <View style={styles.row} testID="tree-display-type">
        <OptionChip
          label={labels.graphic}
          active={view === 'graphic'}
          onPress={() => onViewChange('graphic')}
          testID="tree-view-graphic"
        />
        <OptionChip
          label={labels.list}
          active={view === 'vertical'}
          onPress={() => onViewChange('vertical')}
          testID="tree-view-vertical"
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labels.switchTheme}
          style={[styles.theme, { borderColor: colors.border }]}
          onPress={onToggleTheme}
          testID="tree-theme"
        >
          <Text style={{ color: colors.foreground, fontSize: 13 }}>
            {labels.switchTheme}
          </Text>
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${labels.repertoire}. ${summary}`}
        accessibilityState={{ expanded: repertoireOpen }}
        onPress={() => onRepertoireOpenChange(!repertoireOpen)}
        style={[styles.sectionHeader, { borderColor: colors.border }]}
        testID="tree-repertoire-toggle"
      >
        <Text
          style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}
        >
          {labels.repertoire} {repertoireOpen ? '▾' : '▸'}
        </Text>
        {
          <Text
            style={{
              color: colors.mutedForeground,
              fontSize: 12,
              marginTop: 4,
            }}
            numberOfLines={2}
            testID="tree-repertoire-summary"
          >
            {summary}
          </Text>
        }
      </Pressable>

      {repertoireOpen ? (
        <ScrollView
          style={styles.filterScroll}
          contentContainerStyle={styles.sectionBody}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          testID="tree-repertoire-body"
        >
          <View style={styles.row}>
            <OptionChip
              label={labels.white}
              active={side === 'white'}
              onPress={() => {
                onSideChange('white');
                setBrowseParentId(null);
                onScopeChange({ kind: 'all' });
              }}
              testID="tree-side-white"
            />
            <OptionChip
              label={labels.black}
              active={side === 'black'}
              onPress={() => {
                onSideChange('black');
                setBrowseParentId(null);
                onScopeChange({ kind: 'all' });
              }}
              testID="tree-side-black"
            />
          </View>

          <OptionChip
            label={labels.reset}
            active={false}
            onPress={() => {
              onScopeChange({ kind: 'all' });
              onFavoritesOnlyChange(false);
              onTagIdsChange([]);
              setTagQuery('');
              setBrowseParentId(null);
            }}
            testID="tree-filters-reset"
          />
          <OptionChip
            label={labels.allFolders}
            active={
              scope.kind === 'all' && !favoritesOnly && tagIds.length === 0
            }
            onPress={() => {
              onScopeChange({ kind: 'all' });
              onFavoritesOnlyChange(false);
              setBrowseParentId(null);
            }}
            testID="tree-scope-all-folders"
          />

          {browseParentId ? (
            <OpeningFolderBreadcrumb
              folders={folders}
              folderId={browseParentId}
              onNavigateRoot={() => setBrowseParentId(null)}
              onNavigateFolder={(id) => setBrowseParentId(id)}
              testID="tree-folder-breadcrumb"
            />
          ) : null}

          <View style={styles.row}>
            {sideFolders.map((folder) => {
              const hasChildren =
                listChildFolders(folders, folder.id, 'manual').length > 0;
              const active = scopeFolderId === folder.id;
              return (
                <View key={folder.id} style={styles.folderChipWrap}>
                  <OptionChip
                    label={folder.name}
                    active={active}
                    onPress={() =>
                      onScopeChange(
                        active
                          ? { kind: 'all' }
                          : { kind: 'folder', folderId: folder.id },
                      )
                    }
                    testID={`tree-scope-folder-${folder.id}`}
                  />
                  {hasChildren ? (
                    <Pressable
                      onPress={() => setBrowseParentId(folder.id)}
                      accessibilityRole="button"
                      accessibilityLabel={folder.name}
                      style={styles.drill}
                      testID={`tree-scope-folder-drill-${folder.id}`}
                    >
                      <Text style={{ color: colors.primary, fontSize: 12 }}>
                        ›
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>

          <OptionChip
            label={labels.favorites}
            active={favoritesOnly}
            onPress={() => onFavoritesOnlyChange(!favoritesOnly)}
            testID="tree-scope-favorites"
          />

          <Text style={[styles.subLabel, { color: colors.mutedForeground }]}>
            {labels.tags}
          </Text>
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
            testID="tree-tag-search"
          />
          <View style={styles.row}>
            {tagIds.map((id) => (
              <OptionChip
                key={id}
                label={tagNames.find((tag) => tag.id === id)?.name ?? id}
                active
                onPress={() => onTagIdsChange(toggleDashboardTag(tagIds, id))}
                testID={`tree-tag-${id}`}
              />
            ))}
            {filteredTags.map((tag) => (
              <OptionChip
                key={tag.id}
                label={tag.name}
                active={false}
                onPress={() =>
                  onTagIdsChange(toggleDashboardTag(tagIds, tag.id))
                }
                testID={`tree-tag-${tag.id}`}
              />
            ))}
          </View>
        </ScrollView>
      ) : null}

      <Pressable
        onPress={() => onMasteryOpenChange(!masteryOpen)}
        style={[styles.sectionHeader, { borderColor: colors.border }]}
        testID="tree-mastery-toggle"
      >
        <Text
          style={{ color: colors.foreground, fontFamily: 'Inter_600SemiBold' }}
        >
          {labels.mastery} {masteryOpen ? '▾' : '▸'}
        </Text>
      </Pressable>

      {masteryOpen ? (
        <View style={styles.sectionBody} testID="tree-mastery-body">
          <OptionChip
            label={showMastery ? labels.hideMastery : labels.showMastery}
            active={showMastery}
            onPress={() => onShowMasteryChange(!showMastery)}
            testID="tree-mastery-toggle-stats"
          />
          {showMastery ? (
            <View style={styles.row}>
              {(
                [
                  ['play', labels.play],
                  ['review', labels.review],
                  ['recite-line', labels.recite],
                ] as const
              ).map(([id, label]) => (
                <OptionChip
                  key={id}
                  label={label}
                  active={mode === id}
                  onPress={() => onModeChange(id)}
                  testID={`tree-mode-${id}`}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  theme: {
    marginLeft: 'auto',
    minHeight: 44,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
  },
  zoneTitle: {
    fontSize: 11,
    fontFamily: 'Inter_600SemiBold',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  sectionHeader: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  filterScroll: { maxHeight: 180, flexGrow: 0 },
  drill: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBody: { gap: 8, paddingLeft: 4 },
  folderChipWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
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
