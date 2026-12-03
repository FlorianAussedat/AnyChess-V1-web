/**
 * Post-exercise board review for « Récite la ligne ».
 * Display-only: never mutates session telemetry, mastery, or stats.
 */
import { Chess } from 'chess.js';
import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';
import type { ReciteAttemptEvent } from './reciteTelemetry.ts';

export type ReciteEndReviewLastMove = { from: string; to: string; san: string };

export type ReciteEndReviewFrame = {
  /** 0 = start position; N = after N theory half-moves. */
  plyIndex: number;
  fen: string;
  /** Theory move that led into this frame (null at start). */
  lastMove: ReciteEndReviewLastMove | null;
  /** Expected theory SAN still to play from this fen (null at end). */
  expectedSan: string | null;
  /** Wrong SAN the user tried on this ply (end-review highlight). */
  incorrectSan: string | null;
  isErrorPly: boolean;
};

export type ReciteEndReviewModel = {
  frames: ReciteEndReviewFrame[];
  /** Cursor to open on first board reveal. */
  initialPlyIndex: number;
  firstErrorPlyIndex: number | null;
  perfect: boolean;
};

function resolveSanMove(
  fen: string,
  san: string,
): ReciteEndReviewLastMove | null {
  try {
    const board = new Chess(fen);
    const played = board.move(san);
    if (!played) return null;
    return { from: played.from, to: played.to, san: played.san };
  } catch {
    return null;
  }
}

/** First ply where a wrong-legal attempt happened (board still on that ply). */
export function firstErrorPlyIndex(
  events: readonly ReciteAttemptEvent[],
): number | null {
  for (const event of events) {
    if (event.outcome === 'wrong-legal') return event.plyIndex;
  }
  return null;
}

export function buildReciteEndReview(input: {
  startFen?: string;
  theorySans: readonly string[];
  events: readonly ReciteAttemptEvent[];
  totalErrors: number;
}): ReciteEndReviewModel {
  const startFen = input.startFen?.trim() || DEFAULT_FEN;
  const theorySans = [...input.theorySans];
  const firstError = firstErrorPlyIndex(input.events);
  const playedWrongByPly = new Map<number, string>();
  for (const event of input.events) {
    if (event.outcome !== 'wrong-legal') continue;
    if (event.playedSan && !playedWrongByPly.has(event.plyIndex)) {
      playedWrongByPly.set(event.plyIndex, event.playedSan);
    }
  }
  const perfect = input.totalErrors <= 0 && firstError == null;

  const frames: ReciteEndReviewFrame[] = [];
  let fen = startFen;
  frames.push({
    plyIndex: 0,
    fen,
    lastMove: null,
    expectedSan: theorySans[0] ?? null,
    incorrectSan: firstError === 0 ? playedWrongByPly.get(0) ?? null : null,
    isErrorPly: firstError === 0,
  });

  for (let i = 0; i < theorySans.length; i += 1) {
    const san = theorySans[i]!;
    const before = fen;
    const played = resolveSanMove(before, san);
    if (!played) break;
    try {
      const board = new Chess(before);
      board.move(san);
      fen = board.fen();
    } catch {
      break;
    }
    const plyAfter = i + 1;
    frames.push({
      plyIndex: plyAfter,
      fen,
      lastMove: played,
      expectedSan: theorySans[plyAfter] ?? null,
      incorrectSan:
        firstError === plyAfter ? playedWrongByPly.get(plyAfter) ?? null : null,
      isErrorPly: firstError === plyAfter,
    });
  }

  if (firstError != null && frames[firstError]) {
    const frame = frames[firstError]!;
    frames[firstError] = {
      ...frame,
      isErrorPly: true,
      expectedSan: theorySans[firstError] ?? frame.expectedSan,
      incorrectSan: playedWrongByPly.get(firstError) ?? frame.incorrectSan,
    };
  }

  const last = Math.max(0, frames.length - 1);
  const initialPlyIndex = perfect
    ? last
    : Math.min(Math.max(0, firstError ?? last), last);

  return {
    frames,
    initialPlyIndex,
    firstErrorPlyIndex: firstError,
    perfect,
  };
}

export function expectedMoveHighlight(
  fen: string,
  expectedSan: string | null,
): ReciteEndReviewLastMove | null {
  if (!expectedSan) return null;
  return resolveSanMove(fen, expectedSan);
}
