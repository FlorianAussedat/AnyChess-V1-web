/**
 * Lot 11 — full read-only PGN / sheet consultation before download.
 * Uses the real opening-study engine. No personal side effects.
 */
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { CommunityReadOnlyPgnView } from '@/components/community/CommunityReadOnlyPgnView';
import { CommunityReadOnlySheetView } from '@/components/community/CommunityReadOnlySheetView';
import { getCommunityRemote } from '@/lib/communityRepertoires';
import type { CommunitySide } from '@/lib/communityRepertoires';

export default function CommunityPreviewScreen() {
  const { publicationId, fileId, sheetFolderId } = useLocalSearchParams<{
    publicationId?: string;
    fileId?: string;
    sheetFolderId?: string;
  }>();
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();

  const remote = getCommunityRemote();
  const [pgn, setPgn] = React.useState('');
  const [title, setTitle] = React.useState('');
  const [side, setSide] = React.useState<CommunitySide>('white');
  const [sheet, setSheet] = React.useState<Record<string, unknown> | null>(null);

  React.useEffect(() => {
    void (async () => {
      if (!publicationId) return;
      const pub = await remote.getPublication(publicationId);
      if (!pub) return;
      setSide(pub.side);
      if (fileId) {
        const file = pub.content.files.find((f) => f.id === fileId);
        setPgn(file?.pgnText ?? '');
        setTitle(file?.displayName ?? file?.filename ?? '');
        setSheet(null);
        return;
      }
      if (sheetFolderId) {
        const node = pub.content.sheets.find((s) => s.folderId === sheetFolderId);
        setSheet(node?.sheet ?? null);
        const folder = pub.content.folders.find((f) => f.id === sheetFolderId);
        setTitle(folder?.name ?? t('community.sheetsPreview'));
        setPgn('');
      }
    })();
  }, [publicationId, fileId, sheetFolderId, remote, t]);

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.background,
          paddingTop: insets.contentTop,
          paddingBottom: insets.contentBottom,
        },
      ]}
      testID="community-preview-root"
    >
      <ScreenHeader backTestID="community-preview-back" />
      <Text style={[styles.title, { color: colors.foreground }]}>
        {title || t('community.previewTitle')}
      </Text>
      <Text style={{ color: colors.mutedForeground, marginBottom: 10 }}>
        {t('community.previewReadonly')}
      </Text>
      <ScrollView contentContainerStyle={styles.body}>
        {sheet ? (
          <CommunityReadOnlySheetView sheet={sheet} />
        ) : (
          <CommunityReadOnlyPgnView pgnText={pgn} side={side} />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: DesignTokens.spacing.xl - 2,
  },
  title: {
    fontSize: 20,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  body: {
    paddingBottom: 32,
    gap: 12,
  },
});
