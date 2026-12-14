/**
 * Pick a saved game from the parties library as a pedagogical reference.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { ScreenHeader } from '@/components/ScreenHeader';
import {
  gameLibraryStore,
  gameLibraryTitle,
  type ImportedChessGame,
} from '@/lib/gameLibrary';

type Props = {
  visible: boolean;
  onClose: () => void;
  onPick: (game: ImportedChessGame) => void;
};

export function FolderSheetGamePickModal({ visible, onClose, onPick }: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const { contentTop } = useAppSafeInsets();
  const [games, setGames] = useState<ImportedChessGame[]>([]);
  const [readFailed, setReadFailed] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    const present = gameLibraryStore.capturePresentation();
    setGames([]);
    setReadFailed(false);
    void gameLibraryStore.listGames().then(listed => present(() => {
      if (cancelled) return;
      setGames(listed);
      setQuery('');
    })).catch(() => {
      if (!cancelled) setReadFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return games;
    return games.filter((g) => {
      const hay = [
        gameLibraryTitle(g),
        g.headers.white,
        g.headers.black,
        g.headers.event,
        g.headers.date,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [games, query]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader onBack={onClose} title={t('openings.folderSheetPickGame')} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('openings.folderSheetPickGame')}
          placeholderTextColor={colors.mutedForeground}
          style={[
            styles.search,
            {
              color: colors.foreground,
              borderColor: colors.border,
              backgroundColor: colors.card,
            },
          ]}
          testID="folder-sheet-game-search"
        />
        {filtered.length === 0 ? (
          <Text style={[styles.empty, { color: colors.mutedForeground }]}>
            {readFailed ? t('errors.generic') : t('openings.folderSheetNoGames')}
          </Text>
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ padding: 14, gap: 8 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => onPick(item)}
                style={[
                  styles.row,
                  { borderColor: colors.border, backgroundColor: colors.secondary },
                ]}
                testID={`folder-sheet-game-${item.id}`}
              >
                <Text style={[styles.title, { color: colors.foreground }]} numberOfLines={2}>
                  {gameLibraryTitle(item)}
                </Text>
                <Text style={{ color: colors.mutedForeground, fontSize: 12 }} numberOfLines={1}>
                  {[item.headers.event, item.headers.date, item.headers.result]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </Pressable>
            )}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  search: {
    marginHorizontal: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  empty: {
    padding: 24,
    textAlign: 'center',
    fontFamily: DesignTokens.typography.weightRegular,
  },
  row: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
  },
  title: {
    fontSize: 14,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
});
