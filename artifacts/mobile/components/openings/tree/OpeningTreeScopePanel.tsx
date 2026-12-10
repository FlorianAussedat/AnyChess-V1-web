/**
 * Lot 13C ter — compact tree filters (camp, reading mode, perimeter, exploration, folder).
 */
import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { OpeningFolderBreadcrumb } from '@/components/openings/OpeningFolderBreadcrumb';
import { DesignTokens } from '@/constants/designTokens';
import {
  isOpeningFolderRoot,
  isUnfiledOpeningFolder,
  listChildFolders,
  type RepertoireFolder,
} from '@/lib/repertoire';
import type { OpeningStatsScopeFilter } from '@/lib/openingStatsDashboard';
import type { OpeningTrainingSide } from '@/lib/openingStats/types';
import {
  OPENING_TREE_PEDAGOGICAL_PERIMETERS,
  OPENING_TREE_READING_MODES,
  TREE_FIRST_TRY_ERROR_COLORS,
  TREE_KNOWLEDGE_COLORS,
  TREE_KNOWLEDGE_ORDER,
  type OpeningTreeExplorationMode,
  type OpeningTreePedagogicalPerimeterId,
  type OpeningTreeReadingMode,
} from '@/lib/openingTree';
import type { PedagogicalStateId } from '@/lib/openingPedagogy';

type SheetId =
  | 'camp'
  | 'reading'
  | 'perimeter'
  | 'exploration'
  | 'folder'
  | null;

function FilterTrigger({
  label,
  value,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  onPress: () => void;
  testID: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      testID={testID}
      style={[
        styles.trigger,
        { borderColor: colors.border, backgroundColor: colors.card },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{ color: colors.mutedForeground, fontSize: 10 }}
      >
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          color: colors.foreground,
          fontSize: 12,
          fontFamily: DesignTokens.typography.weightSemiBold,
        }}
      >
        {value} ▾
      </Text>
    </Pressable>
  );
}

function OptionRow({
  label,
  active,
  onPress,
  testID,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  testID: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      testID={testID}
      style={[
        styles.option,
        {
          borderColor: active ? colors.primary : colors.border,
          backgroundColor: active ? colors.primary : colors.card,
        },
      ]}
    >
      <Text
        style={{
          color: active ? colors.primaryForeground : colors.foreground,
          fontFamily: DesignTokens.typography.weightSemiBold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function OpeningTreeScopePanel({
  exploration,
  onExplorationChange,
  showExploration,
  side,
  onSideChange,
  readingMode,
  onReadingModeChange,
  perimeter,
  onPerimeterChange,
  scope,
  onScopeChange,
  folders,
  knowledgeSummary,
  labels,
}: {
  exploration: OpeningTreeExplorationMode;
  onExplorationChange: (v: OpeningTreeExplorationMode) => void;
  showExploration: boolean;
  side: OpeningTrainingSide;
  onSideChange: (s: OpeningTrainingSide) => void;
  readingMode: OpeningTreeReadingMode;
  onReadingModeChange: (m: OpeningTreeReadingMode) => void;
  perimeter: OpeningTreePedagogicalPerimeterId;
  onPerimeterChange: (p: OpeningTreePedagogicalPerimeterId) => void;
  scope: OpeningStatsScopeFilter;
  onScopeChange: (s: OpeningStatsScopeFilter) => void;
  folders: readonly RepertoireFolder[];
  knowledgeSummary?: { acquired: number; total: number } | null;
  labels: {
    camp: string;
    readingMode: string;
    perimeter: string;
    exploration: string;
    folder: string;
    white: string;
    black: string;
    byBranch: string;
    global: string;
    allFolders: string;
    readingStandard: string;
    readingKnowledge: string;
    readingDifficulty: string;
    perimeterLabels: Record<OpeningTreePedagogicalPerimeterId, string>;
    knowledgeLegend: Record<PedagogicalStateId, string>;
    difficultyLegend: {
      none: string;
      low: string;
      high: string;
      unknown: string;
    };
    knowledgeAcquiredSummary: (acquired: number, total: number) => string;
  };
}) {
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [sheet, setSheet] = useState<SheetId>(null);
  const [browseParentId, setBrowseParentId] = useState<string | null>(null);

  const sideFolders = useMemo(() => {
    const children = listChildFolders(folders, browseParentId, 'manual').filter(
      (f) => f.side === side && !isUnfiledOpeningFolder(f),
    );
    if (browseParentId == null) {
      return children.filter((f) => isOpeningFolderRoot(f));
    }
    return children;
  }, [browseParentId, folders, side]);

  const folderLabel = useMemo(() => {
    if (scope.kind === 'folder') {
      const folder = folders.find((f) => f.id === scope.folderId);
      return folder?.name ?? scope.folderId;
    }
    return labels.allFolders;
  }, [folders, labels.allFolders, scope]);

  const campLabel = side === 'white' ? labels.white : labels.black;
  const readingLabel =
    readingMode === 'knowledge'
      ? labels.readingKnowledge
      : readingMode === 'difficulty'
        ? labels.readingDifficulty
        : labels.readingStandard;
  const perimeterLabel = labels.perimeterLabels[perimeter];
  const explorationLabel =
    exploration === 'global' ? labels.global : labels.byBranch;

  const closeSheet = () => setSheet(null);

  const sheetTitle =
    sheet === 'camp'
      ? labels.camp
      : sheet === 'reading'
        ? labels.readingMode
        : sheet === 'perimeter'
          ? labels.perimeter
          : sheet === 'exploration'
            ? labels.exploration
            : sheet === 'folder'
              ? labels.folder
              : '';

  const sheetBody = (() => {
    if (sheet === 'camp') {
      return (
        <View style={styles.sheetBody} testID="tree-filter-camp-body">
          <OptionRow
            label={labels.white}
            active={side === 'white'}
            onPress={() => {
              onSideChange('white');
              setBrowseParentId(null);
              onScopeChange({ kind: 'all' });
              closeSheet();
            }}
            testID="tree-side-white"
          />
          <OptionRow
            label={labels.black}
            active={side === 'black'}
            onPress={() => {
              onSideChange('black');
              setBrowseParentId(null);
              onScopeChange({ kind: 'all' });
              closeSheet();
            }}
            testID="tree-side-black"
          />
        </View>
      );
    }
    if (sheet === 'reading') {
      const readingLabels: Record<OpeningTreeReadingMode, string> = {
        standard: labels.readingStandard,
        knowledge: labels.readingKnowledge,
        difficulty: labels.readingDifficulty,
      };
      return (
        <View style={styles.sheetBody} testID="tree-reading-mode-bar">
          {OPENING_TREE_READING_MODES.map((mode) => (
            <OptionRow
              key={mode}
              label={readingLabels[mode]}
              active={readingMode === mode}
              onPress={() => {
                onReadingModeChange(mode);
                closeSheet();
              }}
              testID={`tree-reading-${mode}`}
            />
          ))}
        </View>
      );
    }
    if (sheet === 'perimeter') {
      return (
        <ScrollView
          contentContainerStyle={styles.sheetBody}
          testID="tree-filter-perimeter-body"
        >
          {OPENING_TREE_PEDAGOGICAL_PERIMETERS.map((id) => (
            <OptionRow
              key={id}
              label={labels.perimeterLabels[id]}
              active={perimeter === id}
              onPress={() => {
                onPerimeterChange(id);
                closeSheet();
              }}
              testID={`tree-perimeter-${id}`}
            />
          ))}
        </ScrollView>
      );
    }
    if (sheet === 'exploration') {
      return (
        <View style={styles.sheetBody} testID="tree-exploration-mode">
          <OptionRow
            label={labels.byBranch}
            active={exploration === 'branch'}
            onPress={() => {
              onExplorationChange('branch');
              closeSheet();
            }}
            testID="tree-exploration-branch"
          />
          <OptionRow
            label={labels.global}
            active={exploration === 'global'}
            onPress={() => {
              onExplorationChange('global');
              closeSheet();
            }}
            testID="tree-exploration-global"
          />
        </View>
      );
    }
    if (sheet === 'folder') {
      const scopeFolderId = scope.kind === 'folder' ? scope.folderId : null;
      return (
        <ScrollView
          contentContainerStyle={styles.sheetBody}
          testID="tree-repertoire-body"
        >
          <OptionRow
            label={labels.allFolders}
            active={scope.kind === 'all'}
            onPress={() => {
              onScopeChange({ kind: 'all' });
              setBrowseParentId(null);
              closeSheet();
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
          {sideFolders.map((folder) => {
            const hasChildren =
              listChildFolders(folders, folder.id, 'manual').length > 0;
            const active = scopeFolderId === folder.id;
            return (
              <View key={folder.id} style={styles.folderRow}>
                <OptionRow
                  label={folder.name}
                  active={active}
                  onPress={() => {
                    onScopeChange(
                      active
                        ? { kind: 'all' }
                        : { kind: 'folder', folderId: folder.id },
                    );
                    closeSheet();
                  }}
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
                    <Text style={{ color: colors.primary, fontSize: 14 }}>›</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      );
    }
    return null;
  })();

  return (
    <View style={styles.wrap} testID="opening-tree-scope-panel">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.toolbar}
        testID="tree-filter-toolbar"
      >
        <FilterTrigger
          label={labels.camp}
          value={campLabel}
          onPress={() => setSheet('camp')}
          testID="tree-filter-camp"
        />
        <FilterTrigger
          label={labels.readingMode}
          value={readingLabel}
          onPress={() => setSheet('reading')}
          testID="tree-filter-reading"
        />
        <FilterTrigger
          label={labels.perimeter}
          value={perimeterLabel}
          onPress={() => setSheet('perimeter')}
          testID="tree-filter-perimeter"
        />
        {showExploration ? (
          <FilterTrigger
            label={labels.exploration}
            value={explorationLabel}
            onPress={() => setSheet('exploration')}
            testID="tree-filter-exploration"
          />
        ) : null}
        <FilterTrigger
          label={labels.folder}
          value={folderLabel}
          onPress={() => setSheet('folder')}
          testID="tree-filter-folder"
        />
      </ScrollView>

      {readingMode === 'knowledge' && knowledgeSummary && knowledgeSummary.total > 0 ? (
        <Text
          style={{ color: colors.mutedForeground, fontSize: 12 }}
          testID="tree-perimeter-knowledge-summary"
        >
          {labels.knowledgeAcquiredSummary(
            knowledgeSummary.acquired,
            knowledgeSummary.total,
          )}
        </Text>
      ) : null}

      {readingMode === 'knowledge' ? (
        <View style={styles.legend} testID="tree-legend-knowledge">
          {TREE_KNOWLEDGE_ORDER.map((state) => (
            <View key={state} style={styles.legendItem}>
              <View
                style={[
                  styles.swatch,
                  { backgroundColor: TREE_KNOWLEDGE_COLORS[state] },
                ]}
              />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                {labels.knowledgeLegend[state]}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {readingMode === 'difficulty' ? (
        <View style={styles.legend} testID="tree-legend-difficulty">
          {(
            [
              ['none', TREE_FIRST_TRY_ERROR_COLORS.none, labels.difficultyLegend.none],
              ['low', TREE_FIRST_TRY_ERROR_COLORS.low, labels.difficultyLegend.low],
              ['high', TREE_FIRST_TRY_ERROR_COLORS.high, labels.difficultyLegend.high],
              [
                'unknown',
                TREE_FIRST_TRY_ERROR_COLORS.unknown,
                labels.difficultyLegend.unknown,
              ],
            ] as const
          ).map(([key, color, text]) => (
            <View key={key} style={styles.legendItem}>
              <View style={[styles.swatch, { backgroundColor: color }]} />
              <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>
                {text}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <Modal
        visible={sheet != null}
        animationType="slide"
        transparent
        onRequestClose={closeSheet}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.backdrop} onPress={closeSheet} />
          <View
            style={[
              styles.sheet,
              {
                backgroundColor: colors.background,
                paddingBottom: insets.contentBottom + 12,
              },
            ]}
          >
            <Text
              style={{
                color: colors.foreground,
                fontSize: 18,
                fontFamily: DesignTokens.typography.weightSemiBold,
                marginBottom: 12,
              }}
            >
              {sheetTitle}
            </Text>
            {sheetBody}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, flexGrow: 0, flexShrink: 0 },
  toolbar: { gap: 8, paddingVertical: 2, alignItems: 'stretch' },
  trigger: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 92,
    maxWidth: 140,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  sheet: {
    marginTop: 'auto',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingHorizontal: 16,
    paddingTop: 16,
    maxHeight: '70%',
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  sheetBody: { gap: 8, paddingBottom: 8 },
  option: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    minHeight: DesignTokens.minTouchTarget,
    justifyContent: 'center',
  },
  folderRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  drill: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
});