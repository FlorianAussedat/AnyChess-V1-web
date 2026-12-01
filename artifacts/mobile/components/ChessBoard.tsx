import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Line, Defs, Marker, Path } from 'react-native-svg';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { BoardTheme } from '@/constants/boardTheme';
import { computeBoardSize, type BoardSizeMode } from '@/lib/game/boardSize';
import { boardDisplayOrder, squareFromBoardIndices } from '@/lib/game/boardSquares';
import { arrowSegment } from '@/lib/analysis/boardArrowGeometry';
import { PieceSvg } from './PieceSvg';
import type { PType, PColor } from './PieceSvg';

const LIGHT_SQ = BoardTheme.lightSquare;
const DARK_SQ = BoardTheme.darkSquare;
const LIGHT_LAST = BoardTheme.lightLastMove;
const DARK_LAST = BoardTheme.darkLastMove;
const LIGHT_SEL = BoardTheme.lightSelected;
const DARK_SEL = BoardTheme.darkSelected;
const COORD_ON_LIGHT = BoardTheme.coordOnLight;
const COORD_ON_DARK = BoardTheme.coordOnDark;
const BORDER_COLOR = BoardTheme.border;

// ── Helpers ────────────────────────────────────────────────────────────────

/** Return the piece at a given algebraic square from the board array. */
function pieceAtSquare(
  board: (BoardPiece | null)[][],
  square: string,
): BoardPiece | null {
  const file = square.charCodeAt(0) - 97;
  const rank = parseInt(square[1], 10);
  const row = 8 - rank;
  return board[row]?.[file] ?? null;
}

// ── Component ──────────────────────────────────────────────────────────────

interface Props {
  board: (BoardPiece | null)[][];
  lastMove: LastMove | null;
  /** Flip the board so Black's pieces appear at the bottom. */
  isFlipped?: boolean;
  /** Currently selected piece square (for touch moves). */
  selectedSquare?: string | null;
  /** Legal destination squares to mark (dots / rings). */
  legalDots?: string[];
  /**
   * Called when the user taps a square. Drag-and-drop is not supported.
   * Hit targets live in a flex overlay *above* analysis arrows so SVG strokes
   * cannot steal destination clicks (e.g. engine arrow g1→f3 / Cf3).
   */
  onSquarePress?: (square: string) => void;
  /** Optional long-press on a square (e.g. toggle a colored square while annotating). */
  onSquareLongPress?: (square: string) => void;
  /** Hide rank/file labels for recognition exercises. */
  showCoordinates?: boolean;
  /**
   * Shared footprint mode. Default keeps historical compact sizing;
   * `wide` is ~94–96% of screen width (Classic / Repertoire game).
   */
  sizeMode?: BoardSizeMode;
  /** Optional explicit edge length (overrides sizeMode calculation). */
  size?: number;
  /** Optional analysis / study arrows (UCI squares). Multiple arrows supported. */
  arrows?: { from: string; to: string; color?: string }[];
  /** Optional colored square overlays (algebraic square → CSS color). */
  squareColors?: Record<string, string>;
}

export function ChessBoard({
  board,
  lastMove,
  isFlipped = false,
  selectedSquare = null,
  legalDots = [],
  onSquarePress,
  onSquareLongPress,
  showCoordinates = true,
  sizeMode = 'default',
  size,
  arrows = [],
  squareColors,
}: Props) {
  const { width } = useWindowDimensions();
  const boardSize = size ?? computeBoardSize(width, sizeMode);
  const cellSize = boardSize / 8;
  const pieceSize = cellSize * 0.86;
  const coordSize = cellSize * 0.21;
  const dotSize = cellSize * 0.32;
  const ringSize = cellSize * 0.88;
  const ringBorder = Math.ceil(cellSize * 0.09);

  const { rows, cols } = boardDisplayOrder(isFlipped);

  return (
    <View style={[styles.wrapper, { width: boardSize, height: boardSize }]}>
      {rows.map((boardRow, displayR) => (
        <View key={boardRow} pointerEvents="none" style={{ flexDirection: 'row' }}>
          {cols.map((boardCol, displayC) => {
            const piece = board[boardRow]?.[boardCol] ?? null;
            const sqName = squareFromBoardIndices(boardCol, boardRow);

            const isLight = (displayR + displayC) % 2 === 0;
            const isLastMove =
              !!lastMove && (sqName === lastMove.from || sqName === lastMove.to);
            const isSelected = sqName === selectedSquare;
            const isLegal = legalDots.includes(sqName);
            const isCapture = isLegal && piece != null;

            const tint = squareColors?.[sqName];
            let bg: string;
            if (isSelected) {
              bg = isLight ? LIGHT_SEL : DARK_SEL;
            } else if (isLastMove) {
              bg = isLight ? LIGHT_LAST : DARK_LAST;
            } else {
              bg = isLight ? LIGHT_SQ : DARK_SQ;
            }

            const coordColor = isLight ? COORD_ON_LIGHT : COORD_ON_DARK;
            const showFile = displayR === 7;
            const showRank = displayC === 0;
            const fileLabel = squareFromBoardIndices(boardCol, 7)[0];
            const rankLabel = String(8 - boardRow);

            return (
              <View
                key={boardCol}
                style={{
                  width: cellSize,
                  height: cellSize,
                  backgroundColor: bg,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {tint ? (
                  <View
                    pointerEvents="none"
                    style={{
                      ...StyleSheet.absoluteFillObject,
                      backgroundColor: tint,
                      opacity: 0.55,
                    }}
                    testID={`board-square-tint-${sqName}`}
                  />
                ) : null}

                {piece != null && (
                  <PieceSvg
                    type={piece.type as PType}
                    color={piece.color as PColor}
                    size={pieceSize}
                  />
                )}

                {isLegal && !isCapture && (
                  <View
                    style={{
                      position: 'absolute',
                      width: dotSize,
                      height: dotSize,
                      borderRadius: dotSize / 2,
                      backgroundColor: 'rgba(0,0,0,0.30)',
                    }}
                  />
                )}

                {isCapture && (
                  <View
                    style={{
                      position: 'absolute',
                      width: ringSize,
                      height: ringSize,
                      borderRadius: ringSize / 2,
                      borderWidth: ringBorder,
                      borderColor: 'rgba(0,0,0,0.32)',
                    }}
                  />
                )}

                {showCoordinates && showFile && (
                  <Text
                    style={[
                      styles.coord,
                      { fontSize: coordSize, color: coordColor, bottom: 1, right: 2 },
                    ]}
                  >
                    {fileLabel}
                  </Text>
                )}

                {showCoordinates && showRank && (
                  <Text
                    style={[
                      styles.coord,
                      { fontSize: coordSize, color: coordColor, top: 1, left: 2 },
                    ]}
                  >
                    {rankLabel}
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      ))}

      {arrows.length > 0 ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, styles.arrowLayer]}
          testID="board-arrow-layer"
        >
          <Svg
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.arrowLayer]}
            width={boardSize}
            height={boardSize}
          >
            <Defs>
              {arrows.map((arrow, idx) => (
                <Marker
                  key={`marker-${idx}`}
                  id={`anyliseur-arrow-${idx}`}
                  markerWidth="6"
                  markerHeight="6"
                  refX="5"
                  refY="3"
                  orient="auto"
                >
                  <Path d="M0,0 L6,3 L0,6 Z" fill={arrow.color ?? '#F5A623'} />
                </Marker>
              ))}
            </Defs>
            {arrows.map((arrow, idx) => {
              const segment = arrowSegment(arrow.from, arrow.to, {
                flipped: isFlipped,
                cellSize,
              });
              if (!segment) return null;
              const { x1, y1, x2, y2 } = segment;
              return (
                <Line
                  key={`${arrow.from}${arrow.to}-${idx}`}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={arrow.color ?? '#F5A623'}
                  strokeWidth={Math.max(3, cellSize * 0.08)}
                  strokeLinecap="round"
                  markerEnd={`url(#anyliseur-arrow-${idx})`}
                  opacity={0.9}
                  pointerEvents="none"
                />
              );
            })}
          </Svg>
        </View>
      ) : null}

      {onSquarePress || onSquareLongPress ? (
        <View
          testID="board-hit-overlay"
          style={[StyleSheet.absoluteFill, styles.hitOverlay]}
        >
          {rows.map((boardRow) => (
            <View key={`hit-r-${boardRow}`} style={styles.hitRow}>
              {cols.map((boardCol) => {
                const sqName = squareFromBoardIndices(boardCol, boardRow);
                return (
                  <Pressable
                    key={`hit-${sqName}`}
                    testID={`board-square-${sqName}`}
                    accessibilityRole="button"
                    accessibilityLabel={sqName}
                    onPress={() => onSquarePress?.(sqName)}
                    onLongPress={
                      onSquareLongPress ? () => onSquareLongPress(sqName) : undefined
                    }
                    style={[styles.hitCell, { cursor: 'pointer' as const }]}
                  />
                );
              })}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    overflow: 'hidden',
    borderRadius: 4,
    borderWidth: 2,
    borderColor: BORDER_COLOR,
    alignSelf: 'center',
    position: 'relative',
  },
  coord: {
    position: 'absolute',
    fontWeight: '700',
  },
  arrowLayer: {
    zIndex: 1,
    pointerEvents: 'none',
  },
  hitOverlay: {
    zIndex: 2,
  },
  hitRow: {
    flex: 1,
    flexDirection: 'row',
  },
  hitCell: {
    flex: 1,
    backgroundColor: 'transparent',
  },
});
