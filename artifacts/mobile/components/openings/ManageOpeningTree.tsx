/**
 * Expandable openings tree for Gérer.
 * One scroll parent: rows indent in place, folders stay above studies.
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import {
  dropIndexFromPointer,
  type OpeningDragRowFrame,
} from '@/lib/repertoire/openingDragIndex';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { RepertoireSidePicker, sideLabel } from '@/components/RepertoireSidePicker';
import { requestPgnExport } from '@/lib/files/presentChessExport';
import {
  cachedTrainingPathsForPgn,
  flattenOpeningTree,
  hasAssignedRepertoireSide,
  isUnfiledOpeningFolder,
  openingTreeIndent,
  pgnFileDisplayName,
  siblingFoldersAtParent,
  type OpeningLibrarySortMode,
  type RepertoireFolder,
  type RepertoireSide,
  type StoredPgnFile,
} from '@/lib/repertoire';
import { OpeningReorderHandle } from '@/components/openings/OpeningReorderHandle';

export type ManageTreeTagLabel = { id: string; name: string; color?: string };

const MAX_TAG_CHIPS = 3;

type Props = {
  roots: RepertoireFolder[];
  folders: RepertoireFolder[];
  files: StoredPgnFile[];
  expanded: ReadonlySet<string>;
  onToggle: (folderId: string) => void;
  sortMode: OpeningLibrarySortMode;
  selecting: boolean;
  selectedFileIds: ReadonlySet<string>;
  selectedFolderIds: ReadonlySet<string>;
  onToggleSelectedFile: (fileId: string) => void;
  onToggleSelectedFolder: (folderId: string) => void;
  onCreateSubfolder: (folder: RepertoireFolder) => void;
  onRenameFolder: (folder: RepertoireFolder) => void;
  onMoveFolder: (folder: RepertoireFolder) => void;
  onDeleteFolder: (folder: RepertoireFolder) => void;
  onDuplicateFolder?: (folder: RepertoireFolder) => void;
  onPublishFolder?: (folder: RepertoireFolder) => void;
  onReorderFolder: (folder: RepertoireFolder, direction: 'up' | 'down') => void;
  onReorderFile: (file: StoredPgnFile, direction: 'up' | 'down') => void;
  onReorderFolderToIndex: (folder: RepertoireFolder, toIndex: number) => void;
  onReorderFileToIndex: (file: StoredPgnFile, toIndex: number) => void;
  onDragActiveChange?: (active: boolean) => void;
  onDragMove?: (absoluteY: number) => void;
  onSetSide: (folderId: string, side: RepertoireSide) => void;
  onSetFolderEnabled: (folderId: string, enabled: boolean) => void;
  onSetFileEnabled: (fileId: string, enabled: boolean) => void;
  onRenameFile: (file: StoredPgnFile) => void;
  onMoveFile: (file: StoredPgnFile) => void;
  onDeleteFile: (file: StoredPgnFile) => void;
  isFavorite?: (fileId: string) => boolean;
  onToggleFavorite?: (file: StoredPgnFile) => void;
  /** Resolved tag labels for one file (chips under the name). */
  tagLabels?: (fileId: string) => ManageTreeTagLabel[];
  onDuplicateFile?: (file: StoredPgnFile) => void;
  onManageTags?: (file: StoredPgnFile) => void;
  /** Hide drag / arrow reordering (e.g. while a filter shows a subset of siblings). */
  reorderDisabled?: boolean;
};

export function ManageOpeningTree({
  roots,
  folders,
  files,
  expanded,
  onToggle,
  sortMode,
  selecting,
  selectedFileIds,
  selectedFolderIds,
  onToggleSelectedFile,
  onToggleSelectedFolder,
  onCreateSubfolder,
  onRenameFolder,
  onMoveFolder,
  onDeleteFolder,
  onDuplicateFolder,
  onPublishFolder,
  onReorderFolder,
  onReorderFile,
  onReorderFolderToIndex,
  onReorderFileToIndex,
  onDragActiveChange,
  onDragMove,
  onSetSide,
  onSetFolderEnabled,
  onSetFileEnabled,
  onRenameFile,
  onMoveFile,
  onDeleteFile,
  isFavorite,
  onToggleFavorite,
  tagLabels,
  onDuplicateFile,
  onManageTags,
  reorderDisabled = false,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const manual = sortMode === 'manual' && !reorderDisabled;
  const rowRefs = useRef<Record<string, View | null>>({});
  const rowFramesRef = useRef<Record<string, OpeningDragRowFrame>>({});
  const [, setFrameTick] = useState(0);
  const measureRow = useCallback((id: string) => {
    const node = rowRefs.current[id];
    if (!node || typeof node.measureInWindow !== 'function') return;
    node.measureInWindow((_x, pageY, _w, height) => {
      if (!(height > 0) || !Number.isFinite(pageY)) return;
      const current = rowFramesRef.current[id];
      if (current && current.pageY === pageY && current.height === height) return;
      rowFramesRef.current = {
        ...rowFramesRef.current,
        [id]: { pageY, height },
      };
      setFrameTick((tick) => tick + 1);
    });
  }, []);
  const rows = useMemo(
    () => flattenOpeningTree(folders, files, roots, expanded, sortMode),
    [expanded, files, folders, roots, sortMode],
  );

  return (
    <View style={styles.list}>
      {rows.map((row) => {
        if (row.kind === 'file') {
          const folder = folders.find((item) => item.id === row.file.folderId);
          if (!folder) return null;
          const file = row.file;
          const active = folder.enabled !== false && file.enabled !== false;
          const name = pgnFileDisplayName(file);
          const selected = selectedFileIds.has(file.id);
          const favorite = isFavorite?.(file.id) === true;
          const fileTags = tagLabels?.(file.id) ?? [];
          return (
            <View
              key={file.id}
              ref={(node) => {
                rowRefs.current[file.id] = node;
              }}
              onLayout={() => measureRow(file.id)}
              style={[
                styles.pgnRow,
                {
                  borderColor: selected ? colors.primary : colors.border,
                  backgroundColor: selected ? colors.accent : colors.secondary,
                  marginLeft: openingTreeIndent(row.depth),
                },
              ]}
              testID={`manage-pgn-${file.id}`}
            >
              <View style={styles.pgnTop}>
                {selecting ? (
                  <Pressable
                    onPress={() => onToggleSelectedFile(file.id)}
                    hitSlop={8}
                    style={styles.checkHit}
                    testID={`select-pgn-${file.id}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                  >
                    <Ionicons
                      name={selected ? 'checkbox' : 'square-outline'}
                      size={22}
                      color={selected ? colors.primary : colors.mutedForeground}
                    />
                  </Pressable>
                ) : (
                  <Ionicons name="document-text-outline" size={18} color={colors.primary} />
                )}
                <View style={styles.pgnMain}>
                  <Text style={[styles.pgnName, { color: colors.foreground }]} numberOfLines={2}>
                    {name}
                  </Text>
                  <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                    {active ? t('openings.folderActive') : t('openings.folderInactive')}
                    {' · '}
                    {t('openings.linesShort', {
                      count: cachedTrainingPathsForPgn(file.pgnText).length,
                    })}
                  </Text>
                  {fileTags.length > 0 || onManageTags ? (
                    <Pressable
                      onPress={onManageTags ? () => onManageTags(file) : undefined}
                      disabled={!onManageTags}
                      accessibilityRole={onManageTags ? 'button' : undefined}
                      accessibilityLabel={t('openings.tags')}
                      hitSlop={4}
                      style={styles.tagRow}
                      testID={`manage-pgn-tags-${file.id}`}
                    >
                      {fileTags.slice(0, MAX_TAG_CHIPS).map((tag) => (
                        <View
                          key={tag.id}
                          style={[
                            styles.tagChip,
                            { borderColor: colors.border, backgroundColor: colors.card },
                          ]}
                        >
                          {tag.color ? (
                            <View style={[styles.tagDot, { backgroundColor: tag.color }]} />
                          ) : null}
                          <Text
                            numberOfLines={1}
                            style={[styles.tagText, { color: colors.foreground }]}
                          >
                            {tag.name}
                          </Text>
                        </View>
                      ))}
                      {fileTags.length > MAX_TAG_CHIPS ? (
                        <Text style={[styles.tagText, { color: colors.mutedForeground }]}>
                          {`+${fileTags.length - MAX_TAG_CHIPS}`}
                        </Text>
                      ) : null}
                      {fileTags.length === 0 && onManageTags ? (
                        <View style={styles.tagAdd}>
                          <Ionicons
                            name="pricetag-outline"
                            size={12}
                            color={colors.mutedForeground}
                          />
                          <Text style={[styles.tagText, { color: colors.mutedForeground }]}>
                            {t('openings.tags')}
                          </Text>
                        </View>
                      ) : null}
                    </Pressable>
                  ) : null}
                </View>
                {onToggleFavorite ? (
                  <Pressable
                    onPress={() => onToggleFavorite(file)}
                    hitSlop={10}
                    style={styles.starHit}
                    testID={`manage-pgn-favorite-${file.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={
                      favorite ? t('openings.favoriteA11yOn') : t('openings.favoriteA11yOff')
                    }
                  >
                    <Ionicons
                      name={favorite ? 'star' : 'star-outline'}
                      size={18}
                      color={favorite ? colors.primary : colors.mutedForeground}
                    />
                  </Pressable>
                ) : null}
                <Switch
                  value={file.enabled !== false}
                  onValueChange={(value) => onSetFileEnabled(file.id, value)}
                  testID={`toggle-pgn-${file.id}`}
                />
              </View>
              <View style={styles.pgnActions}>
                {manual && !selecting ? (
                  <>
                    {(() => {
                      const siblings = files
                        .filter((f) => f.folderId === file.folderId)
                        .sort(
                          (a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0) || a.id.localeCompare(b.id),
                        );
                      const siblingIndex = Math.max(
                        0,
                        siblings.findIndex((f) => f.id === file.id),
                      );
                      return (
                        <OpeningReorderHandle
                          enabled
                          siblingCount={siblings.length}
                          resolveDropIndex={(absoluteY, translationY) =>
                            dropIndexFromPointer(
                              absoluteY,
                              translationY,
                              siblingIndex,
                              siblings.length,
                              siblings.map((item) => rowFramesRef.current[item.id] ?? null),
                            )
                          }
                          onDragStart={() => {
                            for (const item of siblings) measureRow(item.id);
                            onDragActiveChange?.(true);
                          }}
                          onDragMove={onDragMove}
                          onDragEnd={(toIndex) => {
                            onDragActiveChange?.(false);
                            onReorderFileToIndex(file, toIndex);
                          }}
                          testID={`drag-pgn-${file.id}`}
                        />
                      );
                    })()}
                    <Pressable
                      onPress={() => onReorderFile(file, 'up')}
                      hitSlop={8}
                      style={styles.iconHit}
                      testID={`reorder-pgn-up-${file.id}`}
                      accessibilityLabel={t('openings.reorderUp')}
                    >
                      <Ionicons name="chevron-up" size={18} color={colors.mutedForeground} />
                    </Pressable>
                    <Pressable
                      onPress={() => onReorderFile(file, 'down')}
                      hitSlop={8}
                      style={styles.iconHit}
                      testID={`reorder-pgn-down-${file.id}`}
                      accessibilityLabel={t('openings.reorderDown')}
                    >
                      <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
                    </Pressable>
                  </>
                ) : null}
                <Pressable
                  onPress={() =>
                    router.push(`/openings/study?fileId=${encodeURIComponent(file.id)}` as Href)
                  }
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`view-pgn-${file.id}`}
                  accessibilityLabel={t('openings.viewPgn')}
                >
                  <Ionicons name="eye-outline" size={18} color={colors.primary} />
                </Pressable>
                <Pressable
                  onPress={() =>
                    router.push(`/openings/annotate?fileId=${encodeURIComponent(file.id)}` as Href)
                  }
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`annotate-pgn-${file.id}`}
                  accessibilityLabel={t('openings.annotatePgn')}
                >
                  <Ionicons name="create-outline" size={18} color={colors.primary} />
                </Pressable>
                <Pressable
                  onPress={() => onRenameFile(file)}
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`rename-pgn-${file.id}`}
                >
                  <Ionicons name="pencil-outline" size={18} color={colors.mutedForeground} />
                </Pressable>
                <Pressable
                  onPress={() => onMoveFile(file)}
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`move-pgn-${file.id}`}
                >
                  <Ionicons name="folder-outline" size={18} color={colors.mutedForeground} />
                </Pressable>
                {onDuplicateFile ? (
                  <Pressable
                    onPress={() => onDuplicateFile(file)}
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`duplicate-pgn-${file.id}`}
                    accessibilityLabel={t('openings.duplicateLine')}
                  >
                    <Ionicons name="copy-outline" size={18} color={colors.mutedForeground} />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => void requestPgnExport(file.filename, file.pgnText)}
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`export-pgn-${file.id}`}
                  accessibilityLabel={t('openings.exportPgn')}
                >
                  <Ionicons name="download-outline" size={18} color={colors.mutedForeground} />
                </Pressable>
                <Pressable
                  onPress={() => onDeleteFile(file)}
                  hitSlop={8}
                  style={styles.iconHit}
                  testID={`delete-pgn-${file.id}`}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.destructive} />
                </Pressable>
              </View>
            </View>
          );
        }

        const folder = row.folder;
        const unfiled = isUnfiledOpeningFolder(folder);
        const folderOn = folder.enabled !== false;
        const label = unfiled ? t('openings.toClassify') : folder.name;
        const selectedFolder = selectedFolderIds.has(folder.id);
        return (
          <View
            key={folder.id}
            ref={(node) => {
              rowRefs.current[folder.id] = node;
            }}
            onLayout={() => measureRow(folder.id)}
            style={[
              styles.folderCard,
              {
                backgroundColor: selectedFolder ? colors.accent : colors.card,
                borderColor: selectedFolder ? colors.primary : colors.border,
                marginLeft: openingTreeIndent(row.depth),
              },
            ]}
            testID={`manage-folder-${folder.id}`}
          >
            <View style={[styles.folderHeader, unfiled ? styles.compactFolderHeader : null]}>
              {selecting && !unfiled ? (
                <Pressable
                  onPress={() => onToggleSelectedFolder(folder.id)}
                  hitSlop={8}
                  style={styles.checkHit}
                  testID={`select-folder-${folder.id}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selectedFolder }}
                >
                  <Ionicons
                    name={selectedFolder ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={selectedFolder ? colors.primary : colors.mutedForeground}
                  />
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => onToggle(folder.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: row.expanded }}
                  accessibilityLabel={
                    row.expanded
                      ? t('openings.collapseFolder', { name: label })
                      : t('openings.expandFolder', { name: label })
                  }
                  hitSlop={6}
                  style={styles.chevronHit}
                  testID={`folder-expand-${folder.id}`}
                >
                  <Ionicons
                    name={row.expanded ? 'chevron-down' : 'chevron-forward'}
                    size={18}
                    color={colors.mutedForeground}
                  />
                </Pressable>
              )}
              <Pressable
                onPress={() => onToggle(folder.id)}
                accessibilityRole="button"
                style={styles.folderMain}
              >
                <View style={[styles.folderIcon, { backgroundColor: colors.primary }]}>
                  <Ionicons name="folder" size={20} color={colors.primaryForeground} />
                </View>
                <View style={styles.folderBody}>
                  <Text
                    style={[styles.folderName, { color: colors.foreground }]}
                    numberOfLines={2}
                  >
                    {label}
                  </Text>
                  <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                    {unfiled
                      ? t('openings.pgnFileCount', { count: row.directFileCount })
                      : hasAssignedRepertoireSide(folder.side)
                        ? sideLabel(folder.side)
                        : t('openings.chooseWhiteOrBlack')}
                    {!unfiled ? ' · ' : ''}
                    {!unfiled
                      ? t('openings.treeContents', {
                          folders: row.directFolderCount,
                          files: row.directFileCount,
                        })
                      : ''}
                    {!unfiled && row.subtreeFileCount > 0 ? (
                      <>
                        {' · '}
                        {t('openings.subtreeLines', { count: row.subtreeLineCount })}
                      </>
                    ) : null}
                  </Text>
                </View>
              </Pressable>
            </View>

            {unfiled && row.expanded ? (
              <Text style={[styles.hint, { color: colors.mutedForeground }]} testID="openings-unfiled-hint">
                {t('openings.unfiledHint')}
              </Text>
            ) : null}
            {!unfiled && !hasAssignedRepertoireSide(folder.side) ? (
              <Text
                style={[styles.hint, { color: colors.destructive }]}
                testID={`manage-folder-classify-${folder.id}`}
              >
                {t('openings.unassignedSideHint')}
              </Text>
            ) : null}

            {!unfiled && row.expanded ? (
              <View style={styles.folderTools}>
                {row.depth === 0 ? (
                  <RepertoireSidePicker
                    value={folder.side ?? null}
                    onChange={(side) => onSetSide(folder.id, side)}
                  />
                ) : null}
                <View style={styles.toolRow}>
                  <Text style={[styles.meta, { color: colors.foreground, flex: 1 }]}>
                    {t('openings.toggleReview')}
                  </Text>
                  <Switch
                    value={folderOn}
                    onValueChange={(value) => onSetFolderEnabled(folder.id, value)}
                    testID={`toggle-folder-${folder.id}`}
                  />
                  {manual && !selecting ? (
                    <>
                      {(() => {
                        const siblings = siblingFoldersAtParent(
                          folders,
                          folder.parentId ?? null,
                          folder.side,
                        ).sort(
                          (a, b) =>
                            (a.sortIndex ?? 0) - (b.sortIndex ?? 0) || a.id.localeCompare(b.id),
                        );
                        const siblingIndex = Math.max(
                          0,
                          siblings.findIndex((f) => f.id === folder.id),
                        );
                        return (
                          <OpeningReorderHandle
                            enabled
                            siblingCount={siblings.length}
                            resolveDropIndex={(absoluteY, translationY) =>
                              dropIndexFromPointer(
                                absoluteY,
                                translationY,
                                siblingIndex,
                                siblings.length,
                                siblings.map((item) => rowFramesRef.current[item.id] ?? null),
                              )
                            }
                            onDragStart={() => {
                              for (const item of siblings) measureRow(item.id);
                              onDragActiveChange?.(true);
                            }}
                            onDragMove={onDragMove}
                            onDragEnd={(toIndex) => {
                              onDragActiveChange?.(false);
                              onReorderFolderToIndex(folder, toIndex);
                            }}
                            testID={`drag-folder-${folder.id}`}
                          />
                        );
                      })()}
                      <Pressable
                        onPress={() => onReorderFolder(folder, 'up')}
                        hitSlop={8}
                        style={styles.iconHit}
                        testID={`reorder-folder-up-${folder.id}`}
                        accessibilityLabel={t('openings.reorderUp')}
                      >
                        <Ionicons name="chevron-up" size={18} color={colors.mutedForeground} />
                      </Pressable>
                      <Pressable
                        onPress={() => onReorderFolder(folder, 'down')}
                        hitSlop={8}
                        style={styles.iconHit}
                        testID={`reorder-folder-down-${folder.id}`}
                        accessibilityLabel={t('openings.reorderDown')}
                      >
                        <Ionicons name="chevron-down" size={18} color={colors.mutedForeground} />
                      </Pressable>
                    </>
                  ) : null}
                  <Pressable
                    onPress={() => onCreateSubfolder(folder)}
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`create-subfolder-${folder.id}`}
                    accessibilityLabel={t('openings.createSubfolder')}
                  >
                    <Ionicons name="add" size={20} color={colors.primary} />
                  </Pressable>
                  <Pressable
                    onPress={() => onMoveFolder(folder)}
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`move-folder-${folder.id}`}
                    accessibilityLabel={t('openings.moveFolder')}
                  >
                    <Ionicons name="arrow-forward" size={18} color={colors.mutedForeground} />
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      router.push(
                        `/openings/folder-sheet?folderId=${encodeURIComponent(folder.id)}&mode=view` as Href,
                      )
                    }
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`folder-sheet-${folder.id}`}
                    accessibilityLabel={t('openings.folderSheet')}
                  >
                    <Ionicons name="book-outline" size={18} color={colors.primary} />
                  </Pressable>
                  {onPublishFolder ? (
                    <Pressable
                      onPress={() => onPublishFolder(folder)}
                      hitSlop={8}
                      style={styles.iconHit}
                      testID={`publish-folder-${folder.id}`}
                      accessibilityLabel={t('community.publishAction')}
                    >
                      <Ionicons name="cloud-upload-outline" size={18} color={colors.primary} />
                    </Pressable>
                  ) : null}
                  {onDuplicateFolder ? (
                    <Pressable
                      onPress={() => onDuplicateFolder(folder)}
                      hitSlop={8}
                      style={styles.iconHit}
                      testID={`duplicate-folder-${folder.id}`}
                      accessibilityLabel={t('openings.duplicateFolder')}
                    >
                      <Ionicons name="copy-outline" size={18} color={colors.mutedForeground} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => onRenameFolder(folder)}
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`rename-folder-${folder.id}`}
                  >
                    <Ionicons name="pencil-outline" size={18} color={colors.mutedForeground} />
                  </Pressable>
                  <Pressable
                    onPress={() => onDeleteFolder(folder)}
                    hitSlop={8}
                    style={styles.iconHit}
                    testID={`delete-folder-${folder.id}`}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.destructive} />
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  folderCard: { borderRadius: 14, borderWidth: 1, padding: 10, gap: 8 },
  folderHeader: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48 },
  compactFolderHeader: { minHeight: 48 },
  chevronHit: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  folderIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderBody: { flex: 1, gap: 2, minWidth: 0 },
  folderName: { fontSize: 15, lineHeight: 20, fontFamily: 'Inter_600SemiBold' },
  meta: { fontSize: 12, lineHeight: 16, fontFamily: 'Inter_400Regular' },
  hint: { fontSize: 12, fontFamily: 'Inter_400Regular', lineHeight: 17 },
  folderTools: { gap: 8 },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pgnRow: { borderRadius: 10, borderWidth: 1, padding: 10, gap: 8 },
  pgnTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pgnMain: { flex: 1, gap: 2, minWidth: 0 },
  pgnName: { fontSize: 14, lineHeight: 18, fontFamily: 'Inter_600SemiBold' },
  pgnActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  starHit: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, paddingTop: 2 },
  tagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 110,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  tagDot: { width: 6, height: 6, borderRadius: 3 },
  tagText: { fontSize: 11, lineHeight: 14, fontFamily: 'Inter_500Medium', flexShrink: 1 },
  tagAdd: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  checkHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
