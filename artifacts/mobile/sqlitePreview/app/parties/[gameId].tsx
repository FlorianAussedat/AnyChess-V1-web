import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChessBoard } from '@/components/ChessBoard';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import {
  deleteGuestGame,
  getGuestGame,
  listGuestFolders,
  moveGuestGame,
  renameGuestGame,
  type GuestLibraryFolder,
  type GuestLibraryGame,
} from '@/lib/sqlitePreview/guestLibrary';
import { boardFromFen, fenAfterMoves } from '@/lib/sqlitePreview/guestBoard';
import { sqlitePreviewFailureKind } from '@/lib/sqlitePreview/errors';
import { PreviewHeader } from '../../components/PreviewHeader';

export default function SqlitePreviewGameReader() {
  const { gameId } = useLocalSearchParams<{ gameId: string }>();
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [game, setGame] = useState<GuestLibraryGame | null>(null);
  const [folders, setFolders] = useState<GuestLibraryFolder[]>([]);
  const [ply, setPly] = useState(0);
  const [name, setName] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    if (!gameId) return;
    void withGuestDatabase(async (db, spaceId) => {
      const loaded = await getGuestGame(db, spaceId, gameId);
      setGame(loaded);
      setName(loaded?.displayName ?? '');
      setFolders(await listGuestFolders(db, spaceId));
      setPly(0);
    });
  }, [gameId]);

  if (!game) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, padding: 16, paddingTop: insets.top + 8 }}>
        <PreviewHeader title="Partie" onBack={() => router.back()} />
        <Text style={{ color: colors.foreground }}>Partie introuvable.</Text>
      </View>
    );
  }

  const position = fenAfterMoves(game.initialFen, game.moves, ply);

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24, gap: 10 }}
      testID="party-reader"
    >
      <PreviewHeader title={game.displayName} subtitle={`${game.white} – ${game.black} · ${game.result}`} onBack={() => router.back()} />
      <ChessBoard board={boardFromFen(position.fen)} lastMove={position.lastMove} sizeMode="wide" />
      <Text style={{ color: colors.foreground }}>Coup {ply}/{game.moves.length}</Text>
      <View style={styles.row}>
        <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => setPly(0)}><Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Début</Text></Pressable>
        <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => setPly((value) => Math.max(0, value - 1))}><Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Précédent</Text></Pressable>
        <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => setPly((value) => Math.min(game.moves.length, value + 1))}><Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Suivant</Text></Pressable>
        <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => setPly(game.moves.length)}><Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Fin</Text></Pressable>
      </View>
      <Text style={{ color: colors.mutedForeground }}>{game.moves.join(' ')}</Text>
      {inputError ? <Text style={{ color: '#FDE68A' }}>saisie {inputError}</Text> : null}
      <TextInput value={name} onChangeText={setName} style={[styles.input, { color: colors.foreground, borderColor: colors.border }]} placeholderTextColor={colors.mutedForeground} />
      <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void withGuestDatabase(async (db, spaceId) => {
        try {
          await renameGuestGame(db, spaceId, game.id, name);
          setGame(await getGuestGame(db, spaceId, game.id));
          setInputError(null);
        } catch (caught) {
          if (sqlitePreviewFailureKind(caught) === 'input') setInputError(caught instanceof Error ? caught.message : 'saisie');
        }
      })}>
        <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Renommer la partie</Text>
      </Pressable>
      <Text style={{ color: colors.mutedForeground }}>Déplacer vers</Text>
      {folders.filter((folder) => folder.id !== game.folderId).map((folder) => (
        <Pressable key={folder.id} style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void withGuestDatabase(async (db, spaceId) => {
          await moveGuestGame(db, spaceId, game.id, folder.id);
          router.back();
        })}>
          <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>{folder.name}</Text>
        </Pressable>
      ))}
      <Pressable style={[styles.button, { backgroundColor: colors.primary }]} onPress={() => void withGuestDatabase(async (db, spaceId) => {
        await deleteGuestGame(db, spaceId, game.id);
        router.back();
      })}>
        <Text style={[styles.buttonText, { color: colors.primaryForeground }]}>Supprimer la partie</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10 },
  button: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  buttonText: { fontWeight: '700' },
});
