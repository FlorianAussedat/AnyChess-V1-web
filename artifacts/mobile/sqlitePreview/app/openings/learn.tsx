import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import { listGuestOpeningFiles, listGuestOpeningFolders, type GuestOpeningFile } from '@/lib/sqlitePreview/guestOpenings';
import { guestPgnMastery, readGuestMastery } from '@/lib/sqlitePreview/guestMastery';
import { PreviewHeader } from '../../components/PreviewHeader';
import { useGuestCopy } from '../../components/useGuestCopy';

type Row = GuestOpeningFile & { percent: number; mastered: number; total: number };

export default function SqlitePreviewOpeningsLearn() {
  const colors = useColors();
  const router = useRouter();
  const insets = useAppSafeInsets();
  const { t } = useGuestCopy();
  const [rows, setRows] = useState<Row[]>([]);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const mastery = await readGuestMastery();
        await withGuestDatabase(async (db) => {
          const folders = await listGuestOpeningFolders(db);
          const next: Row[] = [];
          for (const folder of folders) {
            for (const file of await listGuestOpeningFiles(db, folder.id)) {
              const view = guestPgnMastery(file.id, file.pgn, mastery);
              next.push({ ...file, percent: view.percentRounded, mastered: view.masteredLines, total: view.totalLines });
            }
          }
          setRows(next);
        });
      })();
    }, []),
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 10 }}
      testID="openings-learn-list"
    >
      <PreviewHeader title={t('openings.learn')} subtitle={t('openings.learnHint')} onBack={() => router.back()} />
      {rows.length === 0 ? (
        <Text style={{ color: colors.mutedForeground }}>{t('openings.noPgnFiles')}</Text>
      ) : null}
      {rows.map((file) => (
        <Pressable key={file.id} onPress={() => router.push(`/openings/${file.id}`)} testID={`opening-${file.id}`}>
          <Text style={{ color: colors.foreground, fontSize: 16 }}>{file.name}</Text>
          <Text style={{ color: colors.mutedForeground }}>{file.mastered}/{file.total} · {file.percent}%</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
