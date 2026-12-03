/**
 * Temporary free play vs Stockfish after leaving an opening exercise line.
 * Display-only relative to mastery: never writes opening stats / SRS.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Chess, type Move } from 'chess.js';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { useBoardSize } from '@/hooks/useBoardSize';
import { ChessBoard } from '@/components/ChessBoard';
import { DesignTokens } from '@/constants/designTokens';
import { boardFromFen } from '@/lib/chessCulture';
import { createOpponentEngine } from '@/lib/engines';
import {
  DEFAULT_STRENGTH_BAND_ID,
  eloForBand,
  getStrengthBand,
} from '@/lib/difficulty/StockfishStrengthBands';
import { uciPlayOptionsForTargetElo } from '@/lib/engines/stockfish/uci';
import { preferencesStore } from '@/lib/preferences';
import {
  useBoardTouchSelection,
} from '@/hooks/useGameScreenInteraction';
import type { PlayerColor } from '@/lib/game';

type Props = {
  startFen: string;
  playerColor: PlayerColor;
  onResume: () => void;
};

export function ExerciseStockfishExploration({
  startFen,
  playerColor,
  onResume,
}: Props) {
  const colors = useColors();
  const { t } = useTranslation();
  const boardSize = useBoardSize('wide');
  const gameRef = useRef(new Chess(startFen));
  const engineRef = useRef<ReturnType<typeof createOpponentEngine> | null>(null);
  const [fen, setFen] = useState(startFen);
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(
    null,
  );
  const [thinking, setThinking] = useState(false);
  const [status, setStatus] = useState(t('openings.theoryCompleteContinuing'));
  const [bandLabel, setBandLabel] = useState('—');
  const genRef = useRef(0);

  const sync = useCallback(() => {
    setFen(gameRef.current.fen());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const bandId =
      preferencesStore.getPreferences().stockfishStrengthBandId ??
      DEFAULT_STRENGTH_BAND_ID;
    const band = getStrengthBand(bandId);
    setBandLabel(band.label);
    const engine = createOpponentEngine(
      uciPlayOptionsForTargetElo(eloForBand(band)),
    );
    engineRef.current = engine;
    void engine.init?.().catch(() => {});
    const game = gameRef.current;
    if (!game.isGameOver() && game.turn() !== playerColor) {
      setThinking(true);
      const myGen = ++genRef.current;
      void (async () => {
        const move = await engine.pickMove(game);
        if (cancelled || myGen !== genRef.current) return;
        if (move) {
          game.move(move);
          setLastMove({ from: move.from, to: move.to });
          sync();
          setStatus(t('game.yourTurn'));
        }
        setThinking(false);
      })();
    } else {
      setStatus(t('game.yourTurn'));
    }
    return () => {
      cancelled = true;
      genRef.current += 1;
      engine.cancel?.();
      engine.destroy?.();
      engineRef.current = null;
    };
  }, [playerColor, sync, t]);

  const playEngine = useCallback(async () => {
    const engine = engineRef.current;
    const game = gameRef.current;
    if (!engine || game.isGameOver()) return;
    setThinking(true);
    const myGen = ++genRef.current;
    const move = await engine.pickMove(game);
    if (myGen !== genRef.current) return;
    if (move) {
      game.move(move);
      setLastMove({ from: move.from, to: move.to });
      sync();
      if (game.isGameOver()) {
        setStatus(t('openings.theoryCompleteContinuing'));
      } else {
        setStatus(t('game.yourTurn'));
      }
    }
    setThinking(false);
  }, [sync, t]);

  const getLegalDestinations = useCallback((square: string) => {
    const game = gameRef.current;
    if (game.isGameOver() || game.turn() !== playerColor) return [];
    return game
      .moves({ square: square as Move['from'], verbose: true })
      .map((m) => m.to);
  }, [playerColor]);

  const movePieceBySquare = useCallback(
    (from: string, to: string) => {
      const game = gameRef.current;
      if (game.isGameOver() || game.turn() !== playerColor || thinking) return false;
      const moved = game.move({ from, to, promotion: 'q' });
      if (!moved) return false;
      setLastMove({ from: moved.from, to: moved.to });
      sync();
      if (game.isGameOver()) {
        setStatus(t('openings.theoryCompleteContinuing'));
        return true;
      }
      void playEngine();
      return true;
    },
    [playEngine, playerColor, sync, t, thinking],
  );

  const canAct =
    !thinking && !gameRef.current.isGameOver() && gameRef.current.turn() === playerColor;

  const { touchSelected, legalDests, onSquarePress } = useBoardTouchSelection({
    canAct,
    getLegalDestinations,
    movePieceBySquare,
  });

  const board = useMemo(() => boardFromFen(fen), [fen]);

  const handleResume = useCallback(() => {
    genRef.current += 1;
    engineRef.current?.cancel?.();
    engineRef.current?.destroy?.();
    engineRef.current = null;
    onResume();
  }, [onResume]);

  return (
    <View style={styles.wrap} testID="exercise-stockfish-exploration">
      <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>
        {t('openings.stockfish')} · {bandLabel}
      </Text>
      <Text style={{ color: colors.foreground }} testID="exploration-status">
        {thinking ? t('quiz.stockfishPreparing') : status}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={handleResume}
        style={[
          styles.resumeBtn,
          { backgroundColor: colors.primary, borderColor: colors.primary },
        ]}
        testID="opening-resume-exercise"
      >
        <Text
          style={{
            color: colors.primaryForeground,
            fontFamily: DesignTokens.typography.weightSemiBold,
            textAlign: 'center',
          }}
        >
          {t('openings.resumeExercise')}
        </Text>
      </Pressable>
      {thinking && gameRef.current.turn() !== playerColor ? (
        <ActivityIndicator color={colors.primary} />
      ) : null}
      <ChessBoard
        board={board}
        lastMove={lastMove}
        isFlipped={playerColor === 'b'}
        selectedSquare={touchSelected}
        legalDots={legalDests}
        onSquarePress={onSquarePress}
        sizeMode="wide"
        size={boardSize}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10, alignItems: 'stretch' },
  resumeBtn: {
    borderWidth: 1,
    borderRadius: DesignTokens.radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
});
