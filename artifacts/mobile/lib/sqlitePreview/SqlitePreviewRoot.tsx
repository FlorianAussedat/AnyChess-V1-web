import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { bootSqlitePreviewGuest, diagnoseSqlitePreviewFiles } from './boot.ts';
import { formatSqlitePreviewDiagnostic } from './diagnostic.ts';
import type { GuestSpaceResult } from './guestSpace.ts';
import { SQLITE_PREVIEW_NAME, SQLITE_PREVIEW_PACKAGE } from './constants.ts';
import { writeSyntheticGuestBusiness } from './guestBusiness.ts';
import {
  createGuestFolder,
  deleteGuestFolder,
  deleteGuestGame,
  ensureGuestLibrary,
  importGuestPgn,
  listGuestFolders,
  listGuestGames,
  moveGuestGame,
  renameGuestFolder,
  renameGuestGame,
  type GuestLibraryFolder,
  type GuestLibraryGame,
} from './guestLibrary.ts';
import { GuestReviewBoard } from './GuestReviewBoard.tsx';
import { tryReplayGuestGame } from './guestReplay.ts';
import { sqlitePreviewFailureKind } from './errors.ts';
import { openNativeSqlitePreviewDatabase } from './nativeRuntime.ts';
import type { OpeningsSqlDatabase } from '../openingsSqlite/OpeningsSqliteDatabase.ts';

const CLOSED = ['Compte et synchronisation', 'Sauvegarde appareil', 'Entraînement et score'];

const SAMPLE_PGN = `[Event "Import Essai"]
[Site "AnyChess"]
[Date "2026.12.19"]
[Round "1"]
[White "Joueuse"]
[Black "Joueur"]
[Result "1-0"]

1. d4 d5 2. c4 e6 1-0
`;

export function SqlitePreviewRoot() {
  const [boot, setBoot] = useState<GuestSpaceResult | null>(null);
  const [folders, setFolders] = useState<GuestLibraryFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [games, setGames] = useState<GuestLibraryGame[]>([]);
  const [selected, setSelected] = useState<GuestLibraryGame | null>(null);
  const [folderName, setFolderName] = useState('');
  const [renameFolderName, setRenameFolderName] = useState('');
  const [renameGameName, setRenameGameName] = useState('');
  const [query, setQuery] = useState('');
  const [ply, setPly] = useState(0);
  const [pgn, setPgn] = useState(SAMPLE_PGN);
  const [notice, setNotice] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<string>('diagnostic en attente');
  const [error, setError] = useState<string | null>(null);

  const refreshDiagnostic = useCallback(async () => {
    const report = await diagnoseSqlitePreviewFiles();
    setDiagnostic(formatSqlitePreviewDiagnostic(report));
  }, []);

  const reloadLibrary = useCallback(async (db: OpeningsSqlDatabase, spaceId: string, nextFolder?: string | null) => {
    const nextFolders = await listGuestFolders(db, spaceId);
    const chosen = nextFolder ?? nextFolders[0]?.id ?? null;
    const nextGames = chosen ? await listGuestGames(db, spaceId, chosen) : [];
    setFolders(nextFolders);
    setFolderId(chosen);
    setGames(nextGames);
    setSelected((current) => nextGames.find((game) => game.id === current?.id) ?? nextGames[0] ?? null);
  }, []);

  const withLibrary = useCallback(
    async (
      work: (db: OpeningsSqlDatabase, spaceId: string) => Promise<string | null | void>,
    ) => {
      if (!boot?.spaceId || boot.status === 'protected') return;
      const db = await openNativeSqlitePreviewDatabase();
      try {
        setInputError(null);
        const nextFolder = await work(db, boot.spaceId);
        await reloadLibrary(db, boot.spaceId, nextFolder ?? folderId);
      } catch (caught) {
        const message = caught instanceof Error ? caught.message : 'sqlitepreview_library_failed';
        if (sqlitePreviewFailureKind(caught) === 'input') {
          setInputError(message);
          setNotice(null);
        } else {
          setError(message);
        }
      } finally {
        await db.close();
      }
    },
    [boot, folderId, reloadLibrary],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refreshDiagnostic();
        const result = await bootSqlitePreviewGuest();
        if (!cancelled) setBoot(result);
        if (result.spaceId && result.status !== 'protected') {
          const db = await openNativeSqlitePreviewDatabase();
          try {
            if (result.empty) await writeSyntheticGuestBusiness(db, result.spaceId);
            await ensureGuestLibrary(db, result.spaceId);
            if (!cancelled) await reloadLibrary(db, result.spaceId);
          } finally {
            await db.close();
          }
        }
        await refreshDiagnostic();
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : 'sqlitepreview_boot_failed');
        }
        await refreshDiagnostic().catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshDiagnostic, reloadLibrary]);

  useEffect(() => {
    setPly(0);
    setRenameGameName(selected?.displayName ?? '');
  }, [selected?.id, selected?.displayName]);

  const protectedMode = boot?.status === 'protected' || error != null;
  const openFolder = folders.find((folder) => folder.id === folderId) ?? null;
  const visibleGames = games.filter((game) => {
    const haystack = `${game.displayName} ${game.white} ${game.black} ${game.result}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  });
  const review = selected ? tryReplayGuestGame(selected.initialFen, selected.moves, ply) : null;

  return (
    <SafeAreaView style={styles.root} testID="sqlite-preview-root">
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.kicker}>{SQLITE_PREVIEW_PACKAGE}</Text>
        <Text style={styles.title}>{SQLITE_PREVIEW_NAME}</Text>
        <Text style={styles.body}>
          Bibliothèque locale sur SQLite. Aucun compte, aucun ancien stockage, aucune synchronisation.
        </Text>
        <View style={styles.card}>
          <Text style={styles.label}>État</Text>
          <Text style={styles.value} testID="sqlite-preview-status">
            {boot?.status ?? 'démarrage'}
          </Text>
          {inputError ? <Text style={styles.warn}>saisie {inputError}</Text> : null}
          {error ? <Text style={styles.warn}>intégrité {error}</Text> : null}
          <Text style={styles.meta}>origine {boot?.origin ?? '—'}</Text>
          <Text style={styles.meta}>espace {boot?.spaceId ?? '—'}</Text>
          <Text style={styles.meta}>propriétaire {boot?.owner ?? '—'}</Text>
          <Text style={styles.meta}>génération {boot?.generation ?? '—'}</Text>
          {boot?.reason ? <Text style={styles.warn}>motif {boot.reason}</Text> : null}
          {protectedMode ? (
            <Text style={styles.warn}>
              Protection active. La base n’est ni recréée ni remplacée par l’ancien stockage.
            </Text>
          ) : null}
        </View>

        {!protectedMode && boot?.spaceId ? (
          <>
            <View style={styles.card}>
              <Text style={styles.label}>Dossiers</Text>
              {folders.map((folder) => (
                <Pressable
                  key={folder.id}
                  onPress={() => {
                    setFolderId(folder.id);
                    void withLibrary(async () => folder.id);
                  }}
                >
                  <Text style={folder.id === folderId ? styles.value : styles.meta}>
                    {folder.name} · {folder.gameCount}
                  </Text>
                </Pressable>
              ))}
              <TextInput
                value={folderName}
                onChangeText={setFolderName}
                placeholder="Nouveau dossier"
                placeholderTextColor="#99F6E4"
                style={styles.input}
              />
              <Pressable
                style={styles.button}
                onPress={() =>
                  void withLibrary(async (db, spaceId) => {
                    const created = await createGuestFolder(db, spaceId, folderName);
                    setFolderName('');
                    setFolderId(created.id);
                    setNotice(`Dossier créé : ${created.name}`);
                    return created.id;
                  })
                }
              >
                <Text style={styles.buttonText}>Créer le dossier</Text>
              </Pressable>
              {openFolder && openFolder.systemKey !== 'unfiled' ? (
                <>
                  <TextInput
                    value={renameFolderName}
                    onChangeText={setRenameFolderName}
                    placeholder={`Renommer ${openFolder.name}`}
                    placeholderTextColor="#99F6E4"
                    style={styles.input}
                  />
                  <Pressable
                    style={styles.button}
                    onPress={() =>
                      void withLibrary(async (db, spaceId) => {
                        const renamed = await renameGuestFolder(db, spaceId, openFolder.id, renameFolderName);
                        setRenameFolderName('');
                        setNotice(`Dossier renommé : ${renamed.name}`);
                        return renamed.id;
                      })
                    }
                  >
                    <Text style={styles.buttonText}>Renommer le dossier</Text>
                  </Pressable>
                  <Pressable
                    style={styles.button}
                    onPress={() =>
                      void withLibrary(async (db, spaceId) => {
                        await deleteGuestFolder(db, spaceId, openFolder.id);
                        setNotice('Dossier supprimé. Les parties sont dans À classer.');
                        return 'folder_system_unfiled';
                      })
                    }
                  >
                    <Text style={styles.buttonText}>Supprimer le dossier</Text>
                  </Pressable>
                </>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.label}>Parties</Text>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Rechercher une partie"
                placeholderTextColor="#99F6E4"
                style={styles.input}
              />
              {visibleGames.length === 0 ? <Text style={styles.meta}>Aucune partie dans ce dossier.</Text> : null}
              {visibleGames.map((game) => (
                <Pressable key={game.id} onPress={() => setSelected(game)}>
                  <Text style={selected?.id === game.id ? styles.value : styles.meta}>
                    {game.displayName} · {game.white} – {game.black} · {game.result}
                  </Text>
                </Pressable>
              ))}
              {selected ? (
                <>
                  {review ? <GuestReviewBoard fen={review.fen} /> : null}
                  <Text style={styles.meta}>
                    Coup {review?.ply ?? 0}/{review?.maxPly ?? selected.moves.length}
                    {review?.san ? ` · ${review.san}` : ''}
                  </Text>
                  <View style={styles.row}>
                    <Pressable style={styles.button} onPress={() => setPly(0)}>
                      <Text style={styles.buttonText}>Début</Text>
                    </Pressable>
                    <Pressable style={styles.button} onPress={() => setPly((current) => Math.max(0, current - 1))}>
                      <Text style={styles.buttonText}>Précédent</Text>
                    </Pressable>
                    <Pressable
                      style={styles.button}
                      onPress={() => setPly((current) => Math.min(selected.moves.length, current + 1))}
                    >
                      <Text style={styles.buttonText}>Suivant</Text>
                    </Pressable>
                    <Pressable style={styles.button} onPress={() => setPly(selected.moves.length)}>
                      <Text style={styles.buttonText}>Fin</Text>
                    </Pressable>
                  </View>
                  <Text style={styles.meta}>{selected.moves.join(' ')}</Text>
                  <Text style={styles.diag} selectable>
                    {selected.pgn}
                  </Text>
                  <TextInput
                    value={renameGameName}
                    onChangeText={setRenameGameName}
                    placeholder="Nom de la partie"
                    placeholderTextColor="#99F6E4"
                    style={styles.input}
                  />
                  <Pressable
                    style={styles.button}
                    onPress={() =>
                      void withLibrary(async (db, spaceId) => {
                        await renameGuestGame(db, spaceId, selected.id, renameGameName);
                        setNotice(`Partie renommée : ${renameGameName.trim()}`);
                      })
                    }
                  >
                    <Text style={styles.buttonText}>Renommer la partie</Text>
                  </Pressable>
                  <Text style={styles.label}>Déplacer vers</Text>
                  {folders.filter((folder) => folder.id !== selected.folderId).length === 0 ? (
                    <Text style={styles.meta}>Créez un autre dossier pour déplacer cette partie.</Text>
                  ) : null}
                  {folders
                    .filter((folder) => folder.id !== selected.folderId)
                    .map((folder) => (
                      <Pressable
                        key={folder.id}
                        style={styles.button}
                        onPress={() =>
                          void withLibrary(async (db, spaceId) => {
                            await moveGuestGame(db, spaceId, selected.id, folder.id);
                            setNotice(`Partie déplacée vers ${folder.name}`);
                            return folder.id;
                          })
                        }
                      >
                        <Text style={styles.buttonText}>{folder.name}</Text>
                      </Pressable>
                    ))}
                  <Pressable
                    style={styles.button}
                    onPress={() =>
                      void withLibrary(async (db, spaceId) => {
                        await deleteGuestGame(db, spaceId, selected.id);
                        setNotice('Partie supprimée');
                      })
                    }
                  >
                    <Text style={styles.buttonText}>Supprimer la partie</Text>
                  </Pressable>
                </>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.label}>Import PGN</Text>
              <TextInput
                value={pgn}
                onChangeText={setPgn}
                multiline
                style={[styles.input, styles.pgn]}
              />
              <Pressable
                style={styles.button}
                onPress={() =>
                  void withLibrary(async (db, spaceId) => {
                    if (!folderId) return;
                    const result = await importGuestPgn(db, spaceId, folderId, pgn);
                    setNotice(
                      `Import : ${result.imported} partie(s), ${result.skippedDuplicates} doublon(s), ${result.skippedInvalid} invalide(s)`,
                    );
                  })
                }
              >
                <Text style={styles.buttonText}>Importer dans le dossier ouvert</Text>
              </Pressable>
              {notice ? <Text style={styles.meta}>{notice}</Text> : null}
            </View>
          </>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.label}>Diagnostic fichiers</Text>
          <Text style={styles.diag} selectable testID="sqlite-preview-diagnostic">
            {diagnostic}
          </Text>
          <Pressable style={styles.button} onPress={() => void refreshDiagnostic()}>
            <Text style={styles.buttonText}>Relire les fichiers</Text>
          </Pressable>
        </View>
        <View style={styles.card}>
          <Text style={styles.label}>Hors périmètre</Text>
          {CLOSED.map((item) => (
            <Text key={item} style={styles.meta}>
              {item} — indisponible
            </Text>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0D4E4A' },
  content: { padding: 20, gap: 16 },
  kicker: { color: '#99F6E4', fontSize: 12 },
  title: { color: '#F0FDFA', fontSize: 28, fontWeight: '700' },
  body: { color: '#CCFBF1', fontSize: 15, lineHeight: 22 },
  card: { backgroundColor: '#115E59', borderRadius: 12, padding: 14, gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  label: { color: '#99F6E4', fontSize: 12, textTransform: 'uppercase' },
  value: { color: '#F0FDFA', fontSize: 22, fontWeight: '700' },
  meta: { color: '#CCFBF1', fontSize: 14 },
  warn: { color: '#FDE68A', fontSize: 14, marginTop: 6 },
  diag: { color: '#F0FDFA', fontSize: 12, lineHeight: 18 },
  input: {
    borderColor: '#99F6E4',
    borderWidth: 1,
    borderRadius: 8,
    color: '#F0FDFA',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  pgn: { minHeight: 140, textAlignVertical: 'top' },
  button: {
    marginTop: 8,
    alignSelf: 'flex-start',
    backgroundColor: '#F0FDFA',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  buttonText: { color: '#0D4E4A', fontWeight: '700' },
});
