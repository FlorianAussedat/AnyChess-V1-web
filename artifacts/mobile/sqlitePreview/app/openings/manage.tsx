import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import {
  createGuestOpeningFolder,
  importGuestOpeningPgn,
  listGuestOpeningFiles,
  listGuestOpeningFolders,
  type GuestOpeningFile,
  type GuestOpeningFolder,
} from '@/lib/sqlitePreview/guestOpenings';
import { sqlitePreviewFailureKind } from '@/lib/sqlitePreview/errors';
import { PreviewHeader } from '../../components/PreviewHeader';
import { useGuestCopy } from '../../components/useGuestCopy';

export default function SqlitePreviewOpeningsManage() {
  const colors = useColors();
  const router = useRouter();
  const insets = useAppSafeInsets();
  const { t } = useGuestCopy();
  const [folders, setFolders] = useState<GuestOpeningFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [files, setFiles] = useState<GuestOpeningFile[]>([]);
  const [folderName, setFolderName] = useState('');
  const [lineName, setLineName] = useState('');
  const [pgn, setPgn] = useState('1. e4 e5 2. Nf3 Nc6 3. Bb5');
  const [inputError, setInputError] = useState<string | null>(null);

  const reload = useCallback(async (next?: string | null) => {
    await withGuestDatabase(async (db) => {
      const nextFolders = await listGuestOpeningFolders(db);
      const chosen = next ?? folderId ?? nextFolders[0]?.id ?? null;
      setFolders(nextFolders);
      setFolderId(chosen);
      setFiles(chosen ? await listGuestOpeningFiles(db, chosen) : []);
    });
  }, [folderId]);

  useFocusEffect(useCallback(() => {
    void reload();
  }, [reload]));

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 10 }}
      testID="openings-library"
    >
      <PreviewHeader title={t('openings.managePgn')} onBack={() => router.back()} />
      {inputError ? <Text style={{ color: '#FDE68A' }}>saisie {inputError}</Text> : null}
      {folders.map((folder) => (
        <Pressable key={folder.id} onPress={() => void reload(folder.id)}>
          <Text style={{ color: folder.id === folderId ? colors.foreground : colors.mutedForeground }}>
            {folder.name} · {folder.fileCount}
          </Text>
        </Pressable>
      ))}
      <TextInput value={folderName} onChangeText={setFolderName} placeholder="Nouveau répertoire" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} />
      <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void withGuestDatabase(async (db) => {
        try {
          const created = await createGuestOpeningFolder(db, folderName);
          setFolderName('');
          setInputError(null);
          await reload(created.id);
        } catch (caught) {
          if (sqlitePreviewFailureKind(caught) === 'input') setInputError(caught instanceof Error ? caught.message : 'saisie');
        }
      })}>
        <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Créer le répertoire</Text>
      </Pressable>
      {files.map((file) => (
        <Pressable key={file.id} onPress={() => router.push(`/openings/${file.id}`)}>
          <Text style={{ color: colors.foreground }}>{file.name}</Text>
        </Pressable>
      ))}
      <TextInput value={lineName} onChangeText={setLineName} placeholder="Nom de la ligne" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} />
      <TextInput value={pgn} onChangeText={setPgn} multiline style={[styles.input, { minHeight: 80, color: colors.foreground, borderColor: colors.border }]} />
      <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void withGuestDatabase(async (db) => {
        if (!folderId) {
          setInputError('sqlitepreview_folder_missing');
          return;
        }
        try {
          await importGuestOpeningPgn(db, folderId, lineName, pgn);
          setInputError(null);
          await reload(folderId);
        } catch (caught) {
          if (sqlitePreviewFailureKind(caught) === 'input') setInputError(caught instanceof Error ? caught.message : 'saisie');
        }
      })}>
        <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Ajouter la ligne</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 8, padding: 10 },
  button: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  buttonText: { fontWeight: '700' },
});
