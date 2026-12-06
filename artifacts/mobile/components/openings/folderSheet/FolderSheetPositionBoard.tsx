import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ChessBoard } from '@/components/ChessBoard';
import { useColors } from '@/hooks/useColors';
import { DesignTokens } from '@/constants/designTokens';
import { boardFromFen } from '@/lib/chessCulture';
import {
  annotationsToBoardArrows,
  annotationsToSquareColors,
  parseOpeningBoardAnnotations,
} from '@/lib/repertoire';
import type { FolderSheetPosition } from '@/lib/repertoire';

type Props = {
  position: FolderSheetPosition;
  size?: number;
  testID?: string;
};

export function FolderSheetPositionBoard({ position, size = 220, testID }: Props) {
  const colors = useColors();
  const board = useMemo(() => {
    try {
      return boardFromFen(position.fen);
    } catch {
      return null;
    }
  }, [position.fen]);
  const annotations = useMemo(
    () => parseOpeningBoardAnnotations(position.annotationComment),
    [position.annotationComment],
  );
  const arrows = useMemo(() => annotationsToBoardArrows(annotations), [annotations]);
  const squareColors = useMemo(
    () => annotationsToSquareColors(annotations),
    [annotations],
  );

  if (!board) {
    return (
      <Text style={[styles.fallback, { color: colors.destructive }]} testID={testID}>
        {position.fen}
      </Text>
    );
  }

  return (
    <View style={styles.wrap} testID={testID}>
      {position.title ? (
        <Text style={[styles.title, { color: colors.foreground }]}>{position.title}</Text>
      ) : null}
      <ChessBoard
        board={board}
        lastMove={null}
        isFlipped={position.orientation === 'black'}
        size={size}
        arrows={arrows}
        squareColors={squareColors}
      />
      {position.pgnSnippet ? (
        <Text style={[styles.meta, { color: colors.mutedForeground }]} numberOfLines={2}>
          {position.pgnSnippet}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, alignItems: 'flex-start' },
  title: {
    fontSize: 14,
    lineHeight: 18,
    fontFamily: DesignTokens.typography.weightSemiBold,
  },
  meta: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: DesignTokens.typography.weightRegular,
  },
  fallback: {
    fontSize: 12,
    fontFamily: DesignTokens.typography.weightRegular,
  },
});
