/**
 * Compact breadcrumb for openings folder navigation (learn / manage drill).
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import {
  isUnfiledOpeningFolder,
  openingFolderBreadcrumb,
  type RepertoireFolder,
} from '@/lib/repertoire';

type Props = {
  folders: readonly RepertoireFolder[];
  folderId: string;
  onNavigateRoot: () => void;
  onNavigateFolder: (folderId: string) => void;
  testID?: string;
};

export function OpeningFolderBreadcrumb({
  folders,
  folderId,
  onNavigateRoot,
  onNavigateFolder,
  testID = 'opening-breadcrumb',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const crumbs = openingFolderBreadcrumb(folders, folderId, {
    unfiledLabel: t('openings.toClassify'),
  });
  if (crumbs.length === 0) return null;

  const root = folders.find((f) => f.id === folderId);
  const rootSide =
    root && !isUnfiledOpeningFolder(root) && root.side
      ? root.side === 'white'
        ? t('openings.sectionWhite')
        : t('openings.sectionBlack')
      : t('openings.repertoire');

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      testID={testID}
    >
      <Pressable
        onPress={onNavigateRoot}
        hitSlop={6}
        style={styles.crumb}
        accessibilityRole="button"
        accessibilityLabel={t('openings.breadcrumbRoot')}
        testID={`${testID}-root`}
      >
        <Ionicons name="home-outline" size={14} color={colors.primary} />
        <Text style={[styles.crumbText, { color: colors.primary }]} numberOfLines={1}>
          {rootSide}
        </Text>
      </Pressable>
      {crumbs.map((crumb) => (
        <View key={crumb.id} style={styles.crumbGroup}>
          <Ionicons name="chevron-forward" size={12} color={colors.mutedForeground} />
          {crumb.current ? (
            <Text
              style={[styles.crumbText, styles.current, { color: colors.foreground }]}
              numberOfLines={1}
              testID={`${testID}-current`}
            >
              {crumb.name}
            </Text>
          ) : (
            <Pressable
              onPress={() => onNavigateFolder(crumb.id)}
              hitSlop={6}
              style={styles.crumb}
              accessibilityRole="button"
              testID={`${testID}-${crumb.id}`}
            >
              <Text style={[styles.crumbText, { color: colors.primary }]} numberOfLines={1}>
                {crumb.name}
              </Text>
            </Pressable>
          )}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    minHeight: 36,
  },
  crumbGroup: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 160 },
  crumb: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 140 },
  crumbText: { fontSize: 12, lineHeight: 16, fontFamily: 'Inter_500Medium' },
  current: { fontFamily: 'Inter_600SemiBold', maxWidth: 140 },
});
