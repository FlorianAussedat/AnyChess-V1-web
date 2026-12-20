import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { Chess } from 'chess.js';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChessBoard } from '@/components/ChessBoard';
import { useColors } from '@/hooks/useColors';
import { useAppSafeInsets } from '@/hooks/useAppSafeInsets';
import type { ContinueLinePath } from '@/lib/continueLine/types';
import { withGuestDatabase } from '@/lib/sqlitePreview/guestAccess';
import { readGuestOpeningFile, type GuestOpeningFile } from '@/lib/sqlitePreview/guestOpenings';
import {
  guestTrainingPaths,
  pickGuestTrainingPath,
  readGuestMastery,
  recordGuestOpeningAttempt,
} from '@/lib/sqlitePreview/guestMastery';
import { recordGuestProgress } from '@/lib/sqlitePreview/guestProgress';
import { boardFromFen } from '@/lib/sqlitePreview/guestBoard';
import type { LastMove } from '@/lib/game/types';
import { PreviewHeader } from '../../components/PreviewHeader';

function applyUntilUserTurn(chess: Chess, path: ContinueLinePath, startPly: number): { ply: number; lastMove: LastMove | null } {
  let ply = startPly;
  let lastMove: LastMove | null = null;
  while (ply < path.sans.length && chess.turn() !== 'w') {
    const played = chess.move(path.sans[ply]!);
    lastMove = { from: played.from, to: played.to };
    ply += 1;
  }
  return { ply, lastMove };
}

export default function SqlitePreviewOpeningTrain() {
  const { fileId } = useLocalSearchParams<{ fileId: string }>();
  const router = useRouter();
  const colors = useColors();
  const insets = useAppSafeInsets();
  const [file, setFile] = useState<GuestOpeningFile | null>(null);
  const [path, setPath] = useState<ContinueLinePath | null>(null);
  const [chess] = useState(() => new Chess());
  const [ply, setPly] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [message, setMessage] = useState('Joue le coup attendu.');
  const [, setTick] = useState(0);

  const startPath = async (loaded: GuestOpeningFile) => {
    const mastery = await readGuestMastery();
    const chosen = pickGuestTrainingPath(loaded.id, loaded.pgn, mastery) ?? guestTrainingPaths(loaded.pgn)[0] ?? null;
    chess.reset();
    setFile(loaded);
    setPath(chosen);
    setSelected(null);
    if (!chosen) {
      setPly(0);
      setLastMove(null);
      setMessage('Aucune ligne à réviser.');
      return;
    }
    const advanced = applyUntilUserTurn(chess, chosen, 0);
    setPly(advanced.ply);
    setLastMove(advanced.lastMove);
    setMessage(advanced.ply >= chosen.sans.length ? 'Ligne terminée.' : 'Joue le coup attendu.');
  };

  useEffect(() => {
    if (!fileId) return;
    void withGuestDatabase(async (db) => {
      const loaded = await readGuestOpeningFile(db, fileId);
      if (loaded) await startPath(loaded);
    });
  }, [fileId]);

  const finish = async (result: 'success' | 'failure') => {
    if (!file || !path) return;
    await recordGuestOpeningAttempt(file.id, path.id, result);
    await recordGuestProgress({
      openingAttempts: 1,
      openingSuccesses: result === 'success' ? 1 : 0,
    });
  };

  const onSquarePress = (square: string) => {
    if (!file || !path || ply >= path.sans.length) return;
    if (!selected) {
      setSelected(square);
      return;
    }
    const expected = path.sans[ply];
    try {
      const played = chess.move({ from: selected, to: square, promotion: 'q' });
      if (!expected || played.san !== expected) {
        chess.undo();
        setMessage(`Coup attendu : ${expected ?? 'fin de ligne'}`);
        void finish('failure');
      } else {
        let next = ply + 1;
        let nextLast: LastMove | null = { from: played.from, to: played.to };
        const advanced = applyUntilUserTurn(chess, path, next);
        next = advanced.ply;
        if (advanced.lastMove) nextLast = advanced.lastMove;
        setLastMove(nextLast);
        setPly(next);
        if (next >= path.sans.length) {
          setMessage('Ligne terminée.');
          void finish('success');
        } else {
          setMessage('Correct.');
        }
      }
    } catch {
      setMessage('Coup illégal.');
    }
    setSelected(null);
    setTick((value) => value + 1);
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 16, paddingTop: insets.top + 8, gap: 10 }}
      testID="opening-train"
    >
      <PreviewHeader title={file?.name ?? 'Ligne'} onBack={() => router.back()} />
      <ChessBoard
        board={boardFromFen(chess.fen())}
        lastMove={lastMove}
        selectedSquare={selected}
        onSquarePress={onSquarePress}
        sizeMode="wide"
      />
      <Text style={{ color: colors.foreground }}>{message}</Text>
      <Text style={{ color: colors.mutedForeground }}>{path?.sans.join(' ') ?? ''}</Text>
      <Pressable onPress={() => file && void startPath(file)}>
        <Text style={{ color: colors.foreground }}>Recommencer la ligne</Text>
      </Pressable>
    </ScrollView>
  );
}
