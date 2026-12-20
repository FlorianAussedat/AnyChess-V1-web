import React, { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { EclipseMenuTile } from '@/components/openings/eclipse/EclipseMenuTile';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import { listGuestOpeningFiles, listGuestOpeningFolders } from '@/lib/sqlitePreview/guestOpenings';
import { guestPgnMastery, readGuestMastery } from '@/lib/sqlitePreview/guestMastery';
import { PreviewHeader } from '../../components/PreviewHeader';
import { useGuestCopy } from '../../components/useGuestCopy';

export default function SqlitePreviewOpeningsHub() {
  const colors = useColors();
  const router = useRouter();
  const insets = useAppSafeInsets();
  const { t } = useGuestCopy();
  const [summary, setSummary] = useState({ files: 0, mastered: 0, lines: 0 });

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const mastery = await readGuestMastery();
        await withGuestDatabase(async (db) => {
          const folders = await listGuestOpeningFolders(db);
          let files = 0;
          let mastered = 0;
          let lines = 0;
          for (const folder of folders) {
            const rows = await listGuestOpeningFiles(db, folder.id);
            files += rows.length;
            for (const file of rows) {
              const view = guestPgnMastery(file.id, file.pgn, mastery);
              mastered += view.masteredLines;
              lines += view.totalLines;
            }
          }
          setSummary({ files, mastered, lines });
        });
      })();
    }, []),
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 12 }}
      testID="openings-hub"
    >
      <PreviewHeader title={t('openings.manageTitle')} subtitle={t('openings.hubLead')} onBack={() => router.back()} />
      <EclipseMenuTile
        title={t('openings.review')}
        description={t('openings.reviewHint')}
        iconName="play-circle-outline"
        accent="primary"
        testID="openings-review"
        onPress={() => router.push('/openings/learn')}
      />
      <EclipseMenuTile
        title={t('openings.learn')}
        description={t('openings.learnHint')}
        iconName="book-outline"
        testID="openings-learn"
        onPress={() => router.push('/openings/learn')}
      />
      <EclipseMenuTile
        title={t('openings.managePgn')}
        description={t('modes.openings.description')}
        iconName="folder-open-outline"
        testID="openings-manage"
        onPress={() => router.push('/openings/manage')}
      />
      <View>
        <Text style={{ color: colors.mutedForeground }}>
          {summary.files} PGN · {summary.mastered}/{summary.lines} lignes maîtrisées
        </Text>
      </View>
    </ScrollView>
  );
}
