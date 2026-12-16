import { LibraryPager } from '@/components/LibraryPager';
/**
 * Pick a saved game from the parties library as a pedagogical reference.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
  getActiveGameLibraryStore,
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
  const [history, setHistory] = useState<string[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const cursor = history[history.length - 1] ?? null;
  const [games, setGames] = useState<ImportedChessGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) {
      setHistory([]);
      setQuery('');
      return;
    }
    let cancelled = false;
    const present = getActiveGameLibraryStore().capturePresentation();
    setLoading(true);
    setGames([]);
    setReadFailed(false);
    setNext(null);
    const timer = setTimeout(() => {
      void getActiveGameLibraryStore().browse(undefined, cursor, query).then(page => present(() => {
        if (cancelled) return;
        setLoading(false);
        setGames(page.games);
        setNext(page.nextCursor);
      })).catch(() => {
        if (!cancelled) { setReadFailed(true); setLoading(false); }
      });
    }, query ? 180 : 0);
    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [visible, cursor, query]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: colors.background, paddingTop: contentTop }]}>
        <ScreenHeader onBack={onClose} title={t('openings.folderSheetPickGame')} />
        <TextInput
          value={query}
          onChangeText={text => { setHistory([]); setQuery(text); }}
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
        {loading ? <ActivityIndicator color={colors.primary} /> : games.length === 0 ? (
          <Text style={[styles.empty, { color: colors.mutedForeground }]}>
            {readFailed ? t('errors.generic') : t('openings.folderSheetNoGames')}
          </Text>
        ) : (
          <FlatList
            key={cursor ?? "first"}
            data={games}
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
        <LibraryPager history={history} next={next} change={setHistory} />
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
