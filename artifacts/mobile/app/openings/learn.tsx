import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { useRepertoireLibrary } from '@/hooks/useRepertoireLibrary';
import { usePersonalPgnAccess } from '@/hooks/usePersonalPgnAccess';
import { useOpeningTreeExpanded } from '@/hooks/useOpeningTreeExpanded';
import {
  flattenOpeningTree,
  hasAssignedRepertoireSide,
  isOpeningFolderRoot,
  isUnfiledOpeningFolder,
  openingTreeIndent,
  type RepertoireFolder,
} from '@/lib/repertoire';
import { ScreenHeader } from '@/components/ScreenHeader';
import { GuestLibraryLock } from '@/components/openings/GuestLibraryLock';
import { EclipseSectionHeader } from '@/components/openings/eclipse';
import { sideLabel } from '@/components/RepertoireSidePicker';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

export default function OpeningsLearnScreen() {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop, contentBottom } = useAppSafeInsets();
  const router = useRouter();
  const { ready, folders, getSubtreeFiles, sortMode } = useRepertoireLibrary();
  const access = usePersonalPgnAccess();
  const { expanded, toggle } = useOpeningTreeExpanded();

  const whiteFolders = useMemo(
    () =>
      folders.filter(
        (folder) =>
          folder.side === 'white' && !isUnfiledOpeningFolder(folder) && isOpeningFolderRoot(folder),
      ),
    [folders],
  );
  const blackFolders = useMemo(
    () =>
      folders.filter(
        (folder) =>
          folder.side === 'black' && !isUnfiledOpeningFolder(folder) && isOpeningFolderRoot(folder),
      ),
    [folders],
  );
  const unassignedFolders = useMemo(
    () =>
      folders.filter(
        (folder) =>
          !hasAssignedRepertoireSide(folder.side) &&
          !isUnfiledOpeningFolder(folder) &&
          isOpeningFolderRoot(folder),
      ),
    [folders],
  );
  const unfiledFolders = useMemo(
    () => folders.filter((folder) => isUnfiledOpeningFolder(folder)),
    [folders],
  );

  const openFolder = (folder: RepertoireFolder) => {
    router.push(`/openings/${encodeURIComponent(folder.id)}` as Href);
  };

  const renderSection = (roots: RepertoireFolder[]) => {
    const rows = flattenOpeningTree(folders, [], roots, expanded, sortMode);
    return rows.map((row) => {
      if (row.kind !== 'folder') return null;
      const folder = row.folder;
      const count = row.subtreeFileCount || getSubtreeFiles(folder.id).length;
      const played = isUnfiledOpeningFolder(folder)
        ? t('openings.systemFolder')
        : hasAssignedRepertoireSide(folder.side)
          ? sideLabel(folder.side)
          : t('openings.chooseWhiteOrBlack');
      const label = isUnfiledOpeningFolder(folder) ? t('openings.toClassify') : folder.name;
      return (
        <View
          key={folder.id}
          style={[
            styles.row,
            {
              marginLeft: openingTreeIndent(row.depth),
              borderBottomColor: colors.border,
            },
          ]}
        >
          <Pressable
            onPress={() => toggle(folder.id)}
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
          <Pressable
            onPress={() => openFolder(folder)}
            accessibilityRole="button"
            testID={`learn-folder-${folder.id}`}
            style={({ pressed }) => [styles.openHit, { opacity: pressed ? 0.85 : 1 }]}
          >
            <Ionicons name="folder-outline" size={20} color={colors.primary} />
            <View style={styles.body}>
              <Text style={[styles.name, { color: colors.foreground }]} numberOfLines={2}>
                {label}
              </Text>
              <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                {played}
                {' · '}
                {t('openings.pgnFileCount', { count })}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
          </Pressable>
        </View>
      );
    });
  };

  const sections = [
    { key: 'white', title: t('openings.sectionWhite'), folders: whiteFolders },
    { key: 'black', title: t('openings.sectionBlack'), folders: blackFolders },
    { key: 'unassigned', title: t('openings.sectionUnassigned'), folders: unassignedFolders },
    { key: 'unfiled', title: null, folders: unfiledFolders },
  ].filter((section) => section.folders.length > 0);

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: contentTop,
          paddingBottom: contentBottom,
        },
      ]}
    >
      <ScreenHeader title={t('openings.learn')} />

      {!access.ready || !ready ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : access.locked ? (
        <GuestLibraryLock />
      ) : (
        <ScrollView contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
          {sections.length === 0 ? (
            <Text style={[styles.empty, { color: colors.mutedForeground }]}>
              {t('openings.emptyLead')}
            </Text>
          ) : (
            sections.map((section) => (
              <View key={section.key} style={styles.section}>
                {section.title ? <EclipseSectionHeader title={section.title} /> : null}
                <View style={styles.sectionList}>{renderSection(section.folders)}</View>
              </View>
            ))
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: EclipseFocusTokens.spacing.screenX,
    gap: EclipseFocusTokens.spacing.md,
  },
  list: { gap: EclipseFocusTokens.spacing.xl, paddingBottom: 20 },
  section: { gap: EclipseFocusTokens.spacing.sm },
  sectionList: { gap: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: EclipseFocusTokens.minTouchTarget,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingRight: 4,
  },
  chevronHit: {
    width: EclipseFocusTokens.minTouchTarget,
    height: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: EclipseFocusTokens.minTouchTarget,
  },
  body: { flex: 1, gap: 2, minWidth: 0 },
  name: {
    fontSize: EclipseFocusTokens.typography.itemTitle,
    lineHeight: 21,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  meta: {
    fontSize: EclipseFocusTokens.typography.secondary,
    lineHeight: 18,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  empty: {
    fontSize: EclipseFocusTokens.typography.body,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
    textAlign: 'center',
    paddingVertical: 28,
    lineHeight: 20,
  },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
