/**
 * Open Stockfish analysis from an openings course with FULL move history.
 *
 * Must not:
 * - mutate the source PGN
 * - create variants automatically
 * - record a training attempt
 *
 * Reuses Game Library + shared analyzer session (same path as finished games).
 */
import type { ReaderGame } from '../gameReader/types.ts';
import {
  openPgnInAnalyzer,
  type AnalyzerHref,
} from '../gameLibrary/openPgnInAnalyzer.ts';
import {
  parseReaderPgn,
  readerGameFromImported,
  saveSharedGameSession,
  buildActiveLine,
} from '../gameReader/index.ts';
import type { GameLibraryStore } from '../gameLibrary/GameLibraryStore.ts';

export const OPENING_COURSE_ANALYZER_SOURCE = 'opening-course';

export type CourseAnalyzerOpen = {
  gameId: string;
  href: AnalyzerHref;
  game: ReaderGame;
};

/**
 * Prefer the annotated course PGN so comments / NAGs / side lines survive.
 * Cursor (`nodeId` or ply) restores the selected position with history intact.
 */
export async function openCourseLineInAnalyzer(input: {
  /** Full annotated PGN of the course file (not a FEN dump). */
  pgnText: string;
  fileName?: string;
  displayName?: string;
  /** Reader node id at the selected course position. */
  nodeId?: string | null;
  flipped?: boolean;
  store?: GameLibraryStore;
}): Promise<CourseAnalyzerOpen | null> {
  const pgnText = input.pgnText.trim();
  if (!pgnText) return null;

  const opened = await openPgnInAnalyzer({
    pgnText,
    fileName: input.fileName ?? 'opening-course.pgn',
    displayName: input.displayName,
    flipped: input.flipped,
    tab: 'analysis',
    nodeId: input.nodeId ?? undefined,
    source: OPENING_COURSE_ANALYZER_SOURCE,
    store: input.store,
  });
  if (!opened) return null;

  const parsed = parseReaderPgn(pgnText, {
    allowEmptyMoves: true,
    id: opened.gameId,
  });
  const game = parsed.ok
    ? { ...parsed.game, id: opened.gameId }
    : readerGameFromImported({
        id: opened.gameId,
        fingerprint: opened.game.fingerprint,
        headers: opened.game.headers,
        initialFen: opened.game.initialFen,
        moves: opened.game.moves,
        hasVariations: opened.game.hasVariations,
        rawPgn: opened.game.source.rawPgn,
        source: opened.game.source,
      });

  const currentNodeId =
    (input.nodeId && game.nodesById[input.nodeId] ? input.nodeId : null) ??
    null;
  const activeLineNodeIds = buildActiveLine(game, currentNodeId);
  await saveSharedGameSession({
    gameId: opened.gameId,
    game,
    currentNodeId,
    activeLineNodeIds,
    boardFlipped: Boolean(input.flipped),
    explorationOriginNodeId: null,
  });

  return {
    gameId: opened.gameId,
    href: opened.href,
    game,
  };
}
