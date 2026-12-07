/**
 * Lot 11 — read-only PGN consultation before download.
 * Does not touch personal repertoire / stats.
 */
import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import { ChessBoard } from '@/components/ChessBoard';
import { boardFromFen } from '@/lib/chessCulture';
import { Chess } from 'chess.js';
import {
  getCommunityRemote,
  seedDemoCommunityCatalog,
  MemoryCommunityRemote,
} from '@/lib/communityRepertoires';

function firstFenFromPgn(pgn: string): { fen: string; sans: string[] } {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn, { strict: false });
    const history = chess.history();
    const replay = new Chess();
    const sans: string[] = [];
    for (const san of history.slice(0, 12)) {
      const move = replay.move(san);
      if (!move) break;
      sans.push(move.san);
    }
    return { fen: replay.fen(), sans };
  } catch {
    return {
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      sans: [],
    };
  }
}

export default function CommunityPreviewScreen() {
  const { publicationId, fileId } = useLocalSearchParams<{
    publicationId?: string;
    fileId?: string;
  }>();
  const { t } = useTranslation();
  const colors = useColors();
  const insets = useAppSafeInsets();

  const remote = getCommunityRemote();
  if (remote instanceof MemoryCommunityRemote) {
    seedDemoCommunityCatalog(remote);
  }

  const [pgn, setPgn] = React.useState<string>('');
  const [title, setTitle] = React.useState('');

  React.useEffect(() => {
    void (async () => {
      if (!publicationId || !fileId) return;
      const pub = await remote.getPublication(publicationId);
      const file = pub?.content.files.find((f) => f.id === fileId);
      setPgn(file?.pgnText ?? '');
      setTitle(file?.displayName ?? file?.filename ?? '');
    })();
  }, [publicationId, fileId, remote]);

  const preview = useMemo(() => firstFenFromPgn(pgn), [pgn]);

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
      <View style={styles.boardWrap} testID="community-preview-board">
        <ChessBoard board={boardFromFen(preview.fen)} lastMove={null} />
      </View>
      <Text style={{ color: colors.mutedForeground, marginTop: 8 }}>
        {preview.sans.join(' ')}
      </Text>
      <ScrollView style={styles.pgnBox}>
        <Text
          style={{ color: colors.foreground, fontFamily: 'monospace', fontSize: 13 }}
          testID="community-preview-pgn"
        >
          {pgn}
        </Text>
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
  boardWrap: { alignItems: 'center', marginVertical: 8 },
  pgnBox: {
    marginTop: 12,
    flex: 1,
  },
});
