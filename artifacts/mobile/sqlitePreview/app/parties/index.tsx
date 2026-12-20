import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { LibraryActionRow } from '@/components/library/LibraryActionRow';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import {
  createGuestFolder,
  deleteGuestFolder,
  importGuestPgn,
  listAllGuestGames,
  listGuestFolders,
  listGuestGames,
  renameGuestFolder,
  type GuestLibraryFolder,
  type GuestLibraryGame,
} from '@/lib/sqlitePreview/guestLibrary';
import { sqlitePreviewFailureKind } from '@/lib/sqlitePreview/errors';
import { PreviewHeader } from '../../components/PreviewHeader';
import { useGuestCopy } from '../../components/useGuestCopy';

export default function SqlitePreviewParties() {
  const colors = useColors();
  const router = useRouter();
  const insets = useAppSafeInsets();
  const { t } = useGuestCopy();
  const [folders, setFolders] = useState<GuestLibraryFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [games, setGames] = useState<GuestLibraryGame[]>([]);
  const [allGames, setAllGames] = useState<GuestLibraryGame[]>([]);
  const [query, setQuery] = useState('');
  const [folderName, setFolderName] = useState('');
  const [rename, setRename] = useState('');
  const [pgn, setPgn] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const reload = useCallback(async (nextFolder?: string | null) => {
    await withGuestDatabase(async (db, spaceId) => {
      const nextFolders = await listGuestFolders(db, spaceId);
      const chosen = nextFolder ?? folderId ?? nextFolders[0]?.id ?? null;
      setFolders(nextFolders);
      setFolderId(chosen);
      setGames(chosen ? await listGuestGames(db, spaceId, chosen) : []);
      setAllGames(await listAllGuestGames(db, spaceId));
    });
  }, [folderId]);

  useFocusEffect(
    useCallback(() => {
      void reload().catch((caught) => setNotice(caught instanceof Error ? caught.message : 'sqlitepreview_library_failed'));
    }, [reload]),
  );

  const run = async (work: () => Promise<string | null | void>) => {
    try {
      setInputError(null);
      const next = await work();
      await reload(next ?? folderId);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'sqlitepreview_library_failed';
      if (sqlitePreviewFailureKind(caught) === 'input') setInputError(message);
      else setNotice(message);
    }
  };

  const open = folders.find((folder) => folder.id === folderId) ?? null;
  const source = query.trim() ? allGames : games;
  const visible = source.filter((game) =>
    `${game.displayName} ${game.white} ${game.black}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 10 }}
      testID="parties-library"
    >
      <PreviewHeader title={t('parties.title')} subtitle={t('parties.subtitle')} onBack={() => router.back()} />
      {inputError ? <Text style={styles.warn}>saisie {inputError}</Text> : null}
      {notice ? <Text style={styles.warn}>{notice}</Text> : null}
      <LibraryActionRow
        testID="parties-import"
        icon="download-outline"
        label={t('parties.importPgn')}
        onPress={() => setImporting((value) => !value)}
      />
      <LibraryActionRow
        testID="parties-new-folder"
        icon="folder-open-outline"
        label="Nouveau dossier"
        onPress={() => setCreating((value) => !value)}
      />
      {creating ? (
        <View style={{ gap: 8 }}>
          <TextInput value={folderName} onChangeText={setFolderName} placeholder="Nouveau dossier" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} />
          <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void run(async () => {
            const created = await withGuestDatabase((db, spaceId) => createGuestFolder(db, spaceId, folderName));
            setFolderName('');
            setCreating(false);
            return created.id;
          })}>
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Créer le dossier</Text>
          </Pressable>
        </View>
      ) : null}
      {folders.map((folder) => (
        <Pressable key={folder.id} onPress={() => void reload(folder.id)} style={[styles.folder, { borderColor: colors.border, backgroundColor: folder.id === folderId ? colors.card : 'transparent' }]}>
          <Text style={{ color: colors.foreground, fontSize: 16, fontWeight: '600' }}>{folder.name}</Text>
          <Text style={{ color: colors.mutedForeground }}>{folder.gameCount}</Text>
        </Pressable>
      ))}
      {open && open.systemKey !== 'unfiled' ? (
        <View style={{ gap: 8 }}>
          <TextInput value={rename} onChangeText={setRename} placeholder={`Renommer ${open.name}`} placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} />
          <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void run(async () => {
            await withGuestDatabase((db, spaceId) => renameGuestFolder(db, spaceId, open.id, rename));
            setRename('');
          })}>
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Renommer le dossier</Text>
          </Pressable>
          <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void run(async () => {
            await withGuestDatabase((db, spaceId) => deleteGuestFolder(db, spaceId, open.id));
            return 'folder_system_unfiled';
          })}>
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Supprimer le dossier</Text>
          </Pressable>
        </View>
      ) : null}
      <TextInput value={query} onChangeText={setQuery} placeholder="Rechercher une partie" placeholderTextColor={colors.mutedForeground} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} />
      {visible.map((game) => (
        <Pressable key={game.id} onPress={() => router.push(`/parties/${game.id}`)} testID={`party-${game.id}`} style={[styles.folder, { borderColor: colors.border }]}>
          <Text style={{ color: colors.foreground }}>{game.displayName}</Text>
          <Text style={{ color: colors.mutedForeground }}>{game.white} – {game.black}</Text>
        </Pressable>
      ))}
      <Text style={{ color: colors.mutedForeground }}>Ouvre une partie pour choisir son dossier de destination.</Text>
      {importing ? (
        <View style={{ gap: 8 }}>
          <TextInput value={pgn} onChangeText={setPgn} multiline placeholder="Coller un PGN" placeholderTextColor={colors.mutedForeground} style={[styles.input, { minHeight: 100, color: colors.foreground, borderColor: colors.border }]} />
          <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void run(async () => {
            if (!folderId) return;
            const result = await withGuestDatabase((db, spaceId) => importGuestPgn(db, spaceId, folderId, pgn));
            setNotice(`Import : ${result.imported} partie(s), ${result.skippedDuplicates} doublon(s)`);
            setImporting(false);
          })}>
            <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Importer dans le dossier ouvert</Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  warn: { color: '#FDE68A' },
  input: { borderWidth: 1, borderRadius: 8, padding: 10 },
  button: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  buttonText: { fontWeight: '700' },
  folder: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
});
