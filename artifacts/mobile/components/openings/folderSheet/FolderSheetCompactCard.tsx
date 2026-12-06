/**
 * Compact pedagogical-sheet access shown at the top of a folder screen.
 * Parent sheets never replace a child folder’s own sheet.
 */
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import {
  folderSheetPreviewLines,
  openingFolderSheetStore,
  sheetHasContent,
  type FolderSheet,
} from '@/lib/repertoire';
import { folderSheetSectionMessageKey } from '@/lib/repertoire/folderSheetLabels';

type Props = {
  folderId: string;
  /** Hide for system unfiled folders. */
  disabled?: boolean;
  testID?: string;
};

export function FolderSheetCompactCard({
  folderId,
  disabled = false,
  testID = 'folder-sheet-compact',
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const router = useRouter();
  const [sheet, setSheet] = useState<FolderSheet | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    void openingFolderSheetStore.ensureLoaded().then(() => {
      if (cancelled) return;
      setSheet(openingFolderSheetStore.getSheet(folderId));
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [folderId]);

  if (disabled || !ready) return null;

  const hasContent = sheetHasContent(sheet);
  const previews = sheet ? folderSheetPreviewLines(sheet, 2) : [];

  const open = (mode: 'view' | 'edit' | 'create') => {
    const q = new URLSearchParams({
      folderId,
      mode: mode === 'create' ? 'edit' : mode,
    });
    if (mode === 'create') q.set('create', '1');
    router.push(`/openings/folder-sheet?${q.toString()}` as Href);
  };

  if (!hasContent) {
    return (
      <Pressable
        onPress={() => open('create')}
        style={[
          styles.card,
          styles.createCard,
          { borderColor: colors.border, backgroundColor: colors.card },
        ]}
        accessibilityRole="button"
        accessibilityLabel={t('openings.folderSheetCompactCreate')}
        testID={`${testID}-create`}
      >
        <Ionicons name="document-text-outline" size={18} color={colors.mutedForeground} />
        <Text style={[styles.createLabel, { color: colors.mutedForeground }]}>
          {t('openings.folderSheetCompactCreate')}
        </Text>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={() => open('view')}
      style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card }]}
      accessibilityRole="button"
      accessibilityLabel={t('openings.folderSheetCompactOpen')}
      testID={testID}
    >
      <View style={styles.header}>
        <Ionicons name="book-outline" size={18} color={colors.primary} />
        <Text style={[styles.title, { color: colors.foreground }]}>
          {t('openings.folderSheet')}
        </Text>
        <Pressable
          onPress={() => open('edit')}
          hitSlop={8}
          style={styles.editHit}
          accessibilityLabel={t('openings.folderSheetEdit')}
          testID={`${testID}-edit`}
        >
          <Ionicons name="create-outline" size={18} color={colors.primary} />
        </Pressable>
      </View>
      {previews.map((line, index) => (
        <Text
          key={`${line.sectionKind}-${index}`}
          style={[styles.preview, { color: colors.mutedForeground }]}
          numberOfLines={2}
        >
          <Text style={{ color: colors.foreground, fontFamily: DesignTokens.typography.weightSemiBold }}>
            {line.sectionTitle?.trim() || t(folderSheetSectionMessageKey(line.sectionKind))}
            {': '}
          </Text>
          {line.text}
        </Text>
      ))}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  createCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  createLabel: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: {
    flex: 1,
    fontSize: 14,
    lineHeight: 18,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  editHit: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  preview: {
    fontSize: 12,
    lineHeight: 17,
    fontFamily: DesignTokens.typography.weightRegular,
  },
});
