import React from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Chess } from 'chess.js';
import { PieceSvg, type PColor, type PType } from '../../components/PieceSvg.tsx';
import { displayCellToSquare } from '../game/boardSquares.ts';

const LIGHT = '#F0D9B5';
const DARK = '#B58863';

export function GuestReviewBoard({ fen }: { fen: string }) {
  const { width } = useWindowDimensions();
  const size = Math.min(320, Math.max(240, width - 72));
  const cell = size / 8;
  const chess = new Chess(fen);
  return (
    <View style={[styles.board, { width: size, height: size }]} testID="sqlite-preview-board">
      {Array.from({ length: 8 }, (_, row) => (
        <View key={row} style={styles.row}>
          {Array.from({ length: 8 }, (_, col) => {
            const square = displayCellToSquare(row, col, false);
            const piece = chess.get(square as Parameters<Chess['get']>[0]);
            const dark = (row + col) % 2 === 1;
            return (
              <View
                key={square}
                style={[styles.cell, { width: cell, height: cell, backgroundColor: dark ? DARK : LIGHT }]}
              >
                {piece ? <PieceSvg type={piece.type as PType} color={piece.color as PColor} size={cell * 0.86} /> : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  board: { overflow: 'hidden', borderRadius: 4 },
  row: { flexDirection: 'row' },
  cell: { alignItems: 'center', justifyContent: 'center' },
});
