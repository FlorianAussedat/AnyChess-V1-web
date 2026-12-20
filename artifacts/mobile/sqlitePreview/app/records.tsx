import React, { useCallback, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import { listGuestOpeningFiles, listGuestOpeningFolders } from '@/lib/sqlitePreview/guestOpenings';
import { guestPgnMastery, readGuestMastery } from '@/lib/sqlitePreview/guestMastery';
import { readGuestProgress, type GuestProgress } from '@/lib/sqlitePreview/guestProgress';
import { PreviewHeader } from '../components/PreviewHeader';

export default function SqlitePreviewRecords() {
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [progress, setProgress] = useState<GuestProgress | null>(null);
  const [mastery, setMastery] = useState({ mastered: 0, lines: 0 });

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        setProgress(await readGuestProgress());
        const document = await readGuestMastery();
        await withGuestDatabase(async (db) => {
          let mastered = 0;
          let lines = 0;
          for (const folder of await listGuestOpeningFolders(db)) {
            for (const file of await listGuestOpeningFiles(db, folder.id)) {
              const view = guestPgnMastery(file.id, file.pgn, document);
              mastered += view.masteredLines;
              lines += view.totalLines;
            }
          }
          setMastery({ mastered, lines });
        });
      })();
    }, []),
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 10 }}
      testID="sqlite-preview-records"
    >
      <PreviewHeader title="Progression" onBack={() => router.back()} />
      <Text style={{ color: colors.foreground }}>Tentatives d’ouverture : {progress?.openingAttempts ?? 0}</Text>
      <Text style={{ color: colors.foreground }}>Lignes terminées : {progress?.openingSuccesses ?? 0}</Text>
      <Text style={{ color: colors.foreground }}>Lignes maîtrisées : {mastery.mastered}/{mastery.lines}</Text>
      <Text style={{ color: colors.foreground }}>Parties classiques terminées : {progress?.classicGames ?? 0}</Text>
    </ScrollView>
  );
}
