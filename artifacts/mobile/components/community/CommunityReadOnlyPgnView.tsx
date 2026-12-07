/**
 * Lot 11 — read-only community PGN consultation using the real opening study engine.
 * No personal repertoire / mastery / revision / translation side effects.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ChessBoard } from '@/components/ChessBoard';
import { ChessBoardSection } from '@/components/game/ChessBoardSection';
import { GameReaderNavControls } from '@/components/gameReader/GameReaderNavControls';
import { OpeningStudyBranchPicker } from '@/components/openings/OpeningStudyBranchPicker';
import { OpeningStudyNotation } from '@/components/openings/OpeningStudyNotation';
import { useBoardCoordinates } from '@/hooks/useBoardCoordinates';
import { useColors } from '@/hooks/useColors';
import { useTranslation } from '@/hooks/useTranslation';
import { DesignTokens } from '@/constants/designTokens';
import type { BoardPiece, LastMove } from '@/contexts/GameContext';
import { boardFromFen } from '@/lib/chessCulture';
import {
  computeBoardSize,
  fitBoardSizeToViewport,
} from '@/lib/game/boardSize';
import {
  annotationsToBoardArrows,
  annotationsToSquareColors,
  parseOpeningBoardAnnotations,
  stripBoardAnnotationDirectives,
} from '@/lib/repertoire';
import {
  combinedCommentText,
  createOpeningStudyState,
  currentStudyFen,
  currentStudyNode,
  lastMoveFromSans,
  selectStudyBranch,
  studyCanGoBack,
  studyCanGoForward,
  studyGoEnd,
  studyGoNext,
  studyGoPrev,
  studyGoStart,
  type OpeningStudyState,
} from '@/lib/openingStudy';
import {
  listCommunityPgnGames,
  parseCommunityPgnGame,
} from '@/lib/communityRepertoires';
import type { CommunitySide } from '@/lib/communityRepertoires';

type Props = {
  pgnText: string;
  side?: CommunitySide;
  testID?: string;
};

function hideBoardDirectives(text: string): string {
  return stripBoardAnnotationDirectives(text);
}

export function CommunityReadOnlyPgnView({
  pgnText,
  side = 'white',
  testID = 'community-readonly-pgn',
}: Props) {
  const { t } = useTranslation();
  const colors = useColors();
  const { width, height } = useWindowDimensions();
  const { showCoordinates } = useBoardCoordinates();
  const games = useMemo(() => listCommunityPgnGames(pgnText), [pgnText]);
  const [gameIndex, setGameIndex] = useState(0);
  const [state, setState] = useState<OpeningStudyState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(side === 'black');

  useEffect(() => {
    setFlipped(side === 'black');
  }, [side]);

  useEffect(() => {
    const parsed = parseCommunityPgnGame(pgnText, gameIndex);
    if (!parsed.ok) {
      setError(parsed.detail ?? parsed.error);
      setState(null);
      return;
    }
    setError(null);
    setState(createOpeningStudyState(parsed.game));
  }, [pgnText, gameIndex]);

  const fen = state ? currentStudyFen(state) : null;
  const board = useMemo(
    () => (fen ? (boardFromFen(fen) as (BoardPiece | null)[][]) : []),
    [fen],
  );
  const node = state ? currentStudyNode(state) : null;
  const lastMove: LastMove | null = useMemo(() => {
    if (!state) return null;
    if (state.exploringSans && state.exploringStartFen) {
      return lastMoveFromSans(state.exploringStartFen, state.exploringSans);
    }
    if (!node?.from || !node.to) return null;
    return { from: node.from, to: node.to };
  }, [node, state]);

  const boardAnnotations = useMemo(
    () => (state && !state.exploringSans ? parseOpeningBoardAnnotations(node?.comment) : null),
    [node?.comment, state],
  );
  const boardArrows = useMemo(
    () => (boardAnnotations ? annotationsToBoardArrows(boardAnnotations) : []),
    [boardAnnotations],
  );
  const boardSquareColors = useMemo(
    () => (boardAnnotations ? annotationsToSquareColors(boardAnnotations) : undefined),
    [boardAnnotations],
  );

  const comment = state
    ? hideBoardDirectives(combinedCommentText(state))
    : '';

  const boardSize = fitBoardSizeToViewport(
    computeBoardSize(width, 'wide'),
    height,
    Math.round(height * 0.45),
  );

  if (error) {
    return (
      <Text style={{ color: colors.destructive }} testID={`${testID}-error`}>
        {error}
      </Text>
    );
  }
  if (!state) {
    return (
      <Text style={{ color: colors.mutedForeground }} testID={`${testID}-empty`}>
        {t('community.previewReadonly')}
      </Text>
    );
  }

  return (
    <View style={styles.root} testID={testID}>
      {games.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.gamePicker}
          testID={`${testID}-games`}
        >
          {games.map((g) => (
            <Pressable
              key={g.index}
              onPress={() => setGameIndex(g.index)}
              style={[
                styles.gameChip,
                {
                  borderColor: colors.border,
                  backgroundColor:
                    g.index === gameIndex ? colors.primary : colors.card,
                },
              ]}
              testID={`${testID}-game-${g.index}`}
            >
              <Text
                style={{
                  color: g.index === gameIndex ? colors.primaryForeground : colors.foreground,
                  fontSize: 12,
                }}
              >
                {g.event || g.white || `Game ${g.index + 1}`}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      <ChessBoardSection boardSize={boardSize}>
        <ChessBoard
          board={board}
          lastMove={lastMove}
          isFlipped={flipped}
          showCoordinates={showCoordinates}
          sizeMode="wide"
          size={boardSize}
          arrows={boardArrows}
          squareColors={boardSquareColors}
        />
      </ChessBoardSection>

      <Pressable
        onPress={() => setFlipped((v) => !v)}
        style={{ alignSelf: 'center', marginVertical: 6 }}
        testID={`${testID}-flip`}
      >
        <Text style={{ color: colors.primary }}>{t('parties.flipBoard')}</Text>
      </Pressable>

      <GameReaderNavControls
        canGoBack={studyCanGoBack(state)}
        canGoForward={studyCanGoForward(state)}
        onStart={() => setState((s) => (s ? studyGoStart(s) : s))}
        onPrev={() => setState((s) => (s ? studyGoPrev(s) : s))}
        onNext={() => setState((s) => (s ? studyGoNext(s) : s))}
        onEnd={() => setState((s) => (s ? studyGoEnd(s) : s))}
        labels={{
          start: t('parties.start'),
          prev: t('parties.prev'),
          next: t('parties.next'),
          end: t('parties.end'),
        }}
      />

      <OpeningStudyBranchPicker
        visible={Boolean(state.pendingChoices && state.pendingChoices.length > 1)}
        choices={state.pendingChoices ?? []}
        onSelect={(nodeId) =>
          setState((s) => (s ? selectStudyBranch(s, nodeId) : s))
        }
      />

      {comment ? (
        <Text
          style={[styles.comment, { color: colors.mutedForeground }]}
          testID={`${testID}-comment`}
        >
          {comment}
        </Text>
      ) : null}

      <OpeningStudyNotation
        game={state.game}
        currentNodeId={state.currentNodeId}
        onSelectNode={(nodeId) =>
          setState((s) => (s ? selectStudyBranch(s, nodeId) : s))
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  gamePicker: { maxHeight: 40, marginBottom: 4 },
  gameChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginRight: 8,
  },
  comment: {
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
});
