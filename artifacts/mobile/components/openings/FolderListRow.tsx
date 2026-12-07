import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import type { RepertoireFolder } from '@/lib/repertoire';
import { sideLabel } from '@/components/RepertoireSidePicker';
import { EclipseFocusTokens } from '@/constants/eclipseFocusTokens';

type Props = {
  folder: RepertoireFolder;
  fileCount: number;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
};

export function FolderListRow({ folder, fileCount, onOpen, onRename, onDelete }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        {
          borderBottomColor: colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
      testID={`folder-${folder.id}`}
    >
      <Ionicons name="folder-outline" size={20} color={colors.primary} />
      <View style={styles.cardBody}>
        <Text style={[styles.cardTitle, { color: colors.foreground }]}>{folder.name}</Text>
        <Text style={[styles.cardMeta, { color: colors.mutedForeground }]}>
          {fileCount === 0
            ? t('openings.noPgnFiles')
            : t('openings.pgnFileCount', { count: fileCount })}
          {folder.side ? ` · ${sideLabel(folder.side)}` : ''}
        </Text>
      </View>
      <Pressable
        onPress={onRename}
        hitSlop={8}
        style={styles.iconOnly}
        testID={`rename-folder-${folder.id}`}
      >
        <Ionicons name="pencil-outline" size={18} color={colors.mutedForeground} />
      </Pressable>
      <Pressable
        onPress={onDelete}
        hitSlop={8}
        style={styles.iconOnly}
        testID={`delete-folder-${folder.id}`}
      >
        <Ionicons name="trash-outline" size={18} color={colors.destructive} />
      </Pressable>
      <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    minHeight: EclipseFocusTokens.minTouchTarget,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  cardBody: { flex: 1, gap: 2, minWidth: 0 },
  cardTitle: {
    fontSize: 15,
    fontFamily: EclipseFocusTokens.typography.weightSemiBold,
  },
  cardMeta: {
    fontSize: 12,
    fontFamily: EclipseFocusTokens.typography.weightRegular,
  },
  iconOnly: {
    minWidth: EclipseFocusTokens.minTouchTarget,
    minHeight: EclipseFocusTokens.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
