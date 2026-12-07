/**
 * Lot 11 — read-only consultation of a published pedagogical sheet.
 * Renders sections/blocks/positions without writing to personal stores.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import { FolderSheetMarkdown } from '@/components/openings/folderSheet/FolderSheetMarkdown';
import { FolderSheetPositionBoard } from '@/components/openings/folderSheet/FolderSheetPositionBoard';
import type { FolderSheet, FolderSheetBlock } from '@/lib/repertoire/openingFolderSheet';

type Props = {
  sheet: Record<string, unknown> | FolderSheet;
  testID?: string;
};

export function CommunityReadOnlySheetView({
  sheet,
  testID = 'community-readonly-sheet',
}: Props) {
  const colors = useColors();
  const typed = sheet as FolderSheet;
  const sections = Array.isArray(typed.sections) ? typed.sections : [];
  const blocks = (typed.blocks ?? {}) as Record<string, FolderSheetBlock>;

  return (
    <View style={styles.root} testID={testID}>
      {sections.map((section) => (
        <View key={section.id} style={styles.section}>
          <Text style={[styles.heading, { color: colors.foreground }]}>
            {section.title || section.kind}
          </Text>
          {(section.blockIds ?? []).map((blockId) => {
            const block = blocks[blockId];
            if (!block) return null;
            return (
              <View key={blockId} style={styles.block}>
                {block.text ? <FolderSheetMarkdown text={block.text} /> : null}
                {block.position ? (
                  <FolderSheetPositionBoard position={block.position} />
                ) : null}
                {block.reference?.citation ? (
                  <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
                    {block.reference.citation}
                  </Text>
                ) : null}
                {block.reference?.url ? (
                  <Text style={{ color: colors.primary, fontSize: 12 }}>
                    {block.reference.url}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  section: { gap: 8 },
  heading: {
    fontSize: 16,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  block: { gap: 6 },
});
