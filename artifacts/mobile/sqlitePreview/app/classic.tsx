import React, { useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { Chess } from 'chess.js';
import { useRouter } from 'expo-router';
import { ChessBoard } from '@/components/ChessBoard';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import { boardFromFen } from '@/lib/sqlitePreview/guestBoard';
import { recordGuestProgress } from '@/lib/sqlitePreview/guestProgress';
import type { LastMove } from '@/lib/game/types';
import { PreviewHeader } from '../components/PreviewHeader';
import { useGuestCopy } from '../components/useGuestCopy';

export default function SqlitePreviewClassic() {
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const { t } = useGuestCopy();
  const [chess] = useState(() => new Chess());
  const [selected, setSelected] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [sans, setSans] = useState<string[]>([]);
  const [, setTick] = useState(0);

  const onSquarePress = (square: string) => {
    if (!selected) {
      setSelected(square);
      return;
    }
    try {
      const played = chess.move({ from: selected, to: square, promotion: 'q' });
      setLastMove({ from: played.from, to: played.to });
      setSans((current) => [...current, played.san]);
      if (chess.isGameOver()) void recordGuestProgress({ classicGames: 1 });
    } catch {
      /* illegal destination clears the selection */
    }
    setSelected(null);
    setTick((value) => value + 1);
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 10 }}
      testID="classic-board"
    >
      <PreviewHeader title={t('modes.classic.title')} subtitle={t('modes.classic.description')} onBack={() => router.back()} />
      <ChessBoard
        board={boardFromFen(chess.fen())}
        lastMove={lastMove}
        selectedSquare={selected}
        legalDots={selected ? chess.moves({ square: selected as never, verbose: true }).map((move) => move.to) : []}
        onSquarePress={onSquarePress}
        sizeMode="wide"
      />
      <Text style={{ color: colors.mutedForeground }}>{sans.join(' ') || 'Trait aux blancs.'}</Text>
      <Pressable onPress={() => {
        chess.reset();
        setSans([]);
        setLastMove(null);
        setSelected(null);
        setTick((value) => value + 1);
      }}>
        <Text style={{ color: colors.foreground }}>Nouvelle partie</Text>
      </Pressable>
    </ScrollView>
  );
}
